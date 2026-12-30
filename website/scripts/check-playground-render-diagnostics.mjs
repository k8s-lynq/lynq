import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const url = new URL('playground', process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/').href;
const fixtures = process.env.LYNQ_DIAGNOSTIC_FIXTURES;
const alternate = process.env.LYNQ_DIAGNOSTIC_ALTERNATE;
const captures = process.env.LYNQ_DIAGNOSTIC_CAPTURES;
const browser = await chromium.launch();
const errors = [];
if (captures) await mkdir(captures, { recursive: true });

async function workspace(width, dark) {
  const mobile = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 980 }, colorScheme: dark ? 'dark' : 'light',
    isMobile: mobile, hasTouch: mobile, reducedMotion: mobile ? 'reduce' : 'no-preference',
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  assert.equal((await page.goto(url)).status(), 200);
  const diagnostic = page.getByRole('region', { name: 'Render diagnostics' });
  const command = page.getByRole('textbox', { name: /command/i });
  const run = async (query) => { await command.fill(query); await command.press('Enter'); };
  const load = async (file) => {
    const menu = page.getByRole('button', { name: 'Presets & data' });
    if (await menu.getAttribute('aria-expanded') === 'false') await menu.click();
    const cases = page.getByRole('region', { name: 'Local case files' });
    await cases.getByLabel('Choose case file').setInputFiles(file);
    await cases.getByRole('button', { name: 'Replace workspace' }).click();
    await cases.getByText(/Case opened/).waitFor();
    return cases;
  };
  const capture = async (name) => { if (captures) await page.screenshot({ path: join(captures, name + '.png') }); };
  const node = (name) => page.getByRole('group', { name: 'LynqNode customers/' + name + '-web', exact: true });
  const outputs = page.getByRole('log');
  return { page, context, diagnostic, run, load, capture, node, outputs };
}

