import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3176/';
const screenshots = process.env.LYNQ_WALKTHROUGH_SCREENSHOTS;
const walkthroughs = JSON.parse(readFileSync(new URL('../generated/render/example-walkthroughs.json', import.meta.url), 'utf8'));
const schemas = {
  'blue-green': ['nodes', 'node_id', 6],
  'custom-domains': ['nodes', 'node_id', 10],
  'database-per-tenant': ['nodes', 'node_id', 6],
  'developer-sandboxes': ['developer_accounts', 'account_id', 10],
  'feature-flags': ['nodes', 'node_id', 9],
  'multi-tier': ['nodes', 'node_id', 10],
  'preview-environments': ['preview_environments', 'env_id', 11],
};
const cases = {
  'blue-green': [['blue-setup', 0], ['blue-live', 1], ['blue-stage', 1, 'v2.0.0'], ['blue-test', 1, 'green.test'], ['blue-switch', 1], ['blue-rollback', 1]],
  'custom-domains': [['domain-setup', 0], ['domain-default', 1, 'yourplatform.com'], ['domain-request', 1], ['domain-verify', 1, 'app.acme.com']],
  'database-per-tenant': [['db-before', 0], ['db-insert', 1], ['db-provision', 1, 'Instance'], ['db-remove', 0]],
  'developer-sandboxes': [['sandbox-before', 0], ['sandbox-signup', 1, '1'], ['sandbox-upgrade', 1, '2'], ['sandbox-close', 0]],
  'feature-flags': [['flags-setup', 0], ['flags-base', 1], ['flags-sso', 1, '1'], ['flags-filter', 1], ['flags-enable', 2], ['flags-disable', 1]],
  'multi-tier': [['tiers-setup', 0], ['tiers-data', 1], ['tiers-api', 2], ['tiers-web', 3], ['tiers-worker', 4]],
  'preview-environments': [['preview-before', 0], ['preview-open', 1, 'pr-1234.preview.company.com'], ['preview-push', 1, 'def456'], ['preview-expire', 0]],
};
const sharedSelector = {
  'blue-live': 'blue', 'blue-stage': 'blue', 'blue-test': 'blue', 'blue-switch': 'green', 'blue-rollback': 'blue',
};
const getStage = (slug, id) => walkthroughs[slug].find((stage) => stage.id === id);
const getObject = (stage, id) => stage.nodes.flatMap(({ objects }) => objects).find((object) => object.id === id);
const getManifest = (slug, stage, id) => getObject(getStage(slug, stage), id).manifest;
const container = (manifest) => manifest.spec.template.spec.containers[0];
const env = (manifest, name) => container(manifest).env.find((entry) => entry.name === name);

