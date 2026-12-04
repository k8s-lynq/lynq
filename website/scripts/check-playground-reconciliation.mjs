// Check staged UI and real observed resources on the running Playground.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const captures = process.env.LYNQ_RECONCILE_CAPTURES;
const browser = await chromium.launch();

async function exercise(width, colorScheme, reducedMotion) {
  const label = `${width}-${colorScheme}`;
  const mobile = width < 600;
  const viewport = { width, height: mobile ? 844 : 980 };
  const context = await browser.newContext({
    viewport, colorScheme, reducedMotion, isMobile: mobile, hasTouch: mobile,
    ...(captures && !mobile ? { recordVideo: { dir: captures, size: viewport } } : {}),
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const panel = page.getByRole('region', { name: 'Browser cluster' });
  const map = panel.getByRole('region', { name: 'Cluster overview' });
  const group = (name) => map.getByRole('group', { name: `LynqNode customers/${name}-web` });
  const waitStage = (name, value, action, resource) => page.waitForFunction((selector) =>
    [...document.querySelectorAll(selector)].some((node) => !node.closest('[aria-hidden="true"]')),
  `[data-topology-anchor="lynqnode:customers/${name}-web"][data-lifecycle-stage="${value}"][data-lifecycle-action="${action}"]${resource ? `[data-lifecycle-resource="${resource}"]` : ''}`,
  { timeout: 12000 });
  const phase = (name, value) => group(name).locator(`[data-workload-phase="${value}"]`);
  const deploy = (name) => group(name).getByRole('button', { name: /^Deployment / });
  const service = (name) => group(name).getByRole('button', { name: /^Service / });
  const terminal = page.getByRole('textbox', { name: /command/i });
  const output = page.getByRole('log');
  const run = async (sql) => {
    await terminal.fill(sql);
    await terminal.press('Enter');
  };
  const capture = async (name) => {
    if (captures) await map.screenshot({ path: join(captures, `${label}-${name}.png`) });
  };
  const proof = async (plan, image) => {
    await panel.getByRole('button', { name: 'Open app for beta' }).click();
    const response = panel.getByRole('status', { name: 'HTTP response' });
    await response.getByText('HTTP 200').waitFor();
    const body = JSON.parse(await response.locator('pre').innerText());
    assert.equal(body.customer, 'beta');
    assert.equal(body.plan, plan);
    assert.equal(body.image, image);
    return body.pod;
  };

  await page.addInitScript(() => localStorage.setItem('lynq-playground-tour-v1', '1'));
  assert.equal((await page.goto(new URL('playground', base).href)).status(), 200);
  await phase('acme', 'Ready').waitFor();
  await phase('gamma', 'Ready').waitFor();
  await page.getByRole('button', { name: 'Select beta', exact: true }).click();
  const anchor = (item) => item.evaluate((element) => element.dataset.topologyAnchor);
  const acme = await anchor(deploy('acme'));
  const gamma = await anchor(deploy('gamma'));
  await panel.evaluate((element) => {
    window.reconcileTrace = [];
    window.reconcileState = [];
    const events = new Set([...element.querySelectorAll('[data-event-reason]')].map((event) => event.dataset.eventKey));
    new MutationObserver(() => {
      const group = element.querySelector('[data-topology-anchor="lynqnode:customers/beta-web"]');
      const state = group ? [group.dataset.lifecycleAction, group.dataset.lifecycleStage, group.dataset.lifecycleResource,
        !!group.querySelector('[data-topology-anchor^="Deployment/"]'), !!group.querySelector('[data-topology-anchor^="Service/"]')] : [];
      if (JSON.stringify(window.reconcileState.at(-1)?.state) !== JSON.stringify(state)) {
        window.reconcileState.push({ ms: performance.now(), state });
      }
      for (const event of [...element.querySelectorAll('[data-event-reason]')].reverse()) {
        const id = event.dataset.eventKey;
        if (events.has(id)) continue;
        events.add(id);
        const { eventSource, eventReason, eventObject, eventKey } = event.dataset;
        window.reconcileTrace.push({ ms: performance.now(), eventSource, eventReason, eventObject, eventKey });
      }
    }).observe(element, { attributes: true, childList: true, subtree: true, characterData: true });
  });

  await run("UPDATE customers SET active = TRUE WHERE id = 'beta';");
  await output.getByText('Query OK, 1 row affected', { exact: true }).last().waitFor();
  assert.equal(await group('beta').count(), 0);
  await waitStage('beta', 'planning', 'create').catch(async (error) => {
    console.error(JSON.stringify(await page.evaluate(() => ({ states: window.reconcileState, trace: window.reconcileTrace })), null, 2));
    throw error;
  });
  assert.equal(await deploy('beta').count(), 0);
  assert.equal(await service('beta').count(), 0);
  await capture('01-node-planned');
  await deploy('beta').waitFor();
  assert.equal(await service('beta').count(), 0);
  await capture('02-deployment-before-service');
  await phase('beta', 'Ready').waitFor();
  await capture('03-ready');
  const originalDeployment = await anchor(deploy('beta'));
  const originalService = await anchor(service('beta'));
  const originalPod = await proof('basic', 'nginx:1.27');

  await run("UPDATE customers SET plan = 'pro' WHERE id = 'beta';");
  await waitStage('beta', 'applying', 'update', 'Deployment');
  assert.equal(await anchor(service('beta')), originalService);
  assert.equal(await anchor(deploy('beta')), originalDeployment);
  await capture('04-deployment-update');
  await phase('beta', 'Ready').waitFor();
  const proPod = await proof('pro', 'nginx:1.27');
  assert.notEqual(proPod, originalPod);
  await run("UPDATE customers SET image = 'nginx:1.28' WHERE id = 'beta';");
  await waitStage('beta', 'applying', 'update', 'Deployment');
  await phase('beta', 'Ready').waitFor();
  assert.notEqual(await proof('pro', 'nginx:1.28'), proPod);
  assert.equal(await anchor(service('beta')), originalService);
  assert.equal(await anchor(deploy('beta')), originalDeployment);

  const activityCount = () => page.evaluate(() => window.reconcileTrace.filter(({ eventSource }) => ['SQLite', 'Browser sync'].includes(eventSource)).length);
  const beforeInvalid = await activityCount();
  await run("SELECT id FROM customers WHERE id = 'beta';");
  await run("UPDATE customers SET plan = plan WHERE id = 'beta';");
  await run("UPDATE customers SET missing_column = 1 WHERE id = 'beta';");
  await output.getByText(/no such column/i).last().waitFor();
  await page.waitForTimeout(1700); // Observe past the ordinary hub debounce.
  assert.equal(await activityCount(), beforeInvalid);

  const serviceY = () => service('beta').evaluate((item) => item.offsetTop - item.parentElement.offsetTop);
  const serviceBeforeDelete = await serviceY();
  await run("UPDATE customers SET active = FALSE WHERE id = 'beta';");
  await waitStage('beta', 'deleting', 'delete');
  assert.equal(await deploy('beta').count(), 1);
  assert.equal(await service('beta').count(), 1);
  assert.equal(await panel.getByRole('button', { name: 'Open app for beta' }).count(), 0);
  await capture('05-node-removing');
  await waitStage('beta', 'deleting', 'delete', 'Service');
  assert.equal(await service('beta').count(), 1);
  assert.equal(await deploy('beta').count(), 0);
  assert.equal(await serviceY(), serviceBeforeDelete);
  await capture('06-deployment-gone');
  await group('beta').waitFor({ state: 'detached' });
  assert.equal(await anchor(deploy('acme')), acme);
  assert.equal(await anchor(deploy('gamma')), gamma);
  await capture('07-node-removed');

  const { trace, states } = await page.evaluate(() => ({ trace: window.reconcileTrace, states: window.reconcileState }));
  const reasons = trace.filter(({ eventObject, eventSource, eventReason }) => eventSource === 'SQLite' ||
    eventObject?.endsWith('/beta-web') && (eventSource === 'Browser sync' || eventReason === 'HTTP probe passed'))
    .sort((a, b) => Math.abs(a.ms - b.ms) < 1 && a.eventKey && b.eventKey && a.eventSource !== 'SQLite' && b.eventSource !== 'SQLite' ?
      Number(a.eventKey.split('/').at(-1)) - Number(b.eventKey.split('/').at(-1)) : a.ms - b.ms)
    .map(({ eventReason }) => eventReason);
  const ordered = ['SQL rows changed', 'LynqNode planned', 'Applying Deployment', 'Deployment applied',
    'Service waiting for Deployment', 'Applying Service', 'Service applied', 'HTTP probe passed',
    'LynqNode update planned', 'Applying Deployment', 'Deployment applied', 'HTTP probe passed',
    'LynqNode terminating', 'Deleting Deployment', 'Deployment removed', 'Deleting Service', 'Service removed', 'LynqNode cleanup complete'];
  let previous = -1;
  for (const event of ordered) {
    const index = reasons.indexOf(event, previous + 1);
    assert.ok(index > previous, JSON.stringify({ event, previous, reasons }));
    previous = index;
  }
  assert.equal(reasons.filter((reason) => reason === 'Applying Service').length, 1);
  assert.ok(trace.some(({ eventReason, eventObject }) => eventReason === 'Pod placement observed' && eventObject?.startsWith('Pod/beta-web-')));
  assert.ok(trace.some(({ eventReason, eventObject }) => eventReason === 'Pod ready observed' && eventObject?.startsWith('Pod/beta-web-')));
  assert.ok(trace.some(({ eventReason, eventObject }) => eventReason === 'EndpointSlice changed' && eventObject === 'Service/beta-web'));

  await run("INSERT INTO customers (id, active, plan) VALUES ('epsilon', TRUE, 'basic');");
  await waitStage('epsilon', 'planning', 'create');
  await run("DELETE FROM customers WHERE id = 'epsilon';");
  await group('epsilon').waitFor({ state: 'detached' });
  await run("UPDATE customers SET active = TRUE WHERE id = 'beta';");
  await waitStage('beta', 'planning', 'create');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await phase('acme', 'Ready').waitFor();
  await phase('gamma', 'Ready').waitFor();
  assert.equal(await group('beta').count(), 0);
  assert.equal(await group('epsilon').count(), 0);

  assert.equal((await page.goto(new URL('playground?preset=database', base).href)).status(), 200);
  const rendered = panel.getByRole('region', { name: 'Rendered topology' });
  await rendered.getByText('StatefulSet', { exact: true }).first().waitFor();
  await run("UPDATE customers SET active = TRUE WHERE id = 'beta';");
  await rendered.getByRole('group', { name: /LynqNode .*beta-db/ }).waitFor();
  assert.equal(await panel.locator('[data-lifecycle-stage]').count(), 0);
  assert.equal(await panel.locator('[data-event-source="Browser sync"]').count(), 0);
  assert.deepEqual(errors, []);
  const video = page.video();
  await context.close();
  if (captures) {
    await writeFile(join(captures, `${label}-trace.json`), JSON.stringify({ trace, states }, null, 2));
    if (video) await video.saveAs(join(captures, `${label}-reconciliation.webm`));
  }
  console.log(`${label} ${reducedMotion}: ordered create, plan/image update, readiness/HTTP, cleanup, no-op, failure, rapid changes and reset passed`);
}

try {
  if (captures) await mkdir(captures, { recursive: true });
  await exercise(1440, 'dark', 'no-preference');
  await exercise(390, 'light', 'reduce');
} finally {
  await browser.close();
}
