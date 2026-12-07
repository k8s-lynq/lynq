import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [directory, mode = 'verify'] = process.argv.slice(2);
assert.ok(directory, 'Supply an output directory');
mkdirSync(directory, { recursive: true });
const base = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3177/';
const examples = JSON.parse(readFileSync(new URL('../generated/render/example-walkthroughs.json', import.meta.url)));
const snapshots = [];

function geometry() {
  const world = document.querySelector('[data-topology-world]');
  const viewport = world.parentElement.getBoundingClientRect();
  const boxes = [...world.querySelectorAll('[data-topology-anchor], [data-topology-obstacle], [data-scene-exit]')]
    .filter((element) => element.getBoundingClientRect().width && Number(getComputedStyle(element).opacity) > .05)
    .map((element) => ({
      element, key: element.dataset.topologyAnchor ?? element.dataset.sceneExit ?? element.dataset.topologyObstacle,
      rect: element.getBoundingClientRect(),
    }));
  const contains = (rect, { x, y }, inset = 0) =>
    x > rect.left + inset && x < rect.right - inset && y > rect.top + inset && y < rect.bottom - inset;
  return [...world.querySelectorAll('[data-topology-edge]')].flatMap((edge) => {
    const { edgeFrom: from, edgeTo: to, sourceSide, targetSide } = edge.dataset;
    const path = edge.querySelector('path[d]');
    if (!path) return [{ from, to, endpoint: 'missing path' }];
    const source = boxes.find(({ element }) => element.dataset.topologyAnchor === from);
    const target = boxes.find(({ element }) => element.dataset.topologyAnchor === to);
    const obstacles = boxes.filter((box) => box !== source && box !== target &&
      !box.element.contains(source?.element) && !box.element.contains(target?.element));
    const matrix = path.getScreenCTM();
    const length = path.getTotalLength();
    if (!matrix || length < .1) return [{ from, to, endpoint: 'empty path' }];
    const point = (distance) => path.getPointAtLength(distance).matrixTransform(matrix);
    const start = point(0);
    const end = point(length);
    const sideDistance = (p, box, side) => {
      if (!box) return Infinity;
      const { left, right, top, bottom } = box.rect;
      if (side === 'north' || side === 'south') {
        return Math.hypot(p.y - (side === 'north' ? top : bottom), Math.max(left - p.x, p.x - right, 0));
      }
      return Math.hypot(p.x - (side === 'west' ? left : right), Math.max(top - p.y, p.y - bottom, 0));
    };
    const markerId = path.getAttribute('marker-end')?.slice(5, -1);
    const marker = document.getElementById(markerId);
    const markerWidth = Number(marker?.getAttribute('markerWidth'));
    const markerHeight = Number(marker?.getAttribute('markerHeight'));
    const prev = point(Math.max(0, length - .5));
    const tangent = Math.atan2(end.y - prev.y, end.x - prev.x);
    const armX = Math.cos(tangent);
    const armY = Math.sin(tangent);
    const hits = new Set();
    const arrows = new Set();
    let clipped = false;
    const inspect = (p, collisions, inset = 0) => {
      for (const box of obstacles) if (contains(box.rect, p, inset)) collisions.add(box.key);
      clipped ||= !contains(viewport, p, -.5);
    };
    for (let d = 0; d <= length; d += .5) inspect(point(d), hits, -matrix.a * .8);
    for (let x = 0; x <= markerWidth; x += .5) {
      for (let y = -markerHeight * x / (2 * markerWidth); y <= markerHeight * x / (2 * markerWidth); y += .5) {
        inspect({ x: end.x - matrix.a * (x * armX + y * armY), y: end.y + matrix.a * (-x * armY + y * armX) }, arrows);
      }
    }
    const departures = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
    const [dx, dy] = departures[targetSide] ?? [0, 0];
    const wrongTangent = armX * dx + armY * dy > -.95;
    const endpoint = sideDistance(start, source, sourceSide) > 2 * matrix.a || sideDistance(end, target, targetSide) > 4 * matrix.a || wrongTangent;
    return [{ from, to, line: [...hits], arrow: [...arrows], clipped, endpoint, missingMarker: !marker }];
  });
}