function checkCueFacts() {
  const preview = 'preview-environments';
  const domains = 'custom-domains';
  const flags = 'feature-flags';
  const tiers = 'multi-tier';
  const sandbox = 'developer-sandboxes';
  const database = 'database-per-tenant';
  const host = (slug, stage, id) => getManifest(slug, stage, id).spec.rules[0].host;
  const image = (stage) => container(getManifest(preview, stage, 'app')).image.split(':').at(-1);
  const sso = (stage) => env(getManifest(flags, stage, 'app'), 'FEATURE_SSO').value;
  const dbRef = (stage, id) => env(getManifest(tiers, stage, id), 'DATABASE_URL').valueFrom.secretKeyRef.name;
  const plan = (stage) => getManifest(sandbox, stage, 'config').data.PLAN_TYPE;
  const replicas = (stage) => getManifest(sandbox, stage, 'api').spec.replicas;
  const instance = getManifest(database, 'db-provision', 'rds-instance');
  const provider = instance.spec.forProvider;
  const claim = getManifest(tiers, 'tiers-data', 'postgres').spec.volumeClaimTemplates[0];
  const ai = getObject(getStage(flags, 'flags-enable'), 'ai-assistant');
  const aiNode = getStage(flags, 'flags-enable').nodes.find(({ form }) => form === 'ai-assistant');
  const custom = getObject(getStage(domains, 'domain-verify'), 'custom-ingress');
  const objectName = (slug, stage, id) => getObject(getStage(slug, stage), id).name;
  const expected = [
    [preview, 'preview-open', [host(preview, 'preview-open', 'ingress')]],
    [preview, 'preview-push', [`Image tag ${image('preview-open')} → ${image('preview-push')}`]],
    [preview, 'preview-expire', [`Namespace ${objectName(preview, 'preview-push', 'ns')} · out of plan`, 'Preview row deleted']],
    [domains, 'domain-default', [host(domains, 'domain-default', 'default-ingress')]],
    [domains, 'domain-request', ['Ingress absent', custom.name, 'domain_verified=0']],
    [domains, 'domain-verify', [host(domains, 'domain-verify', 'custom-ingress'), 'domain_verified=1']],
    [flags, 'flags-base', [`FEATURE_SSO = ${sso('flags-base')}`]],
    [flags, 'flags-sso', [`FEATURE_SSO ${sso('flags-base')} → ${sso('flags-sso')}`]],
    [flags, 'flags-filter', ['0 rows']],
    [flags, 'flags-enable', [`GPU request: ${container(ai.manifest).resources.requests['nvidia.com/gpu']}`]],
    [flags, 'flags-disable', [`LynqNode ${aiNode.name} · out of plan`, 'feature_ai_assistant = 0']],
    [tiers, 'tiers-data', [`Claim ${claim.metadata.name}: ${claim.spec.resources.requests.storage}`]],
    [tiers, 'tiers-api', ['Redis host', new URL(env(getManifest(tiers, 'tiers-api', 'api'), 'REDIS_URL').value).hostname]],
    [tiers, 'tiers-web', ['API_URL', env(getManifest(tiers, 'tiers-web', 'web'), 'API_URL').value]],
    [tiers, 'tiers-worker', ['DB Secret ref', dbRef('tiers-worker', 'worker')]],
    [sandbox, 'sandbox-signup', [`Plan: ${plan('sandbox-signup')}`, `Replicas: ${replicas('sandbox-signup')}`]],
    [sandbox, 'sandbox-upgrade', [`Plan ${plan('sandbox-signup')} → ${plan('sandbox-upgrade')}`, `Replicas ${replicas('sandbox-signup')} → ${replicas('sandbox-upgrade')}`]],
    [sandbox, 'sandbox-close', [`Namespace ${objectName(sandbox, 'sandbox-upgrade', 'ns')} · out of plan`, 'is_active = 0']],
    [database, 'db-insert', [`Source row: ${getStage(database, 'db-insert').nodes[0].uid}`]],
    [database, 'db-provision', [`Class: ${provider.dbInstanceClass}`, `Storage: ${provider.allocatedStorage} GiB`]],
    [database, 'db-remove', [`Deployment ${objectName(database, 'db-provision', 'app')} · out of plan`,
      `${instance.kind} ${instance.metadata.name} · policy: ${instance.metadata.annotations['lynq.sh/deletion-policy']}`]],
  ];
  for (const [slug, id, lines] of expected) assert.deepEqual(getStage(slug, id).cue.lines, lines, id);
  assert.equal(getObject(getStage(domains, 'domain-request'), custom.id), undefined);
  assert.equal(host(domains, 'domain-default', 'default-ingress'), host(domains, 'domain-request', 'default-ingress'));
  assert.equal(getObject(getStage(flags, 'flags-filter'), ai.id), undefined);
  assert.equal(getStage(flags, 'flags-filter').cue.item, getStage(flags, 'flags-filter').tables[1]);
  assert.equal(getObject(getStage(flags, 'flags-disable'), ai.id), undefined);
  assert.equal(sso('flags-disable'), sso('flags-sso'));
  assert.equal(getStage(database, 'db-insert').nodes[0].objects.length, 0);
  assert.deepEqual(getObject(getStage(database, 'db-provision'), 'app').dependIds, ['rds-instance']);
  assert.equal(getObject(getStage(database, 'db-remove'), 'rds-instance'), undefined);
  assert.equal(provider.skipFinalSnapshot, false);
}
checkCueFacts();