async function verifyRenderError(work, count, name, mixed = false) {
  const { page, diagnostic, node } = work;
  await diagnostic.getByRole('heading', { name: count === 1 ? '1 workload needs attention' : count + ' workloads need attention' }).waitFor();
  await diagnostic.getByText('Missing template value .tier', { exact: true }).waitFor();
  await page.locator('[data-workload-phase="Degraded"]').nth(count - 1).waitFor();
  assert.equal(await page.locator('[data-workload-phase="Degraded"]').count(), count);
  if (mixed) {
    for (const other of ['acme', 'gamma']) await node(other).getByRole('button', { name: /Service.*1 endpoint/ }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Open app for beta' }).count(), 0);
  } else {
    assert.equal(await page.locator('[data-render-status="Rendered"]').count(), (3 - count) * 2);
    assert.equal(await page.getByRole('button', { name: /Open app/ }).count(), 0);
  }
  const affected = node(name);
  await affected.getByRole('button', { name: /Service.*Skipped/ }).click();
  await diagnostic.getByText('Dependency app failed', { exact: true }).waitFor();
  await diagnostic.getByText('Missing template value .tier', { exact: true }).waitFor();
  await page.locator('[data-dependency-blocked="true"]').nth(count - 1).waitFor({ state: 'attached' });
  assert.equal(await page.locator('[data-dependency-blocked="true"]').count(), count);
  assert.equal(await page.locator(`[data-dependency-blocked="true"][data-edge-from="render:customers/${name}-web/app"][data-edge-to="render:customers/${name}-web/svc"]`).count(), 1);
  await diagnostic.scrollIntoViewIfNeeded();
  await work.capture(name + '-skipped');
  await diagnostic.getByRole('button', { name: 'Inspect Deployment/app' }).click();
  await diagnostic.getByText('Deployment/app', { exact: true }).waitFor();
  await diagnostic.getByText('spec.template.metadata.labels.plan', { exact: true }).waitFor();
  await diagnostic.getByText('Renderer output', { exact: true }).click();
  await diagnostic.getByText(/map has no entry for key "tier"/).waitFor();
  await diagnostic.getByText('Renderer output', { exact: true }).click();
  const failureEvent = page.locator('[data-event-reason="TemplateRenderError"]').first();
  await failureEvent.waitFor({ state: 'attached' });
  if (!await failureEvent.isVisible()) await page.getByText(/^More events/).click();
  await failureEvent.waitFor();
  await page.locator('[data-event-reason="DependencySkipped"]').first().waitFor();
  if (count > 1) {
    await failureEvent.getByText('Affected resources').click();
    await failureEvent.getByRole('button', { name: 'customers/beta-web · app' }).press('Enter');
    await diagnostic.getByText('LynqNode/beta-web', { exact: true }).waitFor();
    await page.waitForFunction(() => document.activeElement?.id === 'playground-render-diagnostic');
  }
}

async function fittedScale(page) {
  return page.locator('[data-topology-world]').evaluate((root) => {
    const screen = root.parentElement;
    return Math.min(1, (screen.clientWidth - 24) / root.offsetWidth, (screen.clientHeight - 24) / root.offsetHeight);
  });
}

async function verifyFit(work, capture) {
  const { page } = work;
  // The parent viewport first uses its minimum height, then follows the measured graph.
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-topology-world]');
    if (!root) return false;
    const screen = root.parentElement;
    const finalHeight = Math.min(680, Math.max(340, root.offsetHeight + 24));
    const scale = Math.min(1, (screen.clientWidth - 24) / root.offsetWidth, (screen.clientHeight - 24) / root.offsetHeight);
    return root.offsetHeight > 0 && screen.clientHeight === finalHeight && Math.abs(Number(root.dataset.scale) - scale) < .005;
  });
  const expected = await fittedScale(page);
  const world = page.locator('[data-topology-world]');
  assert.ok(Math.abs(Number(await world.getAttribute('data-scale')) - expected) < .005);
  await world.scrollIntoViewIfNeeded();
  await work.capture(capture);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const zoomed = Number(await world.getAttribute('data-scale'));
  assert.ok(zoomed > expected);
  await page.setViewportSize({ width: 398, height: 844 });
  await page.waitForFunction((value) => {
    const root = document.querySelector('[data-topology-world]');
    return root?.offsetWidth === Math.max(310, root.parentElement.clientWidth - 24) && Number(root.dataset.scale) === value;
  }, zoomed);
  await page.getByRole('button', { name: 'Fit to view' }).click();
  assert.ok(Math.abs(Number(await world.getAttribute('data-scale')) - await fittedScale(page)) < .005);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => innerWidth === 390);
  return expected;
}

