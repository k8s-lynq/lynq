import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const url = new URL('playground', process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/').href;
const paths = (env, fallback, name) => process.env[env] ? join(process.env[env], name) :
  fileURLToPath(new URL(`../../examples/${fallback}/${name}`, import.meta.url));
const captures = process.env.LYNQ_CASE_CAPTURES;
const fixture = process.env.LYNQ_CASE_FIXTURE;
const alternate = process.env.LYNQ_ALTERNATE_CASE_FIXTURE;
const browser = await chromium.launch();
const sensitiveTraffic = [];
const errors = [];

async function open(width = 1440, search = '') {
  const mobile = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 980 }, colorScheme: mobile ? 'dark' : 'light',
    isMobile: mobile, hasTouch: mobile, reducedMotion: mobile ? 'reduce' : 'no-preference', acceptDownloads: true,
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    // The production navigation checks same-origin links with bodyless HEAD requests.
    const method = request.method();
    const sameOriginHead = method === 'HEAD' && new URL(request.url()).origin === new URL(url).origin;
    if (!(method === 'GET' || sameOriginHead) || request.postData() !== null ||
        /lynqcase|case_metadata|9007199254740993|local_only_sentinel/i.test(request.url())) {
      sensitiveTraffic.push({ method: request.method(), url: request.url() });
    }
  });
  assert.equal((await page.goto(new URL(search, url).href)).status(), 200);
  await page.getByRole('table', { name: 'customers records' }).waitFor();
  const command = page.getByRole('textbox', { name: /command|명령/i });
  const output = page.getByRole('log');
  const rowCommands = async (query) => { await command.fill(query); await command.press('Enter'); };
  const capture = async (name) => { if (captures) await page.screenshot({ path: join(captures, `${name}.png`) }); };
  const menu = page.getByRole('button', { name: 'Presets & data' });
  const cases = page.getByRole('region', { name: 'Local case files', exact: true });
  const input = cases.getByLabel('Choose case file', { exact: true });
  const openMenu = async () => { if (await menu.getAttribute('aria-expanded') === 'false') await menu.click(); };
  const choose = async (payload, name = 'repro.lynqcase.json') => {
    await openMenu();
    await input.setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
  };
  const confirm = () => cases.getByRole('button', { name: 'Replace workspace', exact: true });
  const storage = () => page.evaluate(() => localStorage.getItem('lynq-playground-session-v1'));
  const save = async () => {
    await openMenu();
    const ready = page.waitForEvent('download');
    await cases.getByRole('button', { name: 'Save case…', exact: true }).click();
    const download = await ready;
    assert.equal(download.suggestedFilename(), 'playground.lynqcase.json');
    return JSON.parse(await readFile(await download.path(), 'utf8'));
  };
  return { page, context, command, output, rowCommands, capture, menu, cases, openMenu, choose, confirm, storage, save };
}

function dbOf(snapshot) {
  return Buffer.from(snapshot.database.data, 'base64');
}
function withBytes(snapshot, database) {
  return { ...snapshot, database: { encoding: 'base64', data: Buffer.from(database).toString('base64') } };
}

