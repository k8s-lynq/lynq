import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const url = new URL('playground', process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/').href;
const fixtures = process.env.LYNQ_DIAGNOSTIC_FIXTURES;
const captures = process.env.LYNQ_COMPATIBILITY_CAPTURES;
const source = await readFile(new URL('../../examples/customer-web/lynqform.yaml', import.meta.url), 'utf8');
const equivalent = '# The same form, with explicit service defaults.\n' + source
  .replace('ports: [{ port: 80, targetPort: 80 }]', 'type: ClusterIP\n          ports: [{ protocol: TCP, targetPort: 80, port: 80 }]');
const betaError = source.replace('{{ .plan }}', '{{ if eq .uid "beta" }}{{ .tier }}{{ else }}{{ .plan }}{{ end }}'.replaceAll('"beta"', '\\"beta\\"'));
const neighborNames = ['acme', 'gamma'];
const allNames = ['acme', 'beta', 'gamma'];
const browser = await chromium.launch();
if (captures) await mkdir(captures, { recursive: true });

async function workspace(width) {
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 940 }, colorScheme: width === 390 ? 'dark' : 'light',
    isMobile: width === 390, hasTouch: width === 390, reducedMotion: width === 390 ? 'reduce' : 'no-preference',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(18000);
  assert.equal((await page.goto(url)).status(), 200);
  const cluster = page.getByRole('region', { name: 'Browser cluster' });
  const node = (name) => cluster.getByRole('group', { name: `LynqNode customers/${name}-web`, exact: true });
  const ready = (name) => node(name).getByRole('button', { name: `Service ${name}-web, 1 endpoint`, exact: true });
  const terminal = page.getByRole('textbox', { name: /command/i });
  const run = async (line) => { await terminal.fill(line); await terminal.press('Enter'); };
  const menu = page.getByRole('button', { name: 'Presets & data' });
  const openMenu = async () => { if (await menu.getAttribute('aria-expanded') === 'false') await menu.click(); };
  const capture = async (name) => { if (captures) await page.screenshot({ path: join(captures, name + '.png') }); };
  const readyAll = async (names = allNames) => {
    for (const name of names) await ready(name).waitFor();
  };
  const select = async (name) => page.getByRole('button', { name: 'Select ' + name, exact: true }).click();
  const http = async (name, tag) => {
    await select(name);
    await cluster.getByRole('button', { name: 'Open app for ' + name, exact: true }).click();
    const response = cluster.getByRole('status', { name: 'HTTP response' });
    await response.getByText('HTTP 200', { exact: true }).waitFor();
    const output = await response.innerText();
    assert.match(output, new RegExp(`"customer":"${name}"`));
    if (tag) assert.ok(output.includes(`"image":"nginx:${tag}"`));
  };
  const apply = async (text) => {
    await page.getByRole('group', { name: 'Workspace views' }).getByRole('button', { name: 'lynqform.yaml', exact: true }).click();
    await page.getByLabel('lynqform.yaml', { exact: true }).locator('.cm-content').fill(text);
    await page.getByRole('button', { name: /^Save / }).click();
    await run('kubectl apply -f lynqform.yaml');
  };
  const usePreset = async (name) => {
    await openMenu();
    await page.getByRole('button', { name, exact: true }).click();
  };
  const load = async (path) => {
    await openMenu();
    const cases = page.getByRole('region', { name: 'Local case files' });
    await cases.getByLabel('Choose case file').setInputFiles(path);
    await cases.getByRole('button', { name: 'Replace workspace' }).click();
    await cases.getByText(/Case opened/).waitFor();
  };
  const ids = async (names) => page.evaluate((names) => {
    const root = document.querySelector('[aria-label="Browser cluster"]');
    return Object.fromEntries(names.map((name) => [name, {
      deployment: root.querySelector(`[aria-label="Deployment ${name}-web, 1/1 ready"]`)?.dataset.topologyAnchor,
      service: root.querySelector(`[aria-label="Service ${name}-web, 1 endpoint"]`)?.dataset.topologyAnchor,
      pods: [...root.querySelectorAll(`[data-placement^="${name}-web-"]`)].filter((element) => element.dataset.topologyAnchor).map((element) => element.dataset.topologyAnchor).sort(),
    }]));
  }, names);
  const startTracking = async (names) => {
    const before = await ids(names);
    assert.ok(Object.values(before).every(({ deployment, service, pods }) => deployment && service && pods.length === 1));
    await page.evaluate((before) => {
      const records = [];
      let frame;
      const sample = () => {
        for (const [name, { deployment, service, pods }] of Object.entries(before)) {
          const dep = document.querySelector(`[data-topology-anchor="${deployment}"]`);
          const svc = document.querySelector(`[data-topology-anchor="${service}"]`);
          const pod = document.querySelector(`[data-topology-anchor="${pods[0]}"]`);
          if (dep?.getAttribute('aria-label') !== `Deployment ${name}-web, 1/1 ready` ||
            svc?.getAttribute('aria-label') !== `Service ${name}-web, 1 endpoint` || !pod) records.push(name);
        }
        frame = requestAnimationFrame(sample);
      };
      frame = requestAnimationFrame(sample);
      window.stopTracking = () => { cancelAnimationFrame(frame); return records; };
    }, before);
    return async () => {
      assert.deepEqual(await page.evaluate(() => window.stopTracking()), []);
      assert.deepEqual(await ids(names), before);
      return before;
    };
  };
  return { context, page, cluster, node, ready, run, capture, readyAll, select, http, apply, usePreset, load, ids, startTracking };
}