const inputPairs = ['input:mysql -> input:hub', 'input:hub -> render:lynq', 'input:form -> render:lynq'];
const expected = (stage) => stage.nodes.flatMap((node) => {
  const key = `${node.namespace}/${node.name}`;
  return [[ 'render:lynq', `lynqnode:${key}` ], ...node.objects.flatMap((item) => {
    const deps = new Set(item.dependIds);
    if (item.skippedFor) deps.add(item.skippedFor);
    return (deps.size ? node.objects.filter(({ id }) => deps.has(id)).map(({ id }) => `render:${key}/${id}`) : [`lynqnode:${key}`])
      .map((from) => [from, `render:${key}/${item.id}`]);
  })];
}).map((pair) => pair.join(' -> ')).concat(mode !== 'baseline' && stage.hubs.length ? inputPairs : []).sort();
const observedPairs = (edges) => edges.map(({ from, to }) => `${from} -> ${to}`).sort();

async function checkInputGroups(panel, stage) {
  const source = panel.getByRole('region', { name: 'External MySQL', exact: true });
  const config = panel.getByRole('region', { name: 'Lynq configuration', exact: true });
  const lynq = panel.getByRole('button', { name: 'Lynq', exact: true });
  const plan = panel.getByRole('heading', { name: 'Rendered Kubernetes plan', exact: true });
  const evidence = panel.getByText('Rendered by Lynq from this example', { exact: true });
  const present = Number(stage.hubs.length > 0);
  assert.equal(await source.count(), present);
  assert.equal(await config.count(), present);
  assert.equal(await lynq.count(), present);
  assert.equal(await plan.count(), present);
  assert.equal(await evidence.count(), present);
  assert.doesNotMatch(await panel.ariaSnapshot(), /\bwasm\b|browser renderer|in the browser/i);
  if (!present) {
    if (stage.schema) assert.equal(await panel.getByRole('region', { name: 'Database schema' }).locator('caption code').textContent(), stage.schema.table);
    return;
  }
  for (const [group, key, names] of [
    [source, 'input:mysql', stage.tables],
    [config, 'input:hub', stage.hubs],
    [config, 'input:form', stage.forms],
  ]) {
    const card = group.locator(`[data-topology-anchor="${key}"]`);
    assert.deepEqual(await card.locator('code').allTextContents(), names);
    assert.equal(await card.getAttribute('data-scene-origin'), null);
  }
  assert.equal(await source.getByRole('button').count(), 1);
  assert.equal(await config.getByRole('button').count(), 2);
  if (stage.tables.length > 1 || stage.forms.length > 3) {
    const filtered = stage.tables.length > 1;
    const card = filtered ? source.getByRole('button') : config.getByRole('button', { name: /^LynqForm / });
    await card.click();
    assert.equal(await card.getAttribute('aria-pressed'), 'true');
    assert.equal(await panel.locator('code[tabindex="0"]').textContent(), (filtered ? stage.tables : stage.forms).join(', '));
    await lynq.click();
    assert.equal(await lynq.getAttribute('aria-pressed'), 'true');
    assert.equal(await evidence.count(), 1);
  }
}

