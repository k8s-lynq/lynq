// What the Playground shows before SQLite and Lynq's engine are here, when each one downloads, and
// what happens to an action that comes first. Against a built site: LYNQ_PREVIEW_URL.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const ENGINE = '**/engine/lynq.wasm.gz';
const SQLITE = '**/sqlite/sql-wasm.wasm';
const browser = await chromium.launch();

async function open(path = 'playground', { width = 1440, setup, ...options } = {}) {
  const mobile = width < 600;
  const context = await browser.newContext({ viewport: { width, height: mobile ? 844 : 900 }, isMobile: mobile, hasTouch: mobile, locale: 'en-US', ...options });
  const page = await context.newPage();
  const errors = [];
  const engine = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (request.url().includes('/engine/')) engine.push(request.url()); });
  await setup?.(page);
  assert.equal((await page.goto(new URL(path, base).href, { waitUntil: 'commit' })).status(), 200);
  const ui = {
    activate: page.getByRole('button', { name: 'Activate beta', exact: true }),
    beta: page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Select beta', exact: true }) }).getByRole('checkbox'),
    node: (name) => page.getByRole('group', { name: `LynqNode customers/${name}`, exact: true }),
    status: page.locator('[data-load-status]'),
    retry: page.getByRole('button', { name: 'Retry', exact: true }),
    async sql(line) {
      const prompt = page.getByRole('textbox', { name: /command/i });
      await prompt.fill(line);
      await prompt.press('Enter');
    },
  };
  return { page, context, errors, engine, ...ui };
}

/** Holds a file's download until `release()`. */
function hold(pattern) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return { release, setup: (page) => page.route(pattern, async (route) => { await gate; await route.continue(); }) };
}

const INSERT = "INSERT INTO customers (id, plan, image) VALUES ('zeta', 'pro', 'nginx:1.28');";