async function author() {
  const work = await open();
  const { page, output, rowCommands: run } = work;
  const beta = page.getByRole('group', { name: 'LynqNode customers/beta-web', exact: true });
  const seededHub = await readFile(paths('LYNQ_CASE_FIXTURE', 'customer-web', 'lynqhub.yaml'), 'utf8');
  const seededForm = await readFile(paths('LYNQ_CASE_FIXTURE', 'customer-web', 'lynqform.yaml'), 'utf8');
  const savedDraft = fixture ? await readFile(join(fixture, 'lynqform.unsaved.yaml'), 'utf8') : `${seededForm}\n# Saved variant for inspection\n`;
  await run('CREATE TABLE local_only_sentinel (value TEXT);');
  await output.getByText(/^Query OK/).last().waitFor();
  if (fixture) {
    await work.openMenu();
    await page.locator('input[accept*=".sqlite"]').setInputFiles(join(fixture, 'customers.sqlite'));
    await output.getByText(/customers\.sqlite is loaded into SQLite/).waitFor();
  } else {
    await run("UPDATE customers SET active=TRUE, image='nginx:1.29' WHERE id='beta';");
    await run('CREATE TABLE case_metadata (tenant TEXT, ordinal INTEGER, precise INTEGER, payload BLOB, comment TEXT, PRIMARY KEY (tenant, ordinal)) WITHOUT ROWID;');
    await run("INSERT INTO case_metadata VALUES ('beta', 1, 9007199254740993, X'00FF', NULL), ('beta', 2, 0, X'', '');");
    await run('CREATE INDEX case_metadata_comment ON case_metadata(comment);');
    await run('CREATE VIEW case_meta_view AS SELECT tenant, ordinal, comment FROM case_metadata;');
  }
  await run("SELECT name FROM sqlite_master WHERE name IN ('local_only_sentinel', 'case_metadata', 'case_meta_view');");
  await output.getByText(/^\| local_only_sentinel/).waitFor();
  await output.getByText(/^\| case_meta_view/).waitFor();
  await beta.getByRole('button', { name: /Deployment beta-web, Not provisioned/ }).waitFor();
  await work.capture('before-ordinary-sqlite-merges');
  await run('DROP TABLE local_only_sentinel;');
  await run("CREATE TRIGGER case_metadata_audit AFTER UPDATE ON case_metadata BEGIN UPDATE case_metadata SET comment='trigger preserved' WHERE tenant=NEW.tenant AND ordinal=NEW.ordinal; END;");
  const form = page.getByRole('button', { name: 'lynqform.yaml', exact: true });
  await form.click();
  const editor = page.locator('.cm-content');
  await editor.fill(savedDraft);
  await page.getByRole('button', { name: /^Save/ }).filter({ hasText: '⌘S' }).click();
  await editor.fill(`${savedDraft}\n# floating-editor-buffer-not-in-case`);
  const snapshot = await work.save();
  assert.equal(snapshot.format, 'lynq-playground-case');
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.applied['lynqhub.yaml'], seededHub);
  assert.equal(snapshot.applied['lynqform.yaml'], seededForm);
  assert.equal(snapshot.draft['lynqform.yaml'].trimEnd(), savedDraft.trimEnd());
  assert.ok(!JSON.stringify(snapshot).includes('floating-editor-buffer-not-in-case'));
  assert.ok(snapshot.producer.sqlite);
  assert.match(snapshot.producer.engineSha256, /^[a-f0-9]{64}$/);
  await run("SELECT rootpage FROM sqlite_master WHERE name='case_metadata';");
  const root = await output.getByText(/^\|\s*\d+\s*\|$/).last().innerText();
  const metadataPage = Number(root.match(/\d+/)[0]);
  if (captures) await writeFile(join(captures, 'customer-reproduction.lynqcase.json'), JSON.stringify(snapshot, null, 2));
  await work.context.close();
  return { snapshot, metadataPage };
}

async function verifyCustomer(snapshot) {
  const work = await open(390);
  const { page, cases, output, rowCommands: run } = work;
  assert.equal(await work.storage(), null, 'a fresh isolated browser has no prior case');
  await work.choose(snapshot);
  await work.confirm().waitFor();
  assert.equal(await work.confirm().evaluate((element) => document.activeElement === element), true);
  await work.capture('mobile-confirm-case');
  await work.confirm().press('Enter');
  await cases.getByText(/^Case opened/).waitFor();
  const scope = page.getByRole('region', { name: 'Browser cluster' });
  const beta = scope.getByRole('group', { name: 'LynqNode customers/beta-web', exact: true });
  await beta.locator('[data-provisioning-status="unprovisioned"]').first().waitFor();
  assert.equal(await scope.getByRole('button', { name: 'Open app for beta' }).count(), 0);
  await work.capture('mobile-case-restored');
  await run("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name;");
  for (const name of ['case_meta_view', 'case_metadata', 'case_metadata_comment', 'case_metadata_audit', 'customers']) {
    await output.getByText(new RegExp(`^\\|.+\\| ${name} +\\|`)).last().waitFor();
  }
  await run('SELECT ordinal, precise, typeof(payload), hex(payload), length(payload), typeof(comment), quote(comment) FROM case_metadata ORDER BY ordinal;');
  await output.getByText(/9007199254740993.*blob.*00FF.*2.*null.*NULL/).waitFor();
  await output.getByText(/\| 2\s*\| 0\s*\| blob\s*\|\s*\| 0\s*\| text\s*\| ''/).waitFor();
  await run('SELECT comment FROM case_meta_view ORDER BY ordinal;');
  await output.getByText(/SELECT comment FROM case_meta_view/).waitFor();
  await run("SELECT instr(sql, 'WITHOUT ROWID') AS composite FROM sqlite_master WHERE name='case_metadata';");
  await output.getByText(/\| composite \|/).waitFor();
  const roundtrip = await work.save();
  assert.deepEqual(roundtrip.applied, snapshot.applied);
  assert.deepEqual(roundtrip.draft, snapshot.draft);
  assert.deepEqual(dbOf(roundtrip), dbOf(snapshot), 're-export before writes preserves the SQLite image byte for byte');

  await run("UPDATE case_metadata SET precise=precise WHERE tenant='beta' AND ordinal=1;");
  await run("SELECT comment FROM case_meta_view WHERE ordinal=1;");
  await output.getByText(/^\| trigger preserved/).waitFor();
  await beta.getByRole('button', { name: 'beta-web', exact: true }).tap();
  await scope.getByRole('button', { name: 'Edit image', exact: true }).tap();
  const image = page.getByRole('textbox', { name: 'Cell value' });
  assert.equal(await image.inputValue(), 'nginx:1.29');
  await image.fill('nginx:1.28');
  await image.press('Enter');
  await scope.getByRole('button', { name: 'Open app for beta', exact: true }).tap();
  const response = scope.getByRole('status', { name: 'HTTP response' });
  await response.getByText('HTTP 200', { exact: true }).waitFor();
  assert.equal(JSON.parse(await response.locator('pre').innerText()).image, 'nginx:1.28');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await work.capture('mobile-recovered-http');
  await work.context.close();
}

