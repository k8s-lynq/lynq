// Run against the local preview: node website/scripts/check-playground-workloads.mjs.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const preview = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const captures = process.env.LYNQ_WORKLOAD_CAPTURES;
const browser = await chromium.launch();
const url = (path) => new URL(path, preview).href;

async function exercise(label, width, colorScheme, mobile = false) {
  const page = await browser.newPage({
    viewport: { width, height: mobile ? 844 : 960 }, colorScheme,
    isMobile: mobile, hasTouch: mobile, reducedMotion: mobile ? 'reduce' : 'no-preference',
  });
  const errors = [];
  const accidentalNetwork = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (new URL(request.url()).hostname.endsWith('.svc.cluster.local')) accidentalNetwork.push(request.url());
  });
  await page.addInitScript(() => localStorage.setItem('lynq-playground-tour-v1', '1'));
  assert.equal((await page.goto(url('playground'))).status(), 200);
  const db = page.getByRole('region', { name: 'Database rows' });
  const panel = page.getByRole('region', { name: 'Browser cluster' });
  const overview = panel.getByRole('region', { name: 'Cluster overview' });
  const customerMap = overview.getByRole('region', { name: 'Namespace customers' });
  const group = (name, phase) => customerMap.locator(`[data-workload="${name}-web"]${phase ? `[data-workload-phase="${phase}"]` : ''}`);
  const workspaces = () => customerMap.locator('[data-workload]').evaluateAll((buttons) => buttons.map((button) => button.dataset.workload));
  const draft = db.getByRole('row', { name: 'Unsaved row' });
  const draftCell = (name) => draft.getByRole('textbox', { name: `Draft ${name}`, exact: true });
  const term = page.getByRole('textbox', { name: /command/i });
  const output = page.getByRole('log');
  const tabStrip = page.getByRole('group', { name: 'Open database tabs' });
  const input = db.getByRole('textbox', { name: 'Cell value' });
  const table = (name) => db.getByRole('table', { name: `${name} records` });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const row = (name) => table('customers').getByRole('row').filter({ has: button(`Select ${name}`) });
  const cell = (column, scope = db) => scope.getByRole('button', { name: new RegExp(`^Edit ${column}, row `) }).first();
  const bool = (name) => row(name).getByRole('checkbox', { name: /^active, row / });
  const phase = (customer, value) => panel.locator(`[data-customer="${customer}"][data-phase="${value}"]`).waitFor({ timeout: 20000 });
  const run = async (command) => { await term.fill(command); await term.press('Enter'); };
  const capture = async (name) => {
    if (captures) await page.screenshot({ path: join(captures, `${label}-${name}.png`), fullPage: true });
  };
  const edit = async (field, value, scope) => {
    await cell(field, scope).click();
    assert.equal(await input.evaluate((element) => document.activeElement === element), true);
    await input.fill(value);
    await input.press('Enter');
  };
  const inCatalog = async (name) => {
    await db.locator('summary').filter({ hasText: 'Tables' }).click();
    await db.locator('details').getByRole('button').filter({ has: page.getByText(name, { exact: true }) }).click();
    await table(name).waitFor();
  };
  const watch = (name) => panel.evaluate((region, name) => {
    window.phasesObserver?.disconnect();
    window.phases = [];
    window.phasesObserver = new MutationObserver(() => {
      const status = region.querySelector(`[data-customer="${name}"]`);
      if (status) window.phases.push({
        phase: status.dataset.phase,
        disabled: region.querySelector(`[aria-label="Open app for ${name}"]`)?.disabled ?? true,
      });
    });
    window.phasesObserver.observe(region, { attributes: true, subtree: true, childList: true });
  }, name);
  const response = async (name, plan, image) => {
    await panel.getByRole('button', { name: `Open app for ${name}` }).click();
    const result = panel.getByRole('status', { name: 'HTTP response' });
    await result.getByText('HTTP 200').waitFor();
    assert.match(await result.innerText(), new RegExp(`GET http://${name}-web.customers.svc.cluster.local/`));
    const body = JSON.parse(await result.locator('pre').textContent());
    assert.equal(body.customer, name);
    assert.equal(body.plan, plan);
    assert.equal(body.image, image);
    assert.match(body.pod, new RegExp(`^${name}-web-`));
    return body.pod;
  };

  await phase('acme', 'Ready');
  await group('gamma', 'Ready').waitFor();
  await button('Select beta').click();
  await phase('beta', 'Inactive');
  assert.deepEqual(await workspaces(), ['acme-web', 'gamma-web']);
  await capture('00-overview');
  const compute = overview.getByRole('region', { name: 'Compute' });
  const placement = (name) => compute.locator(`[data-compute-node="node-1"] [data-placement^="${name}-web-"]`);
  await placement('acme').waitFor();
  await placement('gamma').waitFor();
  await compute.getByText(/System Pods/).click();
  await compute.locator('[data-placement^="coredns"]').waitFor();
  await compute.getByText(/System Pods/).click();
  assert.equal(await panel.getByRole('region', { name: 'Storage' }).count(), 0);
  await panel.getByRole('region', { name: 'Desired state & control' }).getByText('LynqHub/customers', { exact: true }).waitFor();
  const events = panel.getByRole('region', { name: 'Events', exact: true });
  await overview.getByText(/Other namespaces/).click();
  await overview.getByRole('region', { name: 'Namespace kube-system' }).locator('[data-workload=coredns]').click();
  await panel.getByText('Resource details · kube-system').click();
  await panel.getByText(/Pod\/coredns/).first().waitFor();
  await overview.getByText(/Other namespaces/).click();
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.equal(await noOverflow(), true);
  const positions = await Promise.all([db.boundingBox(), panel.boundingBox(), page.locator('#playground-terminal').boundingBox()]);
  assert.ok(positions[2].y >= Math.max(positions[0].y + positions[0].height, positions[1].y + positions[1].height));
  assert.ok(mobile ? positions[1].y > positions[0].y : positions[1].x > positions[0].x);

  await button('Select acme').click();
  await phase('acme', 'Ready');
  const original = await response('acme', 'pro', 'nginx:1.27');
  await button('Select beta').click();
  await phase('beta', 'Inactive');
  await cell('plan', row('beta')).click();
  await input.fill('discarded');
  await input.press('Escape');
  await row('beta').getByRole('cell', { name: /basic/ }).waitFor();
  await cell('plan', row('beta')).click();
  await input.fill('enterprise');
  await capture('01-inline-edit');
  await input.press('Enter');
  await row('beta').getByRole('cell', { name: /enterprise/ }).waitFor();
  await run("SELECT plan FROM customers WHERE id = 'beta';");
  await output.getByText(/\| enterprise +\|/).waitFor();
  await run("UPDATE customers SET image = 'nginx:1.28' WHERE id = 'beta';");
  await row('beta').getByRole('cell', { name: /nginx:1.28/ }).waitFor();

  await watch('beta');
  await bool('beta').check();
  await page.waitForFunction(() => window.phases.some(({ phase, disabled }) => phase === 'Pending' && disabled));
  await group('beta', 'Pending').waitFor();
  assert.deepEqual(await workspaces(), ['acme-web', 'beta-web', 'gamma-web']);
  await capture('02-pending');
  await phase('beta', 'Ready');
  await placement('beta').waitFor();
  await placement('acme').waitFor();
  await placement('gamma').waitFor();
  await events.getByText('HTTP probe passed', { exact: true }).first().waitFor();
  await events.getByText(/More events/).click();
  await events.getByText(/Pod\/beta-web-.*Container/).first().waitFor();
  await events.getByText(/More events/).click();
  const betaService = overview.getByRole('button', { name: /^Service beta-web,/ });
  const betaPlacement = placement('beta').first();
  const serviceAnchor = await betaService.getAttribute('data-topology-anchor');
  const podAnchor = await betaPlacement.getAttribute('data-topology-anchor');
  const route = overview.locator(`[data-topology-edge=route][data-edge-from="${serviceAnchor}"][data-edge-to="${podAnchor}"]`);
  await route.waitFor({ state: 'attached' });
  await overview.locator(`[data-topology-edge=owner][data-edge-to="${podAnchor}"]`).waitFor({ state: 'attached' });

  await events.getByRole('button', { name: /HTTP probe passed.*Service\/beta-web/ }).first().click();
  assert.equal(await betaService.getAttribute('aria-pressed'), 'true');
  assert.equal(await betaPlacement.getAttribute('aria-pressed'), 'true');
  assert.equal(await placement('gamma').first().getAttribute('aria-pressed'), 'false');
  await button('Clear highlight').click();
  assert.equal(await betaService.getAttribute('aria-pressed'), 'false');
  await betaService.press('Enter');
  assert.equal(await betaPlacement.getAttribute('aria-pressed'), 'true');
  if (mobile) await betaPlacement.tap();
  else {
    // Service follows Deployment in the native keyboard sequence.
    await overview.getByRole('button', { name: /^Deployment beta-web,/ }).focus();
    await page.keyboard.press('Tab');
    assert.equal(await betaService.evaluate((item) => item === document.activeElement), true);
    assert.equal(await betaPlacement.getAttribute('aria-pressed'), 'true');
  }
  if (mobile) assert.equal(await route.locator('.topology-signal').first().evaluate((item) => getComputedStyle(item).animationName), 'none');
  await response('beta', 'enterprise', 'nginx:1.28');
  await route.locator('[data-http-signal]').waitFor({ state: 'attached' });
  await capture('03-http');
  await button('Select acme').click();
  assert.deepEqual(await workspaces(), ['acme-web', 'beta-web', 'gamma-web']);
  await run('CREATE TABLE unrelated (memo TEXT);');
  await inCatalog('unrelated');
  assert.deepEqual(await workspaces(), ['acme-web', 'beta-web', 'gamma-web']);
  await button('Close customers tab').click();
  await button('Close unrelated tab').click();
  await db.getByText('No open tables', { exact: true }).waitFor();
  assert.deepEqual(await workspaces(), ['acme-web', 'beta-web', 'gamma-web']);
  await group('beta', 'Ready').click();
  await response('beta', 'enterprise', 'nginx:1.28');
  await panel.getByText('Resource details · customers').click();
  await panel.getByText(/→ beta-web-/).waitFor();
  await inCatalog('customers');
  await button('Select beta').click();
  const gammaBefore = await group('gamma').boundingBox();
  await watch('beta');
  await bool('beta').uncheck();
  await phase('beta', 'Inactive');
  await group('beta').waitFor({ state: 'detached' });
  await placement('beta').waitFor({ state: 'detached' });
  const gammaAfter = await group('gamma').boundingBox();
  assert.ok(Math.abs(gammaBefore.x - gammaAfter.x) < 1, 'the unrelated workload keeps its layout anchor');
  await placement('acme').waitFor();
  await placement('gamma').waitFor();
  await events.getByText('LynqNode cleanup complete', { exact: true }).waitFor({ state: 'attached' });
  assert.deepEqual(await workspaces(), ['acme-web', 'gamma-web']);
  assert.equal(await panel.getByRole('button', { name: /Open app/ }).count(), 0);
  assert.equal(await panel.getByRole('status', { name: 'HTTP response' }).count(), 0);
  await run('kubectl get svc beta-web');
  await output.getByText(/service.*"beta-web" not found/).waitFor();
  await capture('04-deactivated');
  await button('Select acme').click();
  assert.equal(await response('acme', 'pro', 'nginx:1.27'), original);

  // The draft is visible and editable without any database write or new runtime workload.
  const insertCommands = output.getByText(/INSERT INTO main\."customers"/);
  const beforeInsert = await insertCommands.count();
  await button('Add row').click();
  await draft.waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Draft id');
  for (const field of ['id', 'active', 'plan', 'image']) assert.equal(await draftCell(field).inputValue(), '');
  assert.equal(await insertCommands.count(), beforeInsert);
  assert.deepEqual(await workspaces(), ['acme-web', 'gamma-web']);
  await capture('05-unsaved-draft');
  await draftCell('id').fill('discard-me');
  await draftCell('id').press('Escape');
  await draft.waitFor({ state: 'detached' });
  assert.equal(await insertCommands.count(), beforeInsert);
  await button('Add row').click();
  await draftCell('id').fill('acme');
  await button('Save row').press('Enter');
  await db.getByRole('alert').getByText(/UNIQUE constraint/).waitFor();
  assert.equal(await draftCell('id').inputValue(), 'acme');
  await draftCell('id').fill('delta');
  await draftCell('plan').fill('pro');
  const beforeSave = await insertCommands.count();
  await button('Save row').press('Enter');
  await draft.waitFor({ state: 'detached' });
  assert.equal(await insertCommands.count(), beforeSave + 1);
  await row('delta').getByRole('cell', { name: /nginx:1.27/ }).waitFor();
  await group('delta', 'Ready').waitFor();
  await group('delta').click();
  await response('delta', 'pro', 'nginx:1.27');
  await run("DELETE FROM customers WHERE id = 'delta';");
  await group('delta').waitFor({ state: 'detached' });

  await run("CREATE TABLE notes (label TEXT PRIMARY KEY, memo TEXT, computed TEXT AS (upper(label))); INSERT INTO notes VALUES ('a', '')");
  await run("CREATE TABLE stock (sku TEXT, serial INTEGER, amount BLOB, PRIMARY KEY(sku, serial)) WITHOUT ROWID; INSERT INTO stock VALUES ('X', 9223372036854775807, X'00AA'), ('X', 9223372036854775806, X'AB')");
  await inCatalog('notes');
  await inCatalog('stock');
  assert.equal(await tabStrip.getByRole('button', { name: /Close .* tab/ }).count(), 3);
  await capture('05-multiple-tabs');
  await table('stock').getByText('9223372036854775807', { exact: true }).waitFor();
  const maxStock = table('stock').getByRole('row').filter({ hasText: '9223372036854775807' });
  await edit('amount', 'CAFE00', maxStock);
  await run('SELECT serial, hex(amount) AS payload FROM stock WHERE serial = 9223372036854775807;');
  await output.getByText(/\| 9223372036854775807 +\| CAFE00 +\|/).waitFor();
  await cell('serial', maxStock).click();
  await input.fill('9223372036854775806');
  await input.press('Enter');
  await db.getByRole('alert').getByText(/UNIQUE constraint/).waitFor();
  await input.press('Escape');
  await table('stock').getByText('9223372036854775807', { exact: true }).waitFor();

  await button('Close stock tab').click();
  await table('notes').waitFor();
  await table('notes').getByText("''", { exact: true }).waitFor();
  await edit('memo', "a customer's note");
  await run('SELECT memo FROM notes;');
  await output.getByText(/\| a customer's note +\|/).waitFor();
  await cell('memo').click();
  await db.getByLabel('Value type').selectOption('null');
  await button('Save cell').click();
  await table('notes').getByText('NULL', { exact: true }).waitFor();
  assert.equal(await cell('computed').count(), 0);

  await button('Close notes tab').click();
  await button('Close customers tab').click();
  await db.getByText('No open tables', { exact: true }).waitFor();
  await run("UPDATE notes SET memo = 'from terminal';");
  assert.equal(await tabStrip.getByRole('button').count(), 0);
  await inCatalog('notes');
  await table('notes').getByText('from terminal', { exact: true }).waitFor();
  await inCatalog('stock');
  await run('DROP TABLE stock;');
  await table('notes').waitFor();
  assert.equal(await tabStrip.getByRole('button', { name: 'stock', exact: true }).count(), 0);
  await run('CREATE TABLE stock (name TEXT, tone TEXT DEFAULT \'warm\'); INSERT INTO stock(name) VALUES (\'new storage\');');
  await inCatalog('stock');
  await edit('name', 'rowid edit');
  await table('stock').getByText('rowid edit', { exact: true }).waitFor();

  await button('Add row').click();
  await draftCell('name').fill('new row');
  await button('Save row').click();
  await table('stock').getByRole('row').filter({ hasText: 'new row' }).getByText('warm').waitFor();
  await button('Add row').click();
  await draftCell('name').fill('abandoned');
  await tabStrip.getByRole('button', { name: 'notes', exact: true }).click();
  await tabStrip.getByRole('button', { name: 'stock', exact: true }).click();
  assert.equal(await draft.count(), 0);
  assert.equal(await table('stock').getByText('abandoned', { exact: true }).count(), 0);
  await table('stock').getByRole('button', { name: 'Select row 2', exact: true }).click();
  await button('Delete row').click();
  await button('Confirm delete').click();
  assert.equal(await table('stock').getByText('new row', { exact: true }).count(), 0);

  // A confirmation captured before a terminal write must never delete the fallback selection.
  await run("INSERT INTO stock(name) VALUES ('must survive')");
  await button('Select row 1').click();
  await button('Delete row').click();
  await run("DELETE FROM stock WHERE name = 'rowid edit'");
  await button('Confirm delete').click();
  await db.getByRole('alert').getByText(/database changed/i).waitFor();
  await table('stock').getByText('must survive', { exact: true }).waitFor();
  await db.getByRole('button', { name: 'Cancel', exact: true }).click();

  await run('CREATE VIEW counted_stock AS SELECT count(*) AS total FROM stock;');
  await inCatalog('counted_stock');
  await db.getByText('This view is derived. Edit its source table.', { exact: true }).waitFor();
  assert.equal(await cell('total').count(), 0);

  await tabStrip.getByRole('button', { name: 'stock', exact: true }).click();
  await button('Add row').click();
  await draftCell('name').fill('before reset');
  await run('reset');
  await button('Reset').dblclick();
  assert.equal(await draft.count(), 0);
  await table('customers').waitFor();
  await phase('acme', 'Ready');
  assert.equal(await tabStrip.getByRole('button', { name: 'notes', exact: true }).count(), 0);
  await group('gamma', 'Ready').waitFor();
  assert.deepEqual(await workspaces(), ['acme-web', 'gamma-web']);
  assert.equal(await events.getByText(/Deployment\/beta-web/).count(), 0);
  await page.getByRole('link', { name: 'Terminal ↓' }).click();
  assert.equal(await term.evaluate((element) => document.activeElement === element), true);
  assert.equal(await noOverflow(), true);

  await button('Presets & data').press('Enter');
  const renderedMap = panel.getByRole('region', { name: 'Rendered topology' });
  // Accessibility roles exclude the inert copies fading out after a preset or row change.
  const renderedNodes = renderedMap.getByRole('group', { name: /^LynqNode customers\// });
  const renderedBeta = renderedMap.getByRole('group', { name: /^LynqNode customers\/beta-/ });
  await button('Add row').click();
  await draftCell('id').fill('before preset');
  const presets = [
    ['Database per customer', 'database', 'StatefulSet'],
    ['Scheduled jobs', 'jobs', 'CronJob'],
    ['Argo CD Application', 'gitops', 'Application'],
  ];
  for (const [name, id, kind] of presets) {
    await button(name).press('Enter');
    await page.waitForURL((route) => route.searchParams.get('preset') === id);
    await overview.waitFor({ state: 'detached' });
    await renderedMap.getByText(kind, { exact: true }).first().waitFor();
    const storage = panel.getByRole('region', { name: 'Storage' });
    if (id === 'database') {
      await storage.getByText('Requests 50Gi', { exact: true }).waitFor();
      await storage.getByText('Requests 10Gi', { exact: true }).waitFor();
      assert.equal(await storage.getByText(/bound/i).count(), 0);
      await storage.getByRole('button', { name: /StatefulSet\/acme-db/ }).click();
      await renderedMap.locator('[data-rendered-workload="acme-db"]').getByRole('button', { name: 'acme-db', exact: true }).waitFor();
      assert.equal(await renderedMap.locator('[data-compute-node]').count(), 0);
    } else assert.equal(await storage.count(), 0);
    const renderEvent = events.getByText('Lynq WASM', { exact: true }).first();
    await renderEvent.waitFor({ state: 'attached' });
    if (!await renderEvent.isVisible()) await events.getByText(/^More events/).click();
    await renderEvent.waitFor();
    assert.equal(await draft.count(), 0);
    assert.equal(await renderedNodes.count(), 2);
    await bool('beta').check();
    await renderedBeta.waitFor();
    assert.equal(await renderedNodes.count(), 3);
    await capture(`06-preset-${id}`);
    await bool('beta').uncheck();
    await renderedBeta.waitFor({ state: 'detached' });
  }
  await button('Database per customer').press('Enter');
  await button('Scheduled jobs').press('Enter');
  await button('Web app').press('Enter');
  await page.waitForURL((route) => !route.searchParams.has('preset'));
  await group('acme', 'Ready').waitFor();
  await group('gamma', 'Ready').waitFor();
  await group('acme').click();
  await response('acme', 'pro', 'nginx:1.27');
  assert.equal(await renderedMap.count(), 0);

  await button('Preview branches').click();
  await table('branches').waitFor();
  const branch = table('branches').getByRole('row').filter({ has: button('Select pr-101-login') });
  await edit('size', 'enterprise', branch);
  await table('branches').getByText('enterprise', { exact: true }).waitFor();
  await group('pr-101-login', 'Ready').waitFor();
  await group('pr-101-login').click();
  await response('pr-101-login', 'enterprise', 'nginx:1.27');

  // Preview provisions supported resources in the cluster overview and keeps Ingress as a plan.
  const previewNode = (name) => customerMap.getByRole('group', { name: `LynqNode customers/${name}-preview`, exact: true });
  const previewIngress = (name) => previewNode(name).getByRole('button', { name: `Ingress ${name}-preview, Rendered only, Ingress has no runtime in this browser cluster.`, exact: true });
  await button('Preview environment').click();
  await page.waitForURL((route) => route.searchParams.get('preset') === 'preview');
  await previewNode('pr-101-login').getByRole('button', { name: 'Service pr-101-login-preview, 1 endpoint', exact: true }).waitFor();
  await previewIngress('pr-101-login').click();
  await panel.getByText('Rendered YAML', { exact: true }).click();
  await panel.locator('details[open] pre').filter({ hasText: 'kind: Ingress' }).waitFor();
  assert.equal(await panel.getByText('Observed YAML', { exact: true }).count(), 0);
  await capture('07-alternate-dataset');
  await button('SaaS tenants').click();
  await table('tenants').waitFor();
  await previewNode('pr-101-login').waitFor({ state: 'detached' });
  await previewNode('contoso').getByRole('button', { name: 'Service contoso-preview, 1 endpoint', exact: true }).waitFor();
  await previewIngress('contoso').waitFor();
  assert.equal(await renderedMap.count(), 0);
  await button('Web app').click();
  await group('contoso', 'Ready').waitFor();

  if (!mobile) {
    await page.goto(url('ko/playground'));
    await page.getByRole('heading', { name: '브라우저에서 Lynq 실행하기' }).waitFor();
    await page.getByRole('textbox', { name: /명령/ }).waitFor();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(accidentalNetwork, []);
  console.log(`${label}: inline edits, exact values, constraint/cancel, multi-tabs, SQL, HTTP lifecycle and reset passed`);
  await page.close();
}

try {
  if (captures) await mkdir(captures, { recursive: true });
  await exercise('desktop-light', 1440, 'light');
  await exercise('mobile-dark-reduced', 390, 'dark', true);
} finally {
  await browser.close();
}