async function checkForcedMotion(browser) {
  const results = [];
  const times = [0, 8, 16, 24, 32, 48, 64, 80, 120, 180, 220, 269, 289, 330];
  for (const width of [1440, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: width === 390, isMobile: width === 390,
      colorScheme: width === 390 ? 'light' : 'dark', reducedMotion: 'no-preference',
    });
    // Force the new stage animation before the canvas measures it. Each sample
    // starts from a fresh, settled source stage and exercises the real router.
    await page.addInitScript(() => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const animation = animate.apply(this, args);
        if (window.forcedSceneTime !== undefined && this.matches('[data-scene-key], [data-topology-anchor], [data-scene-exit]')) {
          animation.pause();
          animation.currentTime = Math.min(window.forcedSceneTime, animation.effect.getTiming().duration);
          if (this.matches('[data-scene-key="storage"]')) window.forcedStorageAnimation = animation;
        }
        return animation;
      };
    });
    const panel = page.getByRole('complementary', { name: 'Example topology' });
    for (const [direction, from, to] of [
      ['forward', 'tiers-web', 'tiers-worker'], ['backward', 'tiers-worker', 'tiers-web'],
    ]) {
      const pairs = expected(examples['multi-tier'].find(({ id }) => id === to));
      for (const time of times) {
        // A blank document forces a fresh load even when the only URL difference is the stage fragment.
        await page.goto('about:blank');
        await page.goto(new URL(`examples/multi-tier#${from}`, base).href);
        await page.waitForFunction((id) => document.querySelector('[data-example-step]')?.dataset.exampleStep === id, from);
        await page.locator('[data-topology-world]').evaluate(async (world) => {
          await Promise.allSettled(world.getAnimations({ subtree: true }).map((animation) => animation.finished));
        });
        await page.evaluate((time) => { window.forcedSceneTime = time; }, time);
        await page.locator(`#${to}`).evaluate((marker) => marker.scrollIntoView({ behavior: 'instant' }));
        await page.waitForFunction((id) => document.querySelector('[data-example-step]')?.dataset.exampleStep === id, to);
        await panel.getByRole('button', { name: 'Fit to view' }).click();
        const bounds = await page.evaluate(async () => {
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const world = document.querySelector('[data-topology-world]');
          const panel = world.querySelector('[data-scene-key="storage"]');
          const animation = window.forcedStorageAnimation;
          const storage = panel.getBoundingClientRect().toJSON();
          const anchors = [...world.querySelectorAll('[data-topology-anchor]')].map((element) => ({
            key: element.dataset.topologyAnchor, bounds: element.getBoundingClientRect().toJSON(),
          }));
          const exits = [...world.querySelectorAll('[data-scene-exit]')].map((element) => ({
            key: element.dataset.sceneExit, bounds: element.getBoundingClientRect().toJSON(),
          }));
          return { storage, anchors, exits, storageTime: animation?.currentTime, storageDuration: animation?.effect.getTiming().duration };
        });
        const edges = await page.evaluate(geometry);
        const label = `${width}px ${direction} ${time}ms`;
        assert.equal(bounds.storageTime, Math.min(time, bounds.storageDuration), `${label} forced storage pose`);
        assert.ok(bounds.anchors.every(({ bounds: anchor }) => bounds.storage.top >= anchor.bottom), `${label} Storage crosses a live anchor`);
        const { storage } = bounds;
        assert.ok(bounds.exits.every(({ bounds: ghost }) => ghost.right <= storage.left || ghost.left >= storage.right ||
          ghost.bottom <= storage.top || ghost.top >= storage.bottom), `${label} an exit copy crosses Storage`);
        assert.deepEqual(observedPairs(edges), pairs, `${label} dependencies`);
        assert.ok(edges.every((edge) => !edge.endpoint && !edge.line.length && !edge.arrow.length && !edge.missingMarker && !edge.clipped),
          `${label} occluded, missing or clipped path in Fit`);
        results.push({ width, direction, time, ...bounds, edges });
        if (time === 24) await panel.screenshot({ path: join(directory, `multi-tier-${direction}-24ms-${width}.png`) });
      }
      console.log(`${width}px ${direction}: ${times.length} forced poses passed`);
    }
    await page.close();
  }
  writeFileSync(join(directory, 'forced-motion.json'), JSON.stringify(results, null, 2));
}