try {
  const guide = await workspace(1440, false);
  await guide.run("UPDATE customers SET active=TRUE WHERE id='beta';");
  await guide.node('beta').waitFor();
  await guide.page.getByRole('button', { name: 'Guide', exact: true }).click();
  await guide.page.getByRole('button', { name: /Break it on purpose/ }).click();
  await guide.page.getByRole('button', { name: 'Make the change for me' }).click();
  await guide.run('kubectl apply -f lynqform.yaml');
  await verifyRenderError(guide, 3, 'acme');
  await guide.run('kubectl describe lynqnode acme-web');
  await guide.outputs.getByText(/map has no entry for key .*tier/).last().waitFor();
  await guide.outputs.getByText(/Resource 'svc' skipped because dependency 'app' failed/).last().waitFor();
  await guide.context.close();

  if (fixtures) {
    const work = await workspace(390, true);
    const cases = await work.load(join(fixtures, 'template-render-error.lynqcase.json'));
    await cases.getByText(/Case opened.*3 workloads need attention/).waitFor();
    await cases.getByRole('button', { name: 'View issue' }).press('Enter');
    await work.page.waitForFunction(() => document.activeElement?.id === 'playground-render-diagnostic');
    await work.capture('restored-mobile');
    await verifyRenderError(work, 3, 'gamma');
    await work.diagnostic.getByRole('button', { name: 'Edit LynqForm' }).press('Enter');
    await work.page.getByRole('region', { name: 'Workspace details' }).waitFor();
    const editor = work.page.locator('.cm-content');
    await editor.getByText(/\.plan/).first().waitFor();
    await work.diagnostic.getByText('Missing template value .tier', { exact: true }).waitFor();
    await work.run('kubectl apply -f lynqform.yaml');
    await work.diagnostic.waitFor({ state: 'hidden' });

    await work.load(join(fixtures, 'beta-only-render-error.lynqcase.json'));
    await verifyRenderError(work, 1, 'beta', true);
    await work.load(join(fixtures, 'hub-recovery.lynqcase.json'));
    await work.diagnostic.getByText('Missing source table customers_missing', { exact: true }).waitFor();
    assert.equal(await work.page.getByRole('group', { name: /^LynqNode / }).count(), 0);
    await work.capture('hub-error-mobile');
    await work.diagnostic.getByRole('button', { name: 'Edit LynqHub' }).tap();
    await work.page.getByRole('region', { name: 'Workspace details' }).waitFor();
    await work.page.locator('.cm-content').getByText(/table: customers/).waitFor();
    await work.diagnostic.getByText('Missing source table customers_missing', { exact: true }).waitFor();
    await work.run('kubectl apply -f lynqhub.yaml');
    await work.diagnostic.waitFor({ state: 'hidden' });
    await work.page.getByRole('button', { name: 'Data', exact: true }).click();
    await work.page.getByRole('button', { name: 'Select beta' }).click();
    const open = work.page.getByRole('button', { name: 'Open app for beta' }).first();
    await work.page.waitForFunction(() => [...document.querySelectorAll('button[aria-label="Open app for beta"]')].some((item) => !item.disabled));
    await open.tap();
    await work.page.getByText(/HTTP 200/).first().waitFor();
    await work.capture('hub-recovered-http-mobile');

    const fixture = JSON.parse(await readFile(join(fixtures, 'hub-recovery.lynqcase.json'), 'utf8'));
    const badColumn = structuredClone(fixture);
    badColumn.applied['lynqhub.yaml'] = badColumn.draft['lynqhub.yaml'].replace('plan: plan', 'plan: missing_plan');
    await work.load({ name: 'missing-column.lynqcase.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(badColumn)) });
    await work.diagnostic.getByText('Missing source column missing_plan', { exact: true }).waitFor();
    const malformedTemplate = structuredClone(fixture);
    malformedTemplate.applied['lynqhub.yaml'] = malformedTemplate.draft['lynqhub.yaml'];
    malformedTemplate.applied['lynqform.yaml'] = malformedTemplate.draft['lynqform.yaml'].replace('{{ .plan }}', '{{ if }}');
    await work.load({ name: 'template-syntax.lynqcase.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(malformedTemplate)) });
    await work.diagnostic.getByText('Template syntax error', { exact: true }).waitFor();
    if (alternate) {
      await work.load(alternate);
      await work.page.getByRole('group', { name: /^LynqNode .*preview/ }).first().waitFor();
      await work.diagnostic.waitFor({ state: 'hidden' });
      console.log('390px Preview case auto Fit:', await verifyFit(work, 'preview-restored-fit-mobile'));
      await work.load(join(fixtures, 'unsupported-image.lynq-case.json'));
      await work.node('beta').getByRole('button', { name: /Deployment beta-web, Not provisioned/ }).waitFor();
      console.log('390px unsupported image case auto Fit:', await verifyFit(work, 'unsupported-restored-fit-mobile'));
    }
    console.log('Case draft remained unapplied; missing table/column and malformed template retain distinct diagnoses.');
    await work.context.close();

    const lightMobile = await workspace(390, false);
    await lightMobile.load(join(fixtures, 'template-render-error.lynqcase.json'));
    await lightMobile.diagnostic.getByText('Missing template value .tier', { exact: true }).waitFor();
    const topology = lightMobile.page.getByRole('region', { name: 'Rendered topology' });
    await topology.scrollIntoViewIfNeeded();
    await lightMobile.capture('restored-mobile-light-topology');
    await lightMobile.context.close();
  }
  assert.deepEqual(errors, []);
  console.log('Verified actual Guide failure, exact render dependency, raw terminal diagnosis, and optional case recoveries.');
} finally {
  await browser.close();
}
