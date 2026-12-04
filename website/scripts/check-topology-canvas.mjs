// Run the gesture and geometry regression against the local Playground.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const preview = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const captures = process.env.LYNQ_CANVAS_CAPTURES;
const browser = await chromium.launch();

async function exercise(width, colorScheme, mobile) {
  const page = await browser.newPage({ viewport: { width, height: mobile ? 844 : 980 }, isMobile: mobile, hasTouch: mobile, colorScheme });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const panel = page.getByRole('region', { name: 'Browser cluster' });
  const previewMap = panel.getByRole('region', { name: 'Cluster overview' });
  const viewport = previewMap.getByRole('region', { name: 'Topology canvas' });
  const world = viewport.locator('[data-topology-world]');
  const fit = (scope = previewMap) => scope.getByRole('button', { name: 'Fit to view', exact: true }).click();
  const transform = () => world.evaluate((element) => {
    const { a, e, f } = new DOMMatrix(getComputedStyle(element).transform);
    return { scale: a, x: e, y: f };
  });
  const coordinates = {};
  const capture = (name) => captures && previewMap.screenshot({ path: join(captures, `canvas-${width}-${colorScheme}-${name}.png`) });
  const points = async () => {
    const coords = await viewport.locator('[data-topology-edge]').evaluateAll((edges) => edges.map((edge) => {
      const { sourceSide, targetSide, edgeFrom, edgeTo, topologyEdge } = edge.dataset;
      const shape = edge.querySelector('path');
      const matrix = shape.getScreenCTM();
      const length = shape.getTotalLength();
      const pointAt = (position) => shape.getPointAtLength(position).matrixTransform(matrix);
      const root = edge.closest('[data-topology-world]');
      const rect = (key) => [...root.querySelectorAll('[data-topology-anchor]')]
        .find((element) => element.dataset.topologyAnchor === key).getBoundingClientRect();
      const clearance = (p, r, kind) => ({
        west: r.left - p.x, east: p.x - r.right, north: r.top - p.y, south: p.y - r.bottom,
      })[kind] / matrix.a;
      const sourceRect = rect(edgeFrom);
      const targetRect = rect(edgeTo);
      const direction = edgeFrom.startsWith('lynqnode:') ? -1 : 1;
      const start = direction * clearance(pointAt(0), sourceRect, sourceSide);
      const afterStart = direction * clearance(pointAt(.75), sourceRect, sourceSide);
      const end = clearance(pointAt(length), targetRect, targetSide);
      const beforeEnd = clearance(pointAt(length - .75), targetRect, targetSide);
      return { topologyEdge, edgeFrom, edgeTo, sourceSide, targetSide, start, afterStart, end, beforeEnd, path: shape.getAttribute('d') };
    }));
    assert.ok(coords.length >= 8);
    for (const edge of coords) {
      assert.ok(Math.abs(edge.start - (edge.edgeFrom.startsWith('lynqnode:') ? 9 : 1)) < .25, JSON.stringify(edge));
      assert.ok(Math.abs(edge.end - 3) < .25, JSON.stringify(edge));
      assert.ok(edge.afterStart > edge.start && edge.beforeEnd > edge.end, JSON.stringify(edge));
    }
    return coords;
  };

  const parallelToBoundary = (scope = viewport) => scope.locator('[data-topology-edge] > path:first-child').evaluateAll((paths) => {
    const root = paths[0]?.closest('[data-topology-world]');
    if (!root) return [];
    const frames = [...root.querySelectorAll('[data-topology-anchor^="lynqnode:"], [data-compute-node], [data-topology-boundary]')]
      .map((element) => ({ rect: element.getBoundingClientRect(),
        boundary: element.dataset.topologyAnchor ?? element.dataset.computeNode ?? element.getAttribute('aria-label') ?? 'rendered band',
      }));
    return paths.flatMap((path) => {
      const matrix = path.getScreenCTM();
      const length = path.getTotalLength();
      const clearance = 3.5 * matrix.a;
      const corner = 8 * matrix.a;
      for (let distance = 1; distance < length - 1; distance += .75) {
        const point = path.getPointAtLength(distance).matrixTransform(matrix);
        const next = path.getPointAtLength(distance + 1).matrixTransform(matrix);
        for (const { rect, boundary } of frames) {
          const vertical = Math.abs(point.x - next.x) < .18 * matrix.a &&
            Math.min(Math.abs(point.x - rect.left), Math.abs(point.x - rect.right)) < clearance &&
            point.y > rect.top + corner && point.y < rect.bottom - corner;
          const horizontal = Math.abs(point.y - next.y) < .18 * matrix.a &&
            Math.min(Math.abs(point.y - rect.top), Math.abs(point.y - rect.bottom)) < clearance &&
            point.x > rect.left + corner && point.x < rect.right - corner;
          if (vertical || horizontal) return [{
            edge: path.parentElement.dataset.edgeFrom + ' → ' + path.parentElement.dataset.edgeTo,
            boundary, direction: vertical ? 'vertical' : 'horizontal', path: path.getAttribute('d'),
          }];
        }
      }
      return [];
    });
  });

  assert.equal((await page.goto(new URL('playground', preview).href)).status(), 200);
  await previewMap.locator('[data-workload=gamma-web][data-workload-phase=Ready]').waitFor();
  await previewMap.locator('[data-topology-edge]').last().waitFor({ state: 'attached' });
  const initial = await transform();
  coordinates.initial = await points();
  assert.equal(await previewMap.locator('[data-topology-anchor^="lynqnode:"]').count(), 2);
  assert.equal(await previewMap.locator('[data-topology-edge=owner][data-edge-from^="lynqnode:"]').count(), 0);
  const acme = previewMap.getByRole('group', { name: 'LynqNode customers/acme-web' });
  const deployment = acme.getByRole('button', { name: /^Deployment acme-web/ });
  assert.equal(await acme.getByRole('button', { name: /^Service acme-web/ }).count(), 1);
  assert.equal(await acme.getByRole('button', { name: /^Pod/ }).count(), 0);
  assert.equal(await acme.evaluate((element) => getComputedStyle(element).borderTopStyle), 'dashed');
  const spacing = await acme.evaluate((group) => {
    const world = group.closest('[data-topology-world]');
    const scale = Number(world.dataset.scale);
    const deployment = group.querySelector('[data-topology-anchor^="Deployment/"]').getBoundingClientRect();
    const service = group.querySelector('[data-topology-anchor^="Service/"]').getBoundingClientRect();
    return {
      betweenTiles: (service.top - deployment.bottom) / scale,
      insideGutter: (deployment.left - group.getBoundingClientRect().left) / scale,
    };
  });
  assert.ok(spacing.betweenTiles >= 15.5 && spacing.insideGutter >= 20, JSON.stringify(spacing));
  coordinates.spacing = spacing;
  await deployment.click();
  assert.equal(await acme.getByRole('button', { name: 'acme-web', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.ok(coordinates.initial.filter(({ edgeFrom }) => edgeFrom.startsWith('lynqnode:')).every(({ sourceSide, targetSide }) => sourceSide === 'west' && targetSide === 'west'));
  assert.ok(coordinates.initial.filter(({ edgeTo }) => edgeTo.startsWith('lynqnode:')).every(({ targetSide }) => targetSide === 'north'));
  await acme.getByRole('button', { name: 'acme-web', exact: true }).click();
  assert.equal(await viewport.evaluate((screen) => {
    const { top, bottom, left, right } = screen.getBoundingClientRect();
    return [...screen.querySelectorAll('[data-topology-anchor]')].filter((element) => !element.closest('details:not([open])'))
      .every((element) => {
        const rect = element.getBoundingClientRect();
        return rect.top >= top - 1 && rect.left >= left - 1 && rect.bottom <= bottom + 1 && rect.right <= right + 1;
      });
  }), true, 'fit contains all visible resources');
  await capture('fit');

  await viewport.scrollIntoViewIfNeeded();
  const b = await viewport.boundingBox();
  if (!mobile) {
    await page.mouse.move(b.x + 4, b.y + 40);
    const scroll = await page.evaluate(() => window.scrollY);
    await page.mouse.wheel(0, 100);
    await page.waitForFunction((previous) => window.scrollY !== previous, scroll);
    assert.deepEqual(await transform(), initial, 'plain wheel scrolls page without moving camera');
    await viewport.scrollIntoViewIfNeeded();
    const box = await viewport.boundingBox();
    await page.mouse.move(box.x + 4, box.y + 42);
    await page.mouse.down();
    await page.mouse.move(box.x + 126, box.y + 122, { steps: 6 });
    await page.mouse.up();
    assert.ok((await transform()).x > initial.x + 110);
    const beforeWheel = (await transform()).scale;
    await page.keyboard.down('Alt');
    await page.mouse.wheel(0, -140);
    await page.keyboard.up('Alt');
    await page.waitForFunction((scale) => +document.querySelector('[data-topology-world]').dataset.scale > scale, beforeWheel);
  } else {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    const x = Math.round(b.x + b.width / 2);
    const y = Math.round(Math.min(b.y + 260, 630));
    const p = (id, x, y) => ({ id, x, y });
    const scroll = await page.evaluate(() => window.scrollY);
    await touch('touchStart', p(1, x, y));
    await touch('touchMove', p(1, x, y - 105));
    await touch('touchEnd');
    await page.waitForFunction((previous) => window.scrollY !== previous, scroll);
    assert.deepEqual(await transform(), initial, 'one finger still scrolls in browsing mode');

    const mode = previewMap.getByRole('button', { name: 'Pan mode' });
    await mode.tap();
    assert.equal(await mode.getAttribute('aria-pressed'), 'true');
    await viewport.scrollIntoViewIfNeeded();
    const area = await viewport.boundingBox();
    const pinchY = Math.round(Math.max(area.y + 24, Math.min(area.y + 160, 620)));
    const pinchX = Math.round(area.x + area.width / 2);
    assert.equal(await viewport.evaluate((el, point) => el.contains(document.elementFromPoint(point.x, point.y)), { x: pinchX, y: pinchY }), true);
    await touch('touchStart', p(1, pinchX - 25, pinchY), p(2, pinchX + 25, pinchY));
    await touch('touchMove', p(1, pinchX - 58, pinchY + 15), p(2, pinchX + 58, pinchY + 15));
    await touch('touchEnd');
    assert.ok((await transform()).scale > initial.scale * 1.5, `two-finger Pan mode pinch zooms: ${JSON.stringify(await transform())}`);
    const beforeDrag = await transform();
    const blank = await viewport.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      for (let y = Math.max(90, Math.ceil(rect.top + 12)); y < Math.min(innerHeight - 60, rect.bottom - 64); y += 12) {
        for (let x = Math.ceil(rect.left + 6); x < rect.right - 64; x += 15) {
          const hit = document.elementFromPoint(x, y);
          if (element.contains(hit) && !hit.closest('button, summary, a, input, select, textarea')) return { x, y };
        }
      }
      return null;
    });
    assert.ok(blank, 'a visible blank pan target exists');
    await touch('touchStart', p(3, blank.x, blank.y));
    await touch('touchMove', p(3, blank.x + 49, blank.y + 48));
    await touch('touchEnd');
    await page.waitForFunction((x) => new DOMMatrix(getComputedStyle(document.querySelector('[data-topology-world]')).transform).e >= x + 45, beforeDrag.x);

    await previewMap.getByRole('button', { name: 'Pan mode' }).tap();
  }
  coordinates.gesture = await points();
  assert.deepEqual(coordinates.gesture.map(({ path }) => path), coordinates.initial.map(({ path }) => path), 'camera transforms do not reroute world paths');
  await capture('gesture');
  await fit();

  await viewport.focus();
  await viewport.press('+');
  assert.ok((await transform()).scale > initial.scale);
  for (let step = 0; step < 7; step++) await viewport.press('Shift+ArrowLeft');
  assert.ok((await transform()).x > 800);
  await viewport.press('0');
  for (let step = 0; step < 10; step++) await viewport.press('+');
  assert.equal((await transform()).scale, 2.5);
  for (let step = 0; step < 22; step++) await viewport.press('-');
  assert.equal((await transform()).scale, .2);
  await viewport.press('0');
  assert.ok(Math.abs((await transform()).x - initial.x) < .2, 'keyboard Fit recovers after far pan');
  await fit();
  if (!mobile) {
    const oldWidth = await world.evaluate((element) => element.offsetWidth);
    await page.setViewportSize({ width: width >= 1400 ? 1220 : 1024, height: 940 });
    await page.waitForFunction((old) => document.querySelector('[data-topology-world]').offsetWidth !== old,
      oldWidth, { timeout: 3000 });
    await fit();
    coordinates.resized = await points();
    await page.setViewportSize({ width, height: 980 });
    await page.waitForFunction((old) => document.querySelector('[data-topology-world]').offsetWidth === old, oldWidth);
    await fit();
  }

  const beforeUpdate = await transform();
  const checkbox = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Select beta', exact: true }) }).getByRole('checkbox', { name: /^active/ });
  await checkbox.check();
  const beta = previewMap.getByRole('group', { name: 'LynqNode customers/beta-web' });
  await beta.getByRole('button', { name: 'beta-web', exact: true }).and(previewMap.locator('[data-workload-phase=Pending]')).waitFor();
  const pendingBounds = await beta.evaluate(({ offsetLeft, offsetTop, offsetWidth, offsetHeight }) => [offsetLeft, offsetTop, offsetWidth, offsetHeight]);
  await capture('pending');
  await previewMap.locator('[data-workload=beta-web][data-workload-phase=Ready]').waitFor();
  assert.deepEqual(await beta.evaluate(({ offsetLeft, offsetTop, offsetWidth, offsetHeight }) => [offsetLeft, offsetTop, offsetWidth, offsetHeight]), pendingBounds);
  await viewport.locator('[data-topology-edge=route][data-edge-from^="Service/customers/"]').last().waitFor({ state: 'attached' });
  const activeEdges = await points();
  assert.ok(activeEdges.some(({ edgeFrom, edgeTo }) => edgeFrom === 'render:lynq' && edgeTo.endsWith('/beta-web')));
  await previewMap.locator('[data-workload=beta-web]').click();
  assert.deepEqual(await parallelToBoundary(), []);
  await capture('three-fit');
  await previewMap.getByRole('button', { name: 'Zoom in', exact: true }).click();
  assert.deepEqual(await parallelToBoundary(), []);
  await capture('three-zoom');
  await fit();
  await panel.getByRole('button', { name: 'Open app for beta' }).click();
  await panel.getByRole('status', { name: 'HTTP response' }).getByText('HTTP 200').waitFor();
  await viewport.locator('[data-http-signal]').waitFor({ state: 'attached' });
  await capture('http');
  await checkbox.uncheck();
  await previewMap.locator('[data-workload=beta-web]').waitFor({ state: 'detached' });
  assert.equal(await previewMap.locator('[data-topology-anchor^="lynqnode:"]').count(), 2);
  assert.equal((await transform()).scale, beforeUpdate.scale);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const terminal = page.getByRole('textbox', { name: /command/i });
  await terminal.fill('UPDATE customers SET active = FALSE;');
  await terminal.press('Enter');
  await previewMap.getByText('No observed workloads').waitFor();
  assert.equal(await previewMap.getByRole('group', { name: /^LynqNode customers\// }).count(), 0);
  await fit();
  await capture('empty');
  assert.equal((await page.goto(new URL('playground?preset=database', preview).href)).status(), 200);
  const alternate = panel.getByRole('region', { name: 'Rendered topology' });
  const db = alternate.getByRole('group', { name: /LynqNode .*acme-db/ });
  await db.getByText('StatefulSet', { exact: true }).waitFor();
  assert.equal(await db.getByText('Secret', { exact: true }).count(), 1);
  await terminal.fill("UPDATE customers SET active = TRUE;");
  await terminal.press('Enter');
  await alternate.getByRole('group', { name: /LynqNode .*beta-db/ }).getByRole('button', { name: 'beta-db', exact: true }).click();
  assert.equal(await alternate.getByRole('group', { name: /^LynqNode / }).count(), 3);
  await fit(alternate);
  await alternate.locator('[data-topology-edge]').first().waitFor({ state: 'attached' });
  assert.deepEqual(await parallelToBoundary(alternate), []);
  if (captures) await alternate.screenshot({ path: join(captures, `canvas-${width}-${colorScheme}-database-fit.png`) });
  await alternate.getByRole('button', { name: 'Zoom in', exact: true }).click();
  assert.deepEqual(await parallelToBoundary(alternate), []);
  if (captures) await alternate.screenshot({ path: join(captures, `canvas-${width}-${colorScheme}-database-zoom.png`) });
  assert.deepEqual(errors, []);
  if (captures) await writeFile(join(captures, `canvas-${width}-${colorScheme}.json`), JSON.stringify(coordinates, null, 2));
  console.log(`${width} ${colorScheme}: directional ports, pan/zoom/fit, LynqNode and live HTTP passed`);
  await page.close();
}

async function unrelatedCardCrossings(world) {
  return world.evaluate((root) => {
    const anchors = new Map([...root.querySelectorAll('[data-topology-anchor]')]
      .filter((element) => !element.closest('details:not([open])'))
      .map((element) => [element.dataset.topologyAnchor, { element, bounds: element.getBoundingClientRect() }]));
    return [...root.querySelectorAll('[data-topology-edge] > path:first-child')].flatMap((path) => {
      const { edgeFrom, edgeTo } = path.parentElement.dataset;
      const source = anchors.get(edgeFrom)?.element;
      const target = anchors.get(edgeTo)?.element;
      if (!source || !target) return [];
      const obstacles = [...anchors].filter(([, { element }]) =>
        !element.contains(source) && !element.contains(target) && !source.contains(element) && !target.contains(element));
      const matrix = path.getScreenCTM();
      const length = path.getTotalLength();
      for (let distance = 0; distance <= length; distance += 2) {
        const point = path.getPointAtLength(distance).matrixTransform(matrix);
        const hit = obstacles.find(([, { bounds }]) =>
          point.x > bounds.left && point.x < bounds.right && point.y > bounds.top && point.y < bounds.bottom);
        if (hit) return [{ edgeFrom, edgeTo, card: hit[0] }];
      }
      return [];
    });
  });
}

async function locateLargeWorkspace(renderedOnly) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true, hasTouch: true, reducedMotion: 'reduce',
  });
  const url = new URL(renderedOnly ? 'playground?preset=database' : 'playground', preview);
  assert.equal((await page.goto(url.href)).status(), 200);
  await page.getByRole('table', { name: 'customers records' }).waitFor();
  const terminal = page.getByRole('textbox', { name: /command/i });
  const inserted = Array.from({ length: 12 }, (_, index) =>
    `('tenant-${String(index + 1).padStart(2, '0')}', TRUE, 'basic', 'nginx:1.27')`);
  await terminal.fill(`INSERT INTO customers (id, active, plan, image) VALUES ${inserted.join(', ')};`);
  await terminal.press('Enter');

  const map = page.getByRole('region', { name: renderedOnly ? 'Rendered topology' : 'Cluster overview' });
  await map.getByText(renderedOnly ? '14 LynqNodes' : '14/14 workloads ready', { exact: true }).waitFor();
  const screen = map.getByRole('region', { name: 'Topology canvas' });
  const world = screen.locator('[data-topology-world]');
  await map.locator('[data-topology-edge][data-edge-to^="lynqnode:"]').nth(13).waitFor({ state: 'attached' });
  if (!renderedOnly) await map.locator('[data-topology-edge="route"]').nth(13).waitFor({ state: 'attached' });
  assert.deepEqual(await unrelatedCardCrossings(world), []);
  const zoom = map.getByRole('button', { name: 'Zoom in', exact: true });
  for (let step = 0; step < 10 && Number(await world.getAttribute('data-scale')) < 1.75; step++) {
    await zoom.click();
  }
  const before = await world.evaluate((element) => element.style.transform);
  await page.getByRole('region', { name: 'Database rows' }).getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Select tenant-12', exact: true }).click();
  assert.equal(await world.evaluate((element) => element.style.transform), before, 'ordinary row selection preserves the camera');

  const name = renderedOnly ? 'tenant-12-db' : 'tenant-12-web';
  const target = map.getByRole('group', { name: `LynqNode customers/${name}`, exact: true });
  const inView = () => target.evaluate((element) => {
    const tile = element.getBoundingClientRect();
    const viewport = element.closest('[aria-label="Topology canvas"]').getBoundingClientRect();
    return tile.top >= viewport.top && tile.bottom <= viewport.bottom && tile.left >= viewport.left && tile.right <= viewport.right;
  });
  assert.equal(await inView(), false);
  await map.getByRole('button', { name: 'Locate selection', exact: true }).press('Enter');
  await page.waitForFunction((label) => document.activeElement?.getAttribute('aria-label') === label, name);
  await page.waitForFunction(() => {
    const element = document.activeElement?.closest('[data-topology-anchor]');
    const viewport = element?.closest('[aria-label="Topology canvas"]');
    if (!element || !viewport) return false;
    const tile = element.getBoundingClientRect();
    const screen = viewport.getBoundingClientRect();
    return tile.top >= screen.top && tile.bottom <= screen.bottom && tile.left >= screen.left && tile.right <= screen.right;
  });
  assert.ok(Number(await world.getAttribute('data-scale')) >= 1, 'located workload stays readable');
  assert.deepEqual(await unrelatedCardCrossings(world), []);
  if (captures) await screen.screenshot({ path: join(captures, `canvas-large-${renderedOnly ? 'rendered' : 'live'}.png`) });
  await map.getByRole('button', { name: 'Fit to view', exact: true }).click();
  assert.ok(Number(await world.getAttribute('data-scale')) < 1, 'Fit restores the full overview');
  await page.close();
}

try {
  if (captures) await mkdir(captures, { recursive: true });
  await exercise(1440, 'dark', false);
  await exercise(1440, 'light', false);
  await exercise(768, 'light', false);
  await exercise(390, 'dark', true);
  await exercise(390, 'light', true);
  await locateLargeWorkspace(false);
  await locateLargeWorkspace(true);
  console.log('14-workload live and rendered maps avoid unrelated cards, preserve the camera, locate keyboard focus, and restore Fit.');
} finally {
  await browser.close();
}