async function checkCue(map, stage) {
  const cue = stage.cue;
  const locator = map.locator('[data-stage-cue]:not([aria-hidden="true"] *)');
  assert.equal(await locator.count(), cue ? 1 : 0, stage.id);
  if (!cue) return;
  const node = stage.nodes.find(({ name }) => name === cue.node);
  const object = node?.objects.find(({ id }) => id === cue.resource);
  const key = node
    ? object ? `render:${node.namespace}/${node.name}/${object.id}` : `lynqnode:${node.namespace}/${node.name}`
    : cue.anchor;
  assert.equal(await locator.evaluate((element) => element.closest('[data-topology-anchor]').dataset.topologyAnchor), key);
  assert.deepEqual(await locator.locator(':scope > span').allTextContents(), cue.lines);
  if (object) assert.equal(await locator.evaluate((element) => element.closest('button').title), `${object.kind}/${object.name}`);
  if (cue.item) assert.equal(await locator.evaluate((element) => element.parentElement.previousElementSibling.textContent), cue.item);
  await map.page().waitForFunction(() => {
    const world = document.querySelector('[data-topology-world]');
    const cue = world.querySelector('[data-stage-cue]:not([aria-hidden="true"] *)');
    const viewport = world.parentElement.getBoundingClientRect();
    const card = cue.closest('[data-topology-anchor]').getBoundingClientRect();
    const bounds = cue.getBoundingClientRect();
    return [card, bounds].every((rect) => rect.top >= viewport.top - 1 && rect.bottom <= viewport.bottom + 1 &&
      rect.left >= viewport.left - 1 && rect.right <= viewport.right + 1) && cue.scrollWidth <= cue.clientWidth + 1;
  });
}

async function checkSharedSelector(map, slug, id) {
  const color = slug === 'blue-green' ? sharedSelector[id] : undefined;
  const cues = map.locator('button[data-topology-anchor] [data-selector-cue]');
  if (!color) {
    assert.equal(await cues.count(), 0);
    return;
  }
  const [node] = walkthroughs[slug].find((stage) => stage.id === id).nodes;
  const service = node.objects.find((item) => item.id === 'svc-main');
  assert.deepEqual(service.manifest.spec.selector, { app: node.uid, color });
  assert.deepEqual(service.dependIds, ['blue', 'green']);
  const deployments = node.objects.filter((item) => item.kind === 'Deployment' && item.namespace === service.namespace);
  const matches = deployments.filter((item) => Object.entries(service.manifest.spec.selector)
    .every(([key, value]) => item.manifest.spec.template.metadata.labels[key] === value));
  assert.deepEqual(matches.map((item) => item.id), [color]);
  for (const testColor of ['blue', 'green']) {
    const testService = node.objects.find((item) => item.id === `${testColor}-test`);
    assert.deepEqual(testService.manifest.spec.selector, { app: node.uid, color: testColor });
  }
  assert.deepEqual(await cues.evaluateAll((elements) => elements.map((element) => [element.closest('button').title, element.textContent])), [
    [`Deployment/${matches[0].name}`, 'Pod label match'],
    [`Service/${service.name}`, `Selects ${color[0].toUpperCase()}${color.slice(1)}`],
  ]);
  assert.equal(await map.getByText('Traffic color', { exact: true }).count(), 0);
  await map.page().waitForFunction(() => {
    const world = document.querySelector('[data-topology-world]');
    const viewport = world.parentElement.getBoundingClientRect();
    const cues = [...world.querySelectorAll('button[data-topology-anchor] [data-selector-cue]')];
    return cues.length === 2 && cues.every((cue) => {
      const rect = cue.getBoundingClientRect();
      return rect.top >= viewport.top && rect.bottom <= viewport.bottom &&
        rect.left >= viewport.left && rect.right <= viewport.right;
    });
  });
}