async function checkReducedMotionEarlyFrames(browser) {
  const results = [];
  for (const [slug, from, to, width] of [
    ['preview-environments', 'preview-before', 'preview-open', 1440],
    ['multi-tier', 'tiers-api', 'tiers-web', 390],
  ]) {
    const mobile = width === 390;
    const page = await browser.newPage({
      viewport: { width, height: mobile ? 844 : 900 }, hasTouch: mobile, isMobile: mobile,
      colorScheme: mobile ? 'light' : 'dark', reducedMotion: 'reduce',
    });
    await page.addInitScript(() => {
      window.canvasTransitionRuns = [];
      document.addEventListener('transitionrun', (event) => {
        if (event.target.closest('[role="region"]:has(> [data-topology-world])')) {
          window.canvasTransitionRuns.push(event.propertyName);
        }
      }, true);
    });
    const panel = page.getByRole('complementary', { name: 'Example topology' });
    const world = panel.locator('[data-topology-world]');
    const pairs = expected(examples[slug].find(({ id }) => id === to));
    const waitForStage = (stage) =>
      page.waitForFunction((id) => document.querySelector('[data-example-step]')?.dataset.exampleStep === id, stage);
    await page.goto(new URL(`examples/${slug}#${from}`, base).href);
    await waitForStage(from);
    await page.evaluate(() => document.fonts.ready);
    if (mobile) await panel.getByRole('button', { name: 'Zoom in' }).click();
    await page.locator(`#${to}`).evaluate((marker) => marker.scrollIntoView({ behavior: 'instant' }));
    await waitForStage(to);
    await page.waitForFunction((count) => document.querySelectorAll('[data-topology-edge]').length === count, pairs.length);
    if (!mobile) {
      await panel.getByRole('button', { name: 'Zoom in' }).click();
      // Start the Fit check from the zoomed camera, after the browser has applied its transform.
      await page.waitForFunction(() => {
        const world = document.querySelector('[data-topology-world]');
        return Math.abs(new DOMMatrix(getComputedStyle(world).transform).a - Number(world.dataset.scale)) < .0001;
      });
      assert.ok((await page.evaluate(geometry)).some(({ clipped }) => clipped), 'Preview zoom sets up clipped paths');
    }

    const result = await world.evaluate(async (root, source) => {
      const sample = new Function(`return (${source})()`);
      const viewport = root.parentElement;
      const panel = viewport.closest('[data-example-step]');
      const previousScale = Number(root.dataset.scale);
      panel.querySelector('button[aria-label="Fit to view"]').click();
      const frames = [];
      // Start sampling on the first browser frame after Fit, with no round trip or settling delay.
      for (let frame = 1; frame <= 4; frame++) {
        await new Promise(requestAnimationFrame);
        frames.push({
          frame, edges: sample(), scale: Number(root.dataset.scale),
          renderedScale: new DOMMatrix(getComputedStyle(root).transform).a,
          animations: viewport.getAnimations({ subtree: true }).map(
            (animation) => animation.transitionProperty ?? animation.animationName ?? animation.constructor.name),
        });
      }
      const transitionProperties = [...new Set([viewport, ...viewport.querySelectorAll('*')].flatMap(
        (element) => [null, '::before', '::after'].map((pseudo) => getComputedStyle(element, pseudo).transitionProperty),
      ))];
      return { previousScale, frames, transitionProperties, transitionRuns: window.canvasTransitionRuns };
    }, geometry.toString());
    const label = `${slug}/${to} at ${width}px`;
    results.push({ slug, stage: to, width, ...result });
    writeFileSync(join(directory, 'early-motion.json'), JSON.stringify(results, null, 2));
    assert.ok(result.frames[0].scale < result.previousScale, `${label} Fit commits a smaller camera on frame 1`);
    for (const { frame, edges, scale, renderedScale, animations } of result.frames) {
      const pose = `${label}, post-Fit frame ${frame}`;
      assert.deepEqual(observedPairs(edges), pairs, `${pose} dependencies`);
      const bad = edges.filter((edge) => edge.endpoint || edge.line.length || edge.arrow.length || edge.missingMarker || edge.clipped);
      assert.deepEqual(bad, [], `${pose} occluded, missing or clipped path`);
      assert.ok(Math.abs(scale - renderedScale) < .0001, `${pose} camera is current`);
      assert.deepEqual(animations, [], `${pose} canvas animations`);
    }
    assert.deepEqual(result.transitionProperties, ['none'], `${label} canvas transition properties`);
    assert.deepEqual(result.transitionRuns, [], `${label} canvas transition events`);
    await panel.screenshot({ path: join(directory, `${slug}-${width}-reduced.png`) });
    console.log(`${label}: all four post-Fit frames passed, zero canvas transitions`);
    await page.close();
  }
}