async function invalidsAndReplacement(snapshot, metadataPage) {
  const work = await open();
  const { page, cases, output, rowCommands: run } = work;
  await run("CREATE TABLE local_only_sentinel AS SELECT 'leave me' AS value;");
  await page.waitForFunction(() => !!localStorage.getItem('lynq-playground-session-v1'));
  await page.getByText(/^Tables/).filter({ hasText: 'Tables' }).first().click();
  await page.getByRole('button', { name: 'local_only_sentinel', exact: true }).first().click();
  const previous = await work.storage();
  const damaged = fixture ? await readFile(join(fixture, 'corrupt-table-page.sqlite')) : dbOf(snapshot);
  if (!fixture) {
    const count = damaged.readUInt16BE(16);
    const pageSize = count === 1 ? 65_536 : count;
    damaged[(metadataPage - 1) * pageSize] = 0;
  }
  const invalid = [
    [{ ...snapshot, version: 100 }, /version is unsupported/],
    [{ ...snapshot, draft: {} }, /both draft YAML files/],
    [{ ...snapshot, database: { encoding: 'base64', data: '%' } }, /valid base64 SQLite/],
  ];
  for (const [payload, expected] of invalid) {
    await work.choose(payload);
    await cases.getByRole('alert').getByText(expected).waitFor();
    assert.equal(await work.storage(), previous);
  }
  for (let retry = 0; retry < 2; retry++) {
    await work.choose(withBytes(snapshot, damaged), 'retry.lynqcase.json');
    await work.confirm().click();
    await cases.getByRole('alert').getByText(/Could not open the case database/).waitFor();
    assert.equal(await work.storage(), previous);
  }
  await page.getByRole('table', { name: 'local_only_sentinel records', exact: true }).waitFor();
  await work.capture('desktop-corrupt-page-rejected');
  await work.choose(snapshot);
  await work.confirm().press('Escape');
  assert.equal(await work.confirm().count(), 0);
  assert.equal(await work.storage(), previous);
  await run('SELECT value FROM local_only_sentinel;');
  await output.getByText(/^\| leave me/).waitFor();
  await work.choose({ ...snapshot, commands: ['CREATE TABLE hidden_script_should_not_run (value TEXT);'] });
  await work.confirm().click();
  await cases.getByText(/^Case opened/).waitFor();
  await run('SELECT * FROM hidden_script_should_not_run;');
  await output.getByText(/no such table: hidden_script_should_not_run/).waitFor();
  await page.getByRole('group', { name: 'LynqNode customers/beta-web', exact: true }).locator('[data-provisioning-status]').first().waitFor();
  await run('SELECT value FROM local_only_sentinel;');
  await output.getByText(/no such table: local_only_sentinel/).waitFor();

  if (alternate) {
    await run('CREATE TABLE another_sentinel (value TEXT);');
    await run("UPDATE customers SET image='nginx:1.28' WHERE id='beta';");
    const [database, hub, form] = await Promise.all([
      readFile(join(alternate, 'branches.sqlite')), readFile(join(alternate, 'lynqhub.yaml'), 'utf8'),
      readFile(join(alternate, 'lynqform.yaml'), 'utf8'),
    ]);
    const applied = { 'lynqhub.yaml': hub, 'lynqform.yaml': form };
    await work.choose({ ...withBytes(snapshot, database), applied, draft: applied }, 'branch-repro.lynqcase.json');
    await work.confirm().click();
    const map = page.getByRole('region', { name: 'Rendered topology' });
    await map.getByRole('group', { name: /LynqNode .*pr-101-login/ }).waitFor();
    assert.equal(await map.getByRole('group', { name: /LynqNode/ }).count(), 3);
    assert.equal(await page.locator('[data-placement]').count(), 0);
    assert.equal(new URL(page.url()).search, '');
    await page.getByRole('table', { name: 'branches records' }).waitFor();
    await run("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;");
    await output.getByText(/^\| branches /).waitFor();
    await run('SELECT * FROM customers;');
    await output.getByText(/no such table: customers/).waitFor();
    await run('SELECT * FROM another_sentinel;');
    await output.getByText(/no such table: another_sentinel/).waitFor();
    await work.capture('desktop-alternate-case');
    const branchExport = await work.save();
    assert.deepEqual(branchExport.applied, applied);
    assert.deepEqual(dbOf(branchExport), database);
    await page.reload();
    await page.getByRole('table', { name: 'branches records' }).waitFor();
    await map.getByRole('group', { name: /LynqNode .*pr-101-login/ }).waitFor();
  }

  await work.choose({ ...snapshot, applied: { ...snapshot.applied, 'lynqhub.yaml': 'metadata: [broken' } }, 'failing-hub.lynqcase.json');
  await work.confirm().click();
  await cases.getByText(/^Case opened/).waitFor();
  await page.getByRole('region', { name: 'Browser cluster' }).getByRole('alert').waitFor();
  assert.equal(await page.getByRole('table', { name: 'case_metadata records' }).count(), 0);
  await work.choose(snapshot);
  await work.confirm().waitFor();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await work.confirm().waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Activate beta', exact: true }).waitFor();
  assert.equal(await work.storage(), null);
  await work.context.close();
}

