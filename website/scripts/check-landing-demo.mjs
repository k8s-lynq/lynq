// Run against the local dev server with node website/scripts/check-landing-demo.mjs.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const url = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const browser = await chromium.launch();
const captures = process.env.LYNQ_PREVIEW_CAPTURES;
if (captures) await mkdir(captures, { recursive: true });
const capture = (page, name) => {
  if (!captures) return;
  const { width } = page.viewportSize();
  return page.screenshot({
    path: join(captures, `${name}.png`),
    fullPage: true,
    clip: { x: 0, y: 0, width, height: width < 600 ? 1420 : 1320 },
  });
};

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const art = page.locator('section[aria-label="Infrastructure as Data"]');
  const source = art.locator('[data-source="mysql"]');
  const deployment = art.locator('[data-resource="deployment"]');
  const service = art.locator('[data-resource="service"]');
  const output = page.getByRole('log').first();
  const waitUntil = (locator, name, value) =>
    locator.evaluate((element, { name, value }) => {
      if (element.getAttribute(name) === value) return;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          observer.disconnect();
          reject(new Error(`Expected ${name}=${value}, got ${element.getAttribute(name)}`));
        }, 5000);
        const observer = new MutationObserver(() => {
          if (element.getAttribute(name) !== value) return;
          observer.disconnect();
          clearTimeout(timer);
          resolve();
        });
        observer.observe(element, { attributeFilter: [name] });
      });
    }, { name, value });

  assert.equal((await page.goto(url)).status(), 200);
  async function checkDatasources(view) {
    const tiles = view.locator('[data-source][data-supported]');
    assert.deepEqual(await tiles.locator('img').evaluateAll((images) => images.map((img) => img.alt)),
      ['PostgreSQL', 'MySQL', 'SQLite']);
    assert.equal(await view.locator('[data-source]:not([data-supported])').count(), 3);
    for (const tile of await tiles.all()) {
      const bounds = await tile.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= view.viewportSize().width);
    }
  }
  await checkDatasources(page);
  // No datasource tile may cover the hero copy or leave the hero, at any width.
  await art.evaluate((hero) => Promise.all(hero.getAnimations({ subtree: true }).map((a) => a.finished)));
  for (const width of [360, 390, 640, 768, 1024, 1279, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    const hits = await art.evaluate((hero) => {
      const boxes = (selector) => [...hero.querySelectorAll(selector)].map((e) => [e.dataset.source ?? e.textContent, e.getBoundingClientRect()]);
      const box = hero.getBoundingClientRect();
      const copy = boxes('.hero-word, p, a');
      return boxes('[data-source]').flatMap(([tile, t]) => [
        ...copy.filter(([, c]) => t.left < c.right && c.left < t.right && t.top < c.bottom && c.top < t.bottom).map(([text]) => `${tile} covers "${text}"`),
        ...(t.left < box.left || t.right > box.right || t.bottom > box.bottom ? [`${tile} leaves the hero`] : []),
      ]);
    });
    assert.deepEqual(hits, [], `at ${width}px`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const name of ['SQLite', 'PostgreSQL', 'MySQL']) {
    const button = page.getByRole('button', { name: `Play ${name} example` });
    if (name === 'PostgreSQL') {
      await button.focus();
      await button.press('Enter');
    } else await button.click();
    await page.getByText(`${name} customers ⇄ kubectl`, { exact: true }).waitFor();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
  }
  await waitUntil(deployment, 'data-count', '2');
  await waitUntil(source, 'data-row-signal', 'true');
  await waitUntil(deployment, 'data-count', '3');
  for (const [id, name, prompt] of [
    ['postgresql', 'PostgreSQL', 'lynq_demo=>'],
    ['sqlite', 'SQLite', 'sqlite>'],
    ['mysql', 'MySQL', 'mysql>'],
  ]) {
    await page.getByText(`${name} customers ⇄ kubectl`, { exact: true }).waitFor({ timeout: 45000 });
    await waitUntil(art.locator(`[data-source="${id}"]`), 'data-row-signal', 'true');
    await output.getByText(prompt, { exact: true }).first().waitFor();
    await waitUntil(deployment, 'data-count', '3');
  }
  await page.getByRole('button', { name: 'Try it yourself' }).click();
  const input = page.getByRole('textbox', { name: /command/i }).first();
  await input.waitFor();
  const run = async (command) => {
    await input.fill(command);
    await input.press('Enter');
  };
  const settled = async () => {
    await waitUntil(source, 'data-row-signal', 'false');
    await waitUntil(deployment, 'data-change', null);
    await waitUntil(service, 'data-change', null);
  };

  await run('reset');
  await waitUntil(deployment, 'data-count', '2');
  const scroll = await page.evaluate(() => scrollY);
  await run("INSERT INTO customers (id) VALUES ('hero-test');");
  await waitUntil(source, 'data-row-signal', 'true');
  await waitUntil(service, 'data-change', 'create');
  await waitUntil(deployment, 'data-count', '3');
  // Every box stands for a kind the demo's LynqForm renders; one that never fills looks broken.
  assert.equal(await art.locator('[data-resource]:is(:not([data-count]), [data-count="0"])').count(), 0);
  assert.equal(await input.evaluate((element) => element === document.activeElement), true);
  assert.equal(await page.evaluate(() => scrollY), scroll);
  await settled();
  await capture(page, '01-created');

  await run("UPDATE customers SET image = 'nginx:1.28' WHERE id = 'hero-test';");
  await waitUntil(source, 'data-row-signal', 'true');
  await waitUntil(deployment, 'data-change', 'update');
  assert.equal(await service.getAttribute('data-change'), null);
  assert.equal(await deployment.getAttribute('data-count'), '3');
  await run('kubectl get deployment hero-test-web -o yaml');
  await output.getByText(/image: nginx:1.28/).waitFor();
  await capture(page, '02-updated');
  await settled();

  await run("DELETE FROM customers WHERE id = 'hero-test';");
  await waitUntil(deployment, 'data-change', 'delete');
  await waitUntil(deployment, 'data-count', '2');
  await run('kubectl get deployment hero-test-web -o yaml');
  await output.getByText(/hero-test-web.*not found/i).waitFor();
  await capture(page, '03-deleted');
  await settled();

  await run("INSERT INTO customers (id, active) VALUES ('hero-inactive', FALSE);");
  await waitUntil(source, 'data-row-signal', 'true');
  await settled();
  assert.equal(await deployment.getAttribute('data-count'), '2');

  // A changed activation value can leave the rendered resources identical.
  await run("UPDATE customers SET active = 'true' WHERE id = 'acme';");
  await waitUntil(source, 'data-row-signal', 'true');
  await settled();
  await page.waitForTimeout(850);
  assert.equal(await deployment.getAttribute('data-change'), null);
  assert.equal(await deployment.getAttribute('data-count'), '2');

  await run("UPDATE customers SET active = TRUE WHERE id = 'hero-inactive';");
  await waitUntil(deployment, 'data-change', 'create');
  await settled();
  await run("UPDATE customers SET active = FALSE WHERE id = 'hero-inactive';");
  await waitUntil(deployment, 'data-change', 'delete');
  await settled();

  await page.evaluate(() => {
    const hero = document.querySelector('section[aria-label="Infrastructure as Data"]');
    window.unexpectedDemoSignals = [];
    new MutationObserver((changes) => {
      window.unexpectedDemoSignals.push(...changes.map((change) => change.attributeName));
    }).observe(hero, { subtree: true, attributeFilter: ['data-row-signal', 'data-change', 'data-count'] });
  });
  await run("SELECT * FROM customers WHERE id = 'acme';");
  await run("UPDATE customers SET image = 'nginx:1.27' WHERE id = 'acme';");
  await run("UPDATE customers SET image = 'nginx:1.28' WHERE id = 'missing';");
  await run("INSERT INTO customers (id) VALUES ('acme');");
  await output.getByText(/Duplicate entry/).waitFor();
  await run("UPDATE customers SET id = 'acme' WHERE id = 'gamma';");
  await output.getByText(/Duplicate entry/).last().waitFor();
  await page.waitForTimeout(1700);
  assert.deepEqual(await page.evaluate(() => window.unexpectedDemoSignals), []);

  // Opposite writes before a sync must leave the cluster unchanged.
  await run("INSERT INTO customers (id) VALUES ('rapid');");
  await run("DELETE FROM customers WHERE id = 'rapid';");
  await waitUntil(source, 'data-row-signal', 'true');
  await settled();
  await page.waitForTimeout(1000);
  assert.equal(await deployment.getAttribute('data-count'), '2');
  assert.deepEqual(
    (await page.evaluate(() => window.unexpectedDemoSignals)).filter((attribute) => attribute !== 'data-row-signal'),
    [],
  );
  await run("INSERT INTO customers (id) VALUES ('reset-before-sync');");
  await run('reset');
  await waitUntil(deployment, 'data-count', '2');
  await page.waitForTimeout(1600);
  assert.equal(await deployment.getAttribute('data-count'), '2');
  assert.equal(await deployment.getAttribute('data-change'), null);

  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
    colorScheme: 'light',
  });
  assert.equal((await mobile.goto(url)).status(), 200);
  await checkDatasources(mobile);
  await mobile.getByRole('button', { name: 'Play SQLite example' }).tap();
  await mobile.getByText('SQLite customers ⇄ kubectl', { exact: true }).waitFor();
  await mobile.getByRole('button', { name: 'Play MySQL example' }).tap();
  const mobileDeployment = mobile.locator('[data-resource="deployment"]');
  const mobileSource = mobile.locator('[data-source="mysql"]');
  const mobileInput = mobile.getByRole('textbox', { name: /terminal input/i }).first();
  const pause = mobile.getByRole('button', { name: 'Pause cluster animation' });
  const mobileRun = async (command) => {
    await mobileInput.fill(command);
    await mobileInput.press('Enter');
  };
  await waitUntil(mobileDeployment, 'data-count', '2');
  assert.equal(await pause.isVisible(), false);
  // Hold the WASM request so reset also races an already-running sync, not just its debounce timer.
  let releaseEngine;
  const engineGate = new Promise((resolve) => { releaseEngine = resolve; });
  await mobile.route('**/engine/lynq.wasm.gz', async (route) => {
    await engineGate;
    await route.continue();
  }, { times: 1 });
  const engineRequested = mobile.waitForRequest('**/engine/lynq.wasm.gz');
  await mobileRun("INSERT INTO customers (id) VALUES ('reset-during-sync');");
  await engineRequested;
  await mobileRun('reset');
  releaseEngine();
  await mobile.waitForFunction(() => typeof window.lynqRender === 'function');
  await mobileRun('kubectl get lynqnodes');
  assert.equal(await mobileDeployment.getAttribute('data-count'), '2');
  const mobileCluster = mobile.getByLabel('Cluster', { exact: true });
  assert.equal(await mobileCluster.getByText('reset-during-sync-web', { exact: true }).count(), 0);
  await mobileRun("INSERT INTO customers (id) VALUES ('mobile');");
  await waitUntil(mobileDeployment, 'data-count', '3');
  assert.equal(await mobileSource.getAttribute('data-row-signal'), 'false');
  assert.equal(await mobileDeployment.getAttribute('data-change'), null);
  await capture(mobile, '04-mobile-reduced');

  // Enter live mode explicitly after the preference change and pause by tapping the Lynq mark.
  await mobile.emulateMedia({ reducedMotion: 'no-preference' });
  await mobile.getByRole('button', { name: 'Try it yourself' }).click();
  await pause.tap();
  await mobileRun("DELETE FROM customers WHERE id = 'mobile';");
  await waitUntil(mobileDeployment, 'data-count', '2');
  assert.equal(await mobileDeployment.getAttribute('data-change'), null);
  await mobile.getByRole('button', { name: 'Resume cluster animation' }).tap();
  await mobileRun("INSERT INTO customers (id) VALUES ('unpaused');");
  await waitUntil(mobileDeployment, 'data-change', 'create');
  assert.equal(await mobileDeployment.getAttribute('data-count'), '3');

  console.log('Landing demo linkage passed for autoplay, interactive create/update/delete, inactive rows, SELECT, no-op, SQL failure, rapid writes, reset, reduced motion and touch pause.');
} finally {
  await browser.close();
}