const cases = {
  async 'the static page has the table, the sample and the LynqNodes'() {
    const { context, activate, beta, node } = await open('playground', { javaScriptEnabled: false });
    await activate.waitFor();
    assert.equal(await beta.isChecked(), false);
    await node('acme-web').waitFor();
    await context.close();
  },

  async 'the workspace keeps its place in every language'() {
    for (const locale of ['', 'ko/', 'ja/', 'zh/', 'es/', 'de/', 'fr/', 'pt/']) {
      await Promise.all([390, 1440].map(async (width) => {
        const { page, context, errors, engine } = await open(`${locale}playground`, { width, setup: (page) => page.addInitScript(() => {
          window.shift = 0;
          new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.shift += entry.value; }).observe({ type: 'layout-shift', buffered: true });
        }) });
        await page.locator('[data-workload="gamma-web"][data-workload-phase="Ready"]').waitFor();
        const shift = await page.evaluate(() => window.shift);
        assert.ok(shift < 0.01, `/${locale}playground at ${width}px shifts ${shift}`);
        assert.deepEqual(engine, [], 'the engine waits for the visitor');
        assert.deepEqual(errors, []);
        await context.close();
      }));
    }
  },

  async 'the first activation needs no engine, and starts its download'() {
    const gate = hold(ENGINE);
    const { page, context, engine, activate, node, beta } = await open('playground', { setup: gate.setup });
    await activate.click();
    await node('beta-web').waitFor();
    assert.equal(await beta.isChecked(), true);
    await page.waitForFunction(() => document.querySelector('[data-workload="beta-web"]')?.dataset.workloadPhase === 'Ready');
    assert.ok(engine.length > 0);
    gate.release();
    await context.close();
  },

  async 'an action before React is there runs once it is'() {
    const gate = hold('**/_next/static/**/*.js');
    const { page, context, errors, activate, node } = await open('playground', { width: 390, setup: gate.setup });
    await activate.click();
    await page.locator('[data-sample-action][aria-busy="true"]').waitFor();
    const prompt = page.getByRole('textbox', { name: /command/i });
    await prompt.click();
    await page.keyboard.type(INSERT);
    await page.keyboard.press('Enter');
    gate.release();
    await node('beta-web').waitFor();
    await node('zeta-web').waitFor();
    assert.equal(await prompt.inputValue(), '');
    assert.deepEqual(errors, []);
    await context.close();
  },

  async 'an action before SQLite waits for it, then runs'() {
    const gate = hold(SQLITE);
    const { page, context, errors, activate, beta, node, status } = await open('playground', { width: 390, setup: gate.setup });
    await page.waitForFunction(() => !!window.initSqlJs);
    await activate.click();
    await status.getByText('Opening SQLite…').waitFor();
    // A second one, on another row: both run, in order.
    await page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Select acme', exact: true }) }).getByRole('checkbox').click();
    gate.release();
    await node('beta-web').waitFor();
    await node('acme-web').waitFor({ state: 'detached' });
    assert.equal(await beta.isChecked(), true);
    await status.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    await context.close();
  },

  async 'an action before the engine shows that it loads, then runs'() {
    const gate = hold(ENGINE);
    const { context, errors, sql, node, status } = await open('playground', { setup: gate.setup });
    await sql(INSERT);
    await status.getByText("loading Lynq's engine").waitFor();
    assert.equal(await node('zeta-web').count(), 0);
    gate.release();
    await node('zeta-web').waitFor();
    await status.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    await context.close();
  },

  async 'a failed engine download can be retried'() {
    const { page, context, sql, node, status, retry } = await open('playground', { setup: (page) => page.route(ENGINE, (route) => route.abort()) });
    await sql(INSERT);
    await status.and(page.getByRole('alert')).getByText(/Could not load Lynq's engine/).waitFor();
    await retry.click();
    await retry.waitFor();
    await page.unroute(ENGINE);
    await retry.focus();
    await page.keyboard.press('Enter');
    await node('zeta-web').waitFor();
    await status.waitFor({ state: 'detached' });
    await context.close();
  },

  async 'a failed SQLite download can be retried'() {
    const { page, context, activate, node, retry } = await open('playground', { setup: (page) => page.route(SQLITE, (route) => route.abort()) });
    await retry.waitFor();
    await page.unroute(SQLITE);
    await retry.click();
    await retry.waitFor({ state: 'detached' });
    await activate.click();
    await node('beta-web').waitFor();
    await context.close();
  },

  async 'a preset link opens the preset without the example first, or the engine'() {
    const { page, context, errors, engine } = await open('playground?preset=database', { width: 390, setup: (page) => page.addInitScript(() => {
      window.sampleSeen = false;
      const look = () => { if (document.querySelector('#beta-sample')?.checkVisibility()) window.sampleSeen = true; requestAnimationFrame(look); };
      requestAnimationFrame(look);
    }) });
    await page.getByRole('region', { name: 'Rendered topology' }).getByText('StatefulSet', { exact: true }).first().waitFor();
    assert.equal(await page.evaluate(() => window.sampleSeen), false);
    assert.equal(new URL(page.url()).search, '?preset=database');
    assert.deepEqual([engine, errors], [[], []]);
    await context.close();
  },

  async 'a saved session comes back without the example first'() {
    const { page, context, errors, sql, node } = await open();
    await sql(INSERT);
    await node('zeta-web').waitFor();
    await page.waitForFunction(() => !!localStorage.getItem('lynq-playground-session-v1'));
    const gate = hold(SQLITE);
    await gate.setup(page);
    await page.reload();
    await page.getByText('Opening SQLite…').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Select acme', exact: true }).count(), 0, 'the example is not offered as the session');
    gate.release();
    await page.getByRole('button', { name: 'Select zeta', exact: true }).waitFor();
    await node('zeta-web').waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  },
};

try {
  const queue = Object.entries(cases);
  await Promise.all([0, 1, 2].map(async () => {
    for (let next; (next = queue.shift());) {
      const [name, run] = next;
      await run().catch((error) => { throw new Error(`${name}: ${error.message}`, { cause: error }); });
      console.log(`ok: ${name}`);
    }
  }));
} finally {
  await browser.close();
}
