import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const origin = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const captures = process.env.LYNQ_UNPROVISIONED_CAPTURES;
const browser = await chromium.launch();

async function exercise(width, colorScheme, mobile) {
  const page = await browser.newPage({
    viewport: { width, height: mobile ? 844 : 980 }, colorScheme, isMobile: mobile, hasTouch: mobile,
    reducedMotion: mobile ? 'reduce' : 'no-preference',
  });
  await page.addInitScript(() => localStorage.setItem('lynq-playground-tour-v1', '1'));
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  assert.equal((await page.goto(new URL('playground', origin).href)).status(), 200);
  const panel = page.getByRole('region', { name: 'Browser cluster' });
  const map = panel.getByRole('region', { name: 'Cluster overview' });
  const node = map.getByRole('group', { name: 'LynqNode customers/beta-web', exact: true });
  const nodeHeading = node.getByRole('button', { name: 'beta-web', exact: true });
  const app = panel.getByRole('button', { name: 'Open app for beta' });
  const terminal = page.getByRole('textbox', { name: /command/i });
  const output = page.getByRole('log');
  const run = async (command) => { await terminal.fill(command); await terminal.press('Enter'); };
  const capture = async (name) => {
    if (captures) await map.screenshot({ path: join(captures, `${width}-${colorScheme}-${name}.png`) });
  };
  const ready = (name) => map.locator(`[data-workload="${name}-web"][data-workload-phase="Ready"]`);
  const neighborAnchors = (name) => map.getByRole('group', { name: `LynqNode customers/${name}-web`, exact: true })
    .locator('[data-topology-anchor^="Deployment/"], [data-topology-anchor^="Service/"]').evaluateAll((children) =>
      children.map((child) => child.dataset.topologyAnchor));
  const confirms = async (image) => {
    await app.click();
    const result = panel.getByRole('status', { name: 'HTTP response' });
    await result.getByText('HTTP 200').waitFor();
    const body = JSON.parse(await result.locator('pre').innerText());
    assert.equal(body.customer, 'beta');
    assert.equal(body.image, image);
    return body.pod;
  };

  await ready('acme').waitFor();
  await ready('gamma').waitFor();
  const neighbors = await Promise.all(['acme', 'gamma'].map(neighborAnchors));
  await page.getByRole('button', { name: 'Select beta', exact: true }).click();
  await run("UPDATE customers SET active = TRUE WHERE id = 'beta';");
  await ready('beta').waitFor();
  const oldPod = await confirms('nginx:1.27');
  const oldService = await node.locator('[data-topology-anchor^="Service/"]').getAttribute('data-topology-anchor');
  await node.evaluate((element) => {
    const left = element.offsetLeft;
    const top = element.offsetTop;
    window.betaIdentity = { element, left, top, shifted: false };
    new MutationObserver(() => {
      const current = window.betaIdentity;
      if (!element.isConnected || element.offsetLeft !== left || element.offsetTop !== top) current.shifted = true;
    }).observe(element.closest('[data-topology-world]'), { subtree: true, childList: true, attributes: true });
  });

  await run("UPDATE customers SET image = 'nginx:1.29' WHERE id = 'beta';");
  await node.locator('[data-workload-phase="Removing"]').waitFor();
  assert.equal(await node.locator('[data-topology-anchor^="Deployment/"]').count(), 1);
  assert.equal(await node.locator('[data-provisioning-status="unprovisioned"]').count(), 0);
  assert.equal(await app.count(), 0);
  await capture('removing');
  await node.locator('[data-workload-phase="Not provisioned"]').waitFor();
  const blocked = node.locator('[data-provisioning-status="unprovisioned"]');
  await blocked.first().waitFor();
  assert.equal(await blocked.count(), 2);
  assert.equal(await blocked.locator('[data-resource-label]').evaluateAll((labels) =>
    labels.every((label) => label.scrollWidth <= label.clientWidth)), true, 'planned labels fit inside each tile');
  for (const kind of ['Deployment', 'Service']) {
    await node.getByRole('button', { name: new RegExp(`^${kind} beta-web, Not provisioned, Image unavailable in the browser simulator: nginx:1\\.29$`) }).waitFor();
  }
  await nodeHeading.click();
  await panel.getByText('Image unavailable in the browser simulator: nginx:1.29', { exact: true }).filter({ visible: true }).waitFor();
  assert.equal(await map.locator('[data-placement^="beta-web-"]').count(), 0);
  assert.equal(await map.locator('[data-topology-edge="route"]').evaluateAll(
    (edges, oldService) => edges.filter((edge) => edge.dataset.edgeFrom === oldService).length, oldService,
  ), 0);
  assert.equal(await node.locator('[data-topology-anchor^="Deployment/"], [data-topology-anchor^="Service/"]').count(), 0);
  assert.equal(await app.count(), 0);
  assert.equal(await panel.getByRole('status', { name: 'HTTP response' }).count(), 0);
  await run('kubectl get svc beta-web');
  await output.getByText(/service.*"beta-web" not found/).waitFor();
  await map.getByRole('button', { name: 'Fit to view', exact: true }).click();
  const connectors = await node.evaluate((element) => {
    const world = element.closest('[data-topology-world]');
    const viewport = world.parentElement.getBoundingClientRect();
    const cards = new Map([...element.querySelectorAll('[data-provisioning-status="unprovisioned"]')]
      .map((card) => [card.dataset.topologyAnchor, card.getBoundingClientRect()]));
    const cardBounds = [...cards.values()];
    const boundary = element.getBoundingClientRect();
    const links = [...world.querySelectorAll('[data-topology-edge="render"]')].filter((edge) => cards.has(edge.dataset.edgeTo));
    return links.map((edge) => {
      const { edgeFrom: from, edgeTo: to, sourceSide, targetSide } = edge.dataset;
      const path = edge.querySelector('path');
      const transform = path.getScreenCTM();
      const length = path.getTotalLength();
      const pointAt = (distance) => path.getPointAtLength(distance).matrixTransform(transform);
      const start = pointAt(0);
      const end = pointAt(length);
      const source = cards.get(from);
      const target = cards.get(to);
      let staysClear = length > 0;
      for (let distance = 0; staysClear && distance < length + .5; distance += .5) {
        const { x, y } = pointAt(Math.min(distance, length));
        staysClear = x >= viewport.left && x <= viewport.right && y >= viewport.top && y <= viewport.bottom &&
          cardBounds.every(({ left, right, top, bottom }) => x < left || x > right || y < top || y > bottom);
      }
      const within = (point, low, high) => point > low && point < high;
      const meetsPorts = source
        ? within(start.x, source.left, source.right) && Math.abs((start.y - source.bottom) / transform.a - 1) < .25 &&
          within(end.x, target.left, target.right) && Math.abs((target.top - end.y) / transform.a - 3) < .25
        : within(start.y, target.top, target.bottom) && Math.abs((start.x - boundary.left) / transform.a - 9) < .25 &&
          within(end.y, target.top, target.bottom) && Math.abs((target.left - end.x) / transform.a - 3) < .25;
      return { from, to, sourceSide, targetSide, staysClear, meetsPorts };
    });
  });
  // The Web app form declares dependIds: [app] on svc, including in the unprovisioned plan.
  assert.deepEqual(connectors.sort((a, b) => a.from.localeCompare(b.from)), [
    { from: 'lynqnode:customers/beta-web', to: 'render:customers/beta-web/app', sourceSide: 'west', targetSide: 'west', staysClear: true, meetsPorts: true },
    { from: 'render:customers/beta-web/app', to: 'render:customers/beta-web/svc', sourceSide: 'south', targetSide: 'north', staysClear: true, meetsPorts: true },
  ]);
  await capture('unprovisioned-fit');
  if (captures && mobile) {
    await map.getByRole('button', { name: 'Fit to view', exact: true }).evaluate((element) =>
      window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - 75));
    await page.screenshot({ path: join(captures, `${width}-${colorScheme}-context.png`) });
  }
  await map.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await capture('unprovisioned-zoom');
  await map.getByRole('button', { name: 'Fit to view', exact: true }).click();

  await panel.getByRole('button', { name: 'Edit image', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Cell value' });
  await page.waitForFunction(() => {
    const input = document.activeElement;
    if (input?.id !== 'grid-cell-value') return false;
    const { top, bottom } = input.getBoundingClientRect();
    return top >= 60 && bottom <= innerHeight;
  });
  if (captures && mobile) await page.screenshot({ path: join(captures, `${width}-${colorScheme}-edit-focus.png`) });
  assert.equal(await editor.inputValue(), 'nginx:1.29');
  await editor.fill('nginx:1.28');
  await editor.press('Enter');
  await output.getByText(/UPDATE .*nginx:1.28/i).last().waitFor();
  await ready('beta').waitFor();
  assert.notEqual(await confirms('nginx:1.28'), oldPod);
  assert.equal(await blocked.count(), 0);
  await ready('acme').waitFor();
  await ready('gamma').waitFor();
  assert.deepEqual(await Promise.all(['acme', 'gamma'].map(neighborAnchors)), neighbors);
  assert.equal(await panel.locator('[data-workload-phase="Failed"]').count(), 0);
  assert.equal(await node.evaluate((element) => element === window.betaIdentity.element && !window.betaIdentity.shifted), true);
  await capture('reprovisioned');

  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await ready('acme').waitFor();
  await ready('gamma').waitFor();
  await node.waitFor({ state: 'detached' });
  assert.equal(await map.locator('[data-provisioning-status="unprovisioned"]').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`${width} ${colorScheme}: unsupported plan stayed in place, previous runtime cleaned up, supported tag reprovisioned with HTTP`);
}

try {
  if (captures) await mkdir(captures, { recursive: true });
  await exercise(1440, 'dark', false);
  await exercise(390, 'dark', true);
  await exercise(390, 'light', true);
} finally {
  await browser.close();
}