const browser = await chromium.launch();
try {
  if (mode === 'early') await checkReducedMotionEarlyFrames(browser);
  else if (mode !== 'baseline') await checkForcedMotion(browser);
  const configurations = [[1440, 'no-preference'], [390, 'no-preference'], [390, 'reduce']];
  if (mode === 'verify') configurations.push([1440, 'reduce']);
  for (const [width, reducedMotion] of mode === 'forced' || mode === 'early' ? [] : configurations) {
    const page = await browser.newPage({
      viewport: { width, height: width === 390 ? 844 : 900 },
      hasTouch: width === 390, isMobile: width === 390, colorScheme: width === 390 ? 'light' : 'dark', reducedMotion,
    });
    const panel = page.getByRole('complementary', { name: 'Example topology' });
    for (const [slug, stages] of Object.entries(examples)) {
      await page.goto(new URL(`examples/${slug}`, base).href);
      await panel.waitFor();
      const art = stages.filter((stage) => stage.nodes.length).at(-1)?.id;
      const record = (stage, direction, phase, edges, animating = false) => {
        snapshots.push({ slug, stage: stage.id, width, reducedMotion, direction, phase, edges, animating });
      };
      for (const [direction, sequence] of [['forward', stages], ['backward', stages.toReversed()]]) {
        for (const stage of sequence) {
          await page.locator(`#${stage.id}`).evaluate((marker) => marker.scrollIntoView({ behavior: 'instant' }));
          await page.waitForFunction((id) => document.querySelector('[data-example-step]').dataset.exampleStep === id, stage.id);
          const frames = reducedMotion === 'reduce' ? [] : await page.evaluate(async (sampleSource) => {
            const sample = new Function(`return (${sampleSource})()`);
            const frames = [];
            for (let i = 0; i < 5; i++) {
              await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
              const world = document.querySelector('[data-topology-world]');
              const animating = [...world.querySelectorAll('[data-scene-key], [data-topology-anchor], [data-scene-exit]')]
                .some((element) => element.getAnimations().some((animation) => animation.playState === 'running'));
              frames.push({ edges: sample(), animating });
            }
            return frames;
          }, geometry.toString());
          const pairs = expected(stage);
          frames.forEach(({ edges, animating }, i) => {
            record(stage, direction, `motion-${i + 1}`, edges, animating);
            if (mode === 'verify') assert.deepEqual(observedPairs(edges), pairs, `${slug}/${stage.id} moving dependencies`);
          });
          await page.waitForFunction((count) => document.querySelectorAll('[data-topology-edge]').length === count, pairs.length);
          await panel.getByRole('button', { name: 'Fit to view' }).click();
          await panel.locator('[data-topology-world]').evaluate(async (world) => {
            await Promise.allSettled(world.getAnimations({ subtree: true }).map((animation) => animation.finished));
            // Reduced motion has no animation promise to yield to layout and route measurement.
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          });
          const fit = await page.evaluate(geometry);
          record(stage, direction, 'fit', fit);
          assert.deepEqual(observedPairs(fit), pairs, `${slug}/${stage.id} dependencies`);
          if (direction === 'forward' && stage.id === art && reducedMotion === 'no-preference') {
            await panel.screenshot({ path: join(directory, `${slug}-${width}.png`) });
          }
          if (mode === 'verify' && direction === 'forward') await checkInputGroups(panel, stage);
          if (pairs.length) {
            await panel.getByRole('button', { name: 'Zoom in' }).click();
            record(stage, direction, 'zoom', await page.evaluate(geometry));
          }
        }
      }
      console.log(`${width}/${reducedMotion}: ${slug}`);
    }
    await page.close();
  }
} finally {
  await browser.close();
}
if (mode !== 'forced' && mode !== 'early') writeFileSync(join(directory, 'geometry.json'), JSON.stringify(snapshots, null, 2));
const counts = {};
for (const { phase, edges, animating } of snapshots) {
  const metrics = counts[phase.startsWith('motion') ? 'motion' : phase] ??= { frames: 0, moving: 0, edges: 0, line: 0, arrow: 0, endpoint: 0, clipped: 0, missingMarker: 0 };
  metrics.frames++;
  metrics.moving += Number(animating);
  metrics.edges += edges.length;
  for (const edge of edges) {
    for (const key of ['line', 'arrow', 'endpoint', 'clipped', 'missingMarker']) {
      if (Array.isArray(edge[key]) ? edge[key].length : edge[key]) metrics[key]++;
    }
  }
}
if (mode !== 'early') console.log(JSON.stringify(counts, null, 2));
if (mode === 'verify') {
  for (const [phase, { line, arrow, endpoint, missingMarker, clipped }] of Object.entries(counts)) {
    assert.equal(line + arrow + endpoint + missingMarker + (phase === 'fit' ? clipped : 0), 0, `${phase} topology geometry`);
  }
}