const browser = await chromium.launch();
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 390 ? 844 : 900 },
      hasTouch: width === 390, isMobile: width === 390, colorScheme: width === 390 ? 'light' : 'dark',
      reducedMotion: width === 390 ? 'reduce' : 'no-preference',
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const map = page.getByRole('complementary', { name: 'Example topology' });
    const waitForStage = (id) => page.waitForFunction((id) =>
      document.querySelector('[data-example-step]')?.dataset.exampleStep === id, id);
    const visitStage = async (id) => {
      await page.locator(`#${id}`).evaluate((marker) => marker.scrollIntoView({ behavior: 'instant' }));
      await waitForStage(id);
    };
    const checkEmpty = async () => {
      assert.match(await map.innerText(), /No database table or Kubernetes resources yet/);
      assert.equal(await map.getByRole('table').count(), 0);
      assert.equal(await map.locator('[data-topology-anchor]').count(), 0);
    };
    for (const [slug, stages] of Object.entries(cases)) {
      const url = new URL(`examples/${slug}`, base);
      assert.equal((await page.goto(url.href)).status(), 200);
      await map.waitFor();
      console.log(`${width}px: ${slug}`);
      await waitForStage('start');
      await checkEmpty();
      const world = await map.locator('[data-topology-world]').elementHandle();
      const panelHeight = (await map.boundingBox()).height;
      if (screenshots) await page.screenshot({ path: `${screenshots}/${slug}-start-${width}.png` });

      const [table, primary, count] = schemas[slug];
      await visitStage('schema');
      const schema = map.getByRole('table', { name: `External MySQL ${table}` });
      assert.equal(await schema.getByRole('row').count(), count + 1, `${slug} column count`);
      assert.match(await schema.getByRole('row', { name: new RegExp(`^${primary} `) }).innerText(), /VARCHAR\(63\).*PK/s);
      assert.equal(await schema.locator('[data-walkthrough-key]').count(), slug === 'blue-green' ? 0 : 1);
      const dataRows = await schema.locator('tbody tr').allTextContents();
      assert.deepEqual(dataRows, walkthroughs[slug][1].schema.columns.map(({ name, type, primary }) =>
        name + type + (primary ? 'PK' : '')), `${slug} rendered schema`);
      await page.waitForFunction((table) => table.offsetHeight <= table.parentElement.clientHeight + 1, await schema.elementHandle());
      assert.equal(await map.locator('[data-topology-anchor]').count(), 0);
      if (screenshots) await page.screenshot({ path: `${screenshots}/${slug}-schema-${width}.png` });
      for (const [id, nodes, text] of [...stages, ...stages.toReversed()]) {
        await visitStage(id);
        assert.equal(await map.locator('[data-topology-anchor="render:lynq"]').count(), 1);
        assert.equal(await map.getByRole('table').count(), 0);
        assert.equal(await map.locator('[data-rendered-workload]:not([aria-hidden="true"])').count(), nodes, `${slug}/${id} LynqNodes`);
        assert.ok(await world.evaluate((element) => element.isConnected), `${slug}/${id} scene remounted`);
        assert.equal((await map.boundingBox()).height, panelHeight, `${slug}/${id} sticky panel height`);
        if (text) assert.ok((await map.innerText()).includes(text), `${slug}/${id} missing ${text}`);
        await checkSharedSelector(map, slug, id);
        await checkCue(map, getStage(slug, id));
      }
      const [id] = stages[1];
      await visitStage(id);
      await visitStage('schema');
      assert.equal(await schema.count(), 1);
      await visitStage('start');
      await checkEmpty();
      await page.goto('about:blank');
      await page.goto(new URL(`#${width === 390 ? 'database-schema' : 'schema'}`, url).href);
      await waitForStage('schema');
      if (width === 390) {
        await page.waitForFunction(() => {
          const heading = document.getElementById('database-schema').getBoundingClientRect();
          const panel = document.querySelector('[data-example-step]').getBoundingClientRect();
          return heading.top >= panel.bottom && heading.bottom <= innerHeight;
        });
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    }
    await page.goto(new URL('examples/preview-environments', base).href);
    await waitForStage('start');
    const amount = await page.locator('#schema').evaluate((marker) =>
      Math.round(marker.getBoundingClientRect().top - parseFloat(getComputedStyle(marker).scrollMarginTop) + 6));
    await page.mouse.move(width === 390 ? 380 : 620, 700);
    await page.mouse.wheel(0, amount);
    await waitForStage('schema');
    await page.mouse.wheel(0, -amount);
    await waitForStage('start');
    await checkEmpty();

    await page.goto(new URL('examples/preview-environments#preview-push', base).href);
    await page.waitForFunction(() => document.querySelector('[data-example-step]')?.dataset.exampleStep === 'preview-push');
    const before = await map.boundingBox();
    assert.ok(before.y >= 0 && before.y + before.height <= (width === 390 ? 844 : 900));
    const anchor = map.getByRole('link', { name: 'Previous step' });
    await anchor.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('[data-example-step]')?.dataset.exampleStep === 'preview-open');
    assert.equal(await map.locator('button[title="Deployment/pr-1234-app"]').count(), 1);
    const zoom = map.getByLabel('Canvas zoom');
    if (width === 390) await page.waitForFunction(() => {
      const output = document.querySelector('[data-example-step] [aria-label="Canvas zoom"]');
      return parseInt(output?.textContent ?? '', 10) >= 70;
    });
    const initialZoom = parseInt(await zoom.innerText(), 10);
    if (screenshots) {
      await page.screenshot({ path: `${screenshots}/example-preview-${width}.png` });
    }
    await map.getByRole('button', { name: 'Zoom in' }).click();
    assert.ok(parseInt(await zoom.innerText(), 10) > initialZoom);
    const deployment = await map.getByRole('button', { name: /Deployment.*pr-1234-app/ }).elementHandle();
    const camera = () => map.locator('[data-topology-world]').evaluate((element) => element.style.transform);
    const manualCamera = await camera();
    await visitStage('preview-push');
    assert.ok(await deployment.evaluate((element) => element.isConnected), 'The existing Deployment was replaced');
    assert.equal(await camera(), manualCamera, 'Stage change reset manual zoom or pan');
    if (width === 1440) await page.waitForFunction(() =>
      document.querySelector('button[title="Deployment/pr-1234-app"]').getAnimations().some((animation) =>
        animation.effect.getKeyframes()[0].outline));
    await deployment.evaluate((element) => element.focus({ preventScroll: true }));
    await visitStage('preview-expire');
    assert.equal(await map.getByRole('button', { name: /Deployment.*pr-1234-app/ }).count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Topology canvas');
    if (width === 1440) {
      await page.waitForFunction(() => document.querySelector('[data-scene-exit^="render:"][inert][aria-hidden="true"]'));
      await visitStage('preview-push');
      assert.equal(await map.locator('[data-scene-exit^="render:"], [data-scene-exit^="lynqnode:"]').count(), 0,
        'A rapid reversal left copies of restored resources');
    } else {
      assert.equal(await map.locator('[data-scene-exit]').count(), 0, 'Reduced motion retained exit copies');
      await visitStage('preview-push');
    }
    await map.getByRole('button', { name: 'Fit to view' }).click();
    await page.reload();
    await page.waitForFunction(() => document.querySelector('[data-example-step]')?.dataset.exampleStep === 'preview-open');
    assert.deepEqual(errors, []);
    console.log(`${width}px: all seven walkthroughs, reverse scrolling, direct links, keyboard, canvas and reload passed`);
    await page.close();
  }
} finally {
  await browser.close();
}