async function verifyLocaleSwitch() {
  const { page, context, output, rowCommands: run } = await open(1440, '?preset=jobs');
  await page.getByRole('region', { name: 'Rendered topology' }).getByText('CronJob', { exact: true }).first().waitFor();
  await run('CREATE TABLE locale_marker (value TEXT);');
  await output.getByText(/^Query OK/).last().waitFor();

  await page.getByRole('button', { name: 'lynqform.yaml', exact: true }).click();
  const editor = page.getByLabel('lynqform.yaml', { exact: true }).locator('.cm-content');
  const draftMarker = '# Locale switch regression draft';
  const jobsForm = await readFile(new URL('../../examples/customer-web/forms/jobs.yaml', import.meta.url), 'utf8');
  await editor.fill(`${draftMarker}\n${jobsForm}`);
  await page.getByRole('button', { name: /^Save/ }).filter({ hasText: '⌘S' }).click();
  await page.waitForFunction((marker) => {
    const session = JSON.parse(localStorage.getItem('lynq-playground-session-v1') ?? 'null');
    return session?.draft['lynqform.yaml'].includes(marker);
  }, draftMarker);

  await run("INSERT INTO locale_marker VALUES ('latest edit');");
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ko');
  await page.waitForURL((location) => location.pathname.endsWith('/ko/playground') && location.searchParams.get('preset') === 'jobs');
  const korean = page.locator('#nd-page[lang="ko"]');
  await korean.getByRole('button', { name: '프리셋 및 데이터', exact: true }).click();
  await korean.getByRole('button', { name: '예약 작업', exact: true, pressed: true }).waitFor();
  await run('SELECT value FROM locale_marker;');
  await output.getByText(/^\| latest edit\s*\|$/).last().waitFor();
  await korean.locator('button[title="lynqform.yaml"]').click();
  await editor.getByText(draftMarker, { exact: true }).waitFor();

  await page.goto(new URL('?preset=gitops', url).href);
  await page.getByRole('table', { name: 'customers records' }).waitFor();
  await page.getByRole('region', { name: 'Rendered topology' }).getByText('Application', { exact: true }).first().waitFor();
  await run('SELECT * FROM locale_marker;');
  await output.getByText(/no such table: locale_marker/).waitFor();
  await context.close();
}

try {
  if (captures) await mkdir(captures, { recursive: true });
  const { snapshot, metadataPage } = await author();
  await verifyCustomer(snapshot);
  await invalidsAndReplacement(snapshot, metadataPage);
  await verifyLocaleSwitch();
  assert.deepEqual(sensitiveTraffic, []);
  assert.deepEqual(errors, []);
  console.log('Case roundtrip, exact bytes and types, corrupt-page rejection, cancel/retry, recovery, reset, locale switch, direct preset links, desktop/mobile and no data requests passed.');
} finally {
  await browser.close();
}