try {
  const desktop = await workspace(1440);
  await desktop.page.getByRole('button', { name: 'Activate beta', exact: true }).click();
  await desktop.readyAll();
  await desktop.http('acme', '1.27');
  const checkEquivalent = await desktop.startTracking(allNames);
  await desktop.apply(equivalent);
  await desktop.cluster.locator('[data-event-reason="Sync completed"]').first().waitFor();
  await desktop.http('acme', '1.27');
  const initial = await checkEquivalent();
  await desktop.capture('equivalent-http-desktop');

  const checkSelective = await desktop.startTracking(neighborNames);
  await desktop.apply(betaError);
  await desktop.cluster.getByText('Missing template value .tier', { exact: true }).waitFor();
  await desktop.node('beta').getByRole('button', { name: /Service.*Skipped/ }).waitFor();
  // What beta applied before the error keeps running, as with the operator.
  assert.equal(await desktop.page.locator('[data-placement^="beta-web-"]').count(), initial.beta.pods.length);
  assert.equal(await desktop.cluster.getByRole('button', { name: /Open app for beta/ }).count(), 0);
  await desktop.http('acme');
  await desktop.http('gamma');
  await checkSelective();
  await desktop.cluster.getByRole('region', { name: 'Cluster overview' }).scrollIntoViewIfNeeded();
  await desktop.capture('mixed-runtime-desktop');

  await desktop.apply(source);
  await desktop.readyAll();
  const restored = await desktop.ids(allNames);
  assert.deepEqual(restored.beta, initial.beta);
  const checkNeighbors = await desktop.startTracking(neighborNames);
  await desktop.run("UPDATE customers SET image='nginx:1.28' WHERE id='beta';");
  await desktop.page.waitForFunction((pod) => ![...document.querySelectorAll('[data-topology-anchor]')].some((element) => element.dataset.topologyAnchor === pod), restored.beta.pods[0]);
  await desktop.readyAll();
  await desktop.http('beta', '1.28');
  assert.equal((await desktop.ids(['beta'])).beta.service, restored.beta.service);
  await checkNeighbors();

  await desktop.apply(source.replace('replicas: 1', 'replicas: 2'));
  const replicaMismatch = desktop.cluster.getByText('Deployment requests replicas: 2. The browser simulator supports one replica.');
  await replicaMismatch.waitFor();
  assert.equal(await desktop.cluster.getByRole('button', { name: /Open app/ }).count(), 0);
  await replicaMismatch.scrollIntoViewIfNeeded();
  await desktop.capture('unsupported-replicas-desktop');
  await desktop.run('kubectl get deployment acme-web');
  await desktop.page.getByRole('log').getByText(/Error from server \(NotFound\).*acme-web/).last().waitFor();
  await desktop.cluster.getByRole('button', { name: 'Edit LynqForm', exact: true }).click();
  assert.equal(await desktop.page.getByRole('region', { name: 'Workspace details' })
    .evaluate((element) => document.activeElement === element), true);

  await desktop.apply(source.replace('dependIds: [app]', 'dependIds: [app]\n      targetNamespace: elsewhere'));
  await desktop.cluster.getByRole('button', { name: /Service acme-web, Rendered only, Browser workloads must be in the customers namespace/ }).waitFor();
  await desktop.cluster.getByRole('button', { name: 'Deployment acme-web, 1/1 ready', exact: true }).waitFor();
  await desktop.page.locator('[data-placement^="acme-web-"]').first().waitFor();
  assert.equal(await desktop.cluster.getByRole('button', { name: /Open app/ }).count(), 0);
  await desktop.apply(source.replace('id: app', 'id: app\n      creationPolicy: Once'));
  await desktop.cluster.getByText(/creationPolicy: Once/).waitFor();
  await desktop.usePreset('Database per customer');
  await desktop.cluster.getByRole('region', { name: 'Rendered topology' }).getByRole('button', { name: /StatefulSet/ }).first().waitFor();
  assert.equal(await desktop.cluster.getByRole('button', { name: /Open app/ }).count(), 0);
  await desktop.usePreset('Web app');
  await desktop.readyAll();
  await desktop.http('beta', '1.28');
  await desktop.context.close();

  if (fixtures) {
    const mobile = await workspace(390);
    await mobile.readyAll(neighborNames);
    const old = await mobile.ids(neighborNames);
    await mobile.load(join(fixtures, 'same-web-comment.lynqcase.json'));
    await mobile.readyAll();
    const after = await mobile.ids(neighborNames);
    for (const name of neighborNames) {
      assert.notEqual(after[name].deployment, old[name].deployment);
      assert.notEqual(after[name].service, old[name].service);
      assert.notDeepEqual(after[name].pods, old[name].pods);
    }
    await mobile.http('beta');
    await mobile.load(join(fixtures, 'beta-only-render-error.lynqcase.json'));
    await mobile.readyAll(neighborNames);
    await mobile.node('beta').getByRole('button', { name: /Service.*Skipped/ }).waitFor();
    assert.equal(await mobile.page.locator('[data-placement^="beta-web-"]').count(), 0);
    await mobile.http('gamma');
    await mobile.cluster.getByRole('region', { name: 'Cluster overview' }).scrollIntoViewIfNeeded();
    await mobile.capture('mixed-case-mobile');
    await mobile.context.close();
  }
  console.log('Stable observed UIDs, continuous neighbor endpoints, real HTTP, staged image/cleanup and render-only transitions passed.');
} finally {
  await browser.close();
}
