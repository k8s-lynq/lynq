import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const captures = process.env.LYNQ_FIRST_USE_CAPTURES;
const browser = await chromium.launch();
const pageUrl = (query = '') => new URL(`playground${query}`, base).href;

async function guided(width, colorScheme, keyboard) {
  const mobile = width < 600;
  const size = { width, height: mobile ? 844 : 980 };
  const page = await browser.newPage({
    viewport: size, colorScheme, isMobile: mobile, hasTouch: mobile, reducedMotion: keyboard ? 'reduce' : 'no-preference',
    ...(captures && mobile && !keyboard ? { recordVideo: { dir: captures, size } } : {}),
  });
  const tag = `${width}-${colorScheme}-${keyboard ? 'keyboard' : 'touch'}`;
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const sample = page.getByRole('region', { name: 'Beta sample', exact: true });
  const activate = sample.getByRole('button', { name: 'Activate beta', exact: true });
  const app = page.getByRole('button', { name: 'Open app for beta', exact: true });
  const cluster = page.getByRole('region', { name: 'Browser cluster' });
  const beta = cluster.getByRole('group', { name: 'LynqNode customers/beta-web', exact: true });
  const betaRow = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Select beta', exact: true }) });
  const cell = betaRow.getByRole('checkbox', { name: /^active/ });
  const response = sample.getByRole('status', { name: 'HTTP response' });
  const primary = sample.locator('[data-sample-action]');
  const draft = page.getByRole('textbox', { name: 'Cell value' });
  const capture = async (name) => {
    if (captures) await page.screenshot({ path: join(captures, `${tag}-${name}.png`) });
  };
  const inViewport = (locator) => locator.evaluate((element) => {
    const { top, bottom, left, right } = element.getBoundingClientRect();
    return top >= 56 && bottom <= innerHeight && left >= 0 && right <= innerWidth;
  });
  const noTypedCommands = () => page.getByRole('textbox', { name: /command/i }).inputValue();
  const focused = (locator) => locator.evaluate((element) => document.activeElement === element);
  const tabTo = async (locator, reverse = false, limit = 60) => {
    for (let steps = 1; steps <= limit; steps++) {
      await page.keyboard.press(reverse ? 'Shift+Tab' : 'Tab');
      if (await focused(locator)) return steps;
    }
    throw new Error(`Focus never reached ${locator}`);
  };

  assert.equal((await page.goto(pageUrl())).status(), 200);
  await activate.waitFor();
  assert.equal(await inViewport(activate), true);
  assert.equal(await cell.isChecked(), false);
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const geometry = { activation: await activate.boundingBox(), initialScroll: await page.evaluate(() => scrollY) };
  await capture('01-first-viewport');

  await sample.evaluate((element) => {
    window.betaSampleStart = 0;
    window.betaSampleTrace = [];
    window.betaPrimary = element.querySelector('[data-sample-action]');
    window.betaPrimary.addEventListener('click', () => { window.betaSampleStart = performance.now(); }, { once: true, capture: true });
    new MutationObserver(() => {
      const steps = [...element.querySelectorAll('li')].map((step) => step.textContent);
      if (steps.length && JSON.stringify(steps) !== JSON.stringify(window.betaSampleTrace.at(-1)?.steps)) {
        window.betaSampleTrace.push({ elapsed: performance.now() - window.betaSampleStart, steps });
      }
    }).observe(element, { subtree: true, characterData: true, childList: true });
  });

  if (keyboard) {
    geometry.activationTabs = await tabTo(activate);
    await page.keyboard.press('Enter');
  } else if (mobile) await activate.tap();
  else await activate.click();
  await sample.getByRole('button', { name: 'Waiting for the app…', exact: true }).waitFor();
  assert.equal(await primary.getAttribute('aria-disabled'), 'true');
  if (keyboard) assert.equal(await focused(primary), true);
  assert.equal(await cell.isChecked(), true);
  await sample.getByText('Active', { exact: true }).waitFor();
  await capture('02-row-active');
  await beta.waitFor();
  await page.waitForFunction(() => {
    const action = document.querySelector('[aria-label="Open app for beta"]');
    return action && action.getAttribute('aria-disabled') === 'false';
  });
  geometry.readyAction = await app.boundingBox();
  geometry.scrollWhenReady = await page.evaluate(() => scrollY);
  assert.equal(geometry.scrollWhenReady, geometry.initialScroll, 'activation and readiness do not scroll the page');
  assert.equal(await inViewport(app), true, 'the actual Open app action reaches the first viewport');
  assert.equal(await sample.getByRole('link', { name: 'View beta in cluster' }).getAttribute('href'), '#beta-sample-service');
  assert.equal(await app.count(), 1);
  assert.equal(await app.evaluate((element) => element === window.betaPrimary), true);
  if (keyboard) {
    assert.equal(await focused(app), true);
    await page.keyboard.press('Enter');
  }
  else if (mobile) await app.tap();
  else await app.click();
  await response.getByText('HTTP 200', { exact: true }).waitFor();
  geometry.response = await response.boundingBox();
  assert.equal(await page.evaluate(() => scrollY), geometry.initialScroll, 'opening the app leaves the user in place');
  const elapsed = await page.evaluate(() => performance.now() - window.betaSampleStart);
  const trace = await page.evaluate(() => window.betaSampleTrace);
  assert.ok(trace.some(({ steps }) => steps.includes('DatabaseActive') && steps.includes('ServiceWaiting')));
  assert.ok(trace.some(({ steps }) => steps.includes('LynqNodeApplied')));
  const firstApply = trace.findIndex(({ steps }) => steps.includes('LynqNodeApplying'));
  assert.ok(firstApply >= 0 && trace.slice(firstApply).every(({ steps }) => !steps.includes('LynqNodePlanned')));
  assert.ok(trace.some(({ steps }) => steps.includes('ServiceReachable')));
  assert.equal(JSON.parse(await response.locator('pre').innerText()).customer, 'beta');
  assert.equal(await noTypedCommands(), '');
  await capture('03-http');
  if (keyboard) {
    const gamma = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Select gamma', exact: true }) })
      .getByRole('checkbox', { name: /^active/ });
    geometry.tabsToGamma = await tabTo(gamma);
    await cluster.locator('[data-customer="gamma"][data-phase="Ready"]').waitFor();
    assert.equal(await app.count(), 1);
    assert.equal(await response.count(), 1);
    geometry.reverseTabsToSample = await tabTo(app, true);
  }

  await betaRow.getByRole('button', { name: /Edit image, row .*nginx/ }).click();
  await draft.fill('nginx:1.29');
  await draft.press('Enter');
  await beta.locator('[data-workload-phase="Not provisioned"]').waitFor();
  await cluster.getByText('Image unavailable in the browser simulator: nginx:1.29', { exact: true }).filter({ visible: true }).waitFor();
  assert.equal(await app.count(), 0);
  await cluster.getByRole('button', { name: 'Edit image', exact: true }).click();
  assert.equal(await draft.inputValue(), 'nginx:1.29');
  await draft.fill('nginx:1.28');
  await draft.press('Enter');
  if (!keyboard && mobile) await app.tap();
  else await app.click();
  await response.getByText('HTTP 200', { exact: true }).waitFor();
  assert.equal(JSON.parse(await response.locator('pre').innerText()).image, 'nginx:1.28');
  await page.evaluate(() => {
    const sample = document.getElementById('beta-sample');
    window.teardownMismatches = [];
    const observer = new MutationObserver(() => {
      const progress = sample.querySelector('[aria-label="Beta sample progress"]')?.textContent;
      const activeResource = [...document.querySelectorAll('[data-placement^="beta-web-"], [data-workload="beta-web"][data-workload-phase="Ready"]')]
        .some((resource) => !resource.closest('[aria-hidden="true"]'));
      const activate = [...sample.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Activate beta');
      if (activeResource && (progress?.includes('ServiceAbsent') || activate)) window.teardownMismatches.push(progress);
    });
    observer.observe(document.querySelector('main'), { childList: true, subtree: true, attributes: true, characterData: true });
  });
  const deactivate = sample.getByRole('button', { name: 'Deactivate beta', exact: true });
  if (keyboard) {
    await tabTo(deactivate);
    await page.keyboard.press('Enter');
    assert.equal(await focused(primary), true);
  } else await deactivate.tap();
  assert.equal(await cell.isChecked(), false);
  await sample.getByText('Cleaning up', { exact: true }).waitFor();
  await beta.waitFor({ state: 'detached' });
  assert.equal(await response.count(), 0);
  await activate.waitFor();
  assert.deepEqual(await page.evaluate(() => window.teardownMismatches), []);
  await capture('04-clean');

  const hide = sample.getByRole('button', { name: 'Hide beta sample' });
  if (keyboard) {
    await tabTo(hide);
    await page.keyboard.press('Enter');
  } else await hide.tap();
  await sample.waitFor({ state: 'detached' });
  const show = page.getByRole('button', { name: 'Show beta sample', exact: true });
  if (keyboard) {
    await page.waitForFunction(() => document.activeElement?.textContent.trim() === 'Show beta sample');
    await page.keyboard.press('Enter');
  } else await show.tap();
  await activate.waitFor();
  if (keyboard) await page.waitForFunction(() => document.activeElement?.hasAttribute('data-sample-action'));
  assert.equal(await cell.isChecked(), false);
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await activate.waitFor();
  assert.equal(await cell.isChecked(), false);
  assert.deepEqual(errors, []);
  const video = page.video();
  await page.close();
  if (captures) {
    await writeFile(join(captures, `${tag}-trace.json`), JSON.stringify({ elapsed, trace, geometry }, null, 2));
    if (video) await video.saveAs(join(captures, `${tag}-journey.webm`));
  }
  console.log(`${tag}: first confirmed HTTP ${Math.round(elapsed)}ms from activation; no terminal required; recovery, cleanup, dismiss, return and reset passed`);
}

async function expert() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(pageUrl());
  const sample = page.getByRole('region', { name: 'Beta sample', exact: true });
  const activate = sample.getByRole('button', { name: 'Activate beta' });
  await activate.waitFor();
  const before = page.getByRole('log');
  await page.getByRole('button', { name: /lynqform\.yaml|^Form$/i }).first().click();
  await page.getByRole('region', { name: 'Workspace details' }).waitFor();
  assert.equal(await sample.count(), 0);
  const command = page.getByRole('textbox', { name: /command/i });
  await command.fill('SELECT id FROM customers;');
  await command.press('Enter');
  await before.getByText(/SELECT id FROM customers;/).waitFor();
  await command.fill("UPDATE customers SET plan = 'custom' WHERE id = 'beta';");
  await command.press('Enter');
  await page.waitForFunction(() => !!localStorage.getItem('lynq-playground-session-v1'));
  await page.reload();
  await page.getByText('custom', { exact: true }).waitFor();
  assert.equal(await sample.count(), 0);
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.goto(pageUrl('?preset=database'));
  await page.getByRole('region', { name: 'Rendered topology' }).getByText('StatefulSet', { exact: true }).first().waitFor();
  assert.equal(await sample.count(), 0);
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await activate.waitFor();
  await page.getByRole('button', { name: 'Presets & data' }).click();
  const source = fileURLToPath(new URL('../../examples/customer-web/rows.sql', import.meta.url));
  await page.locator('input[accept*=".sqlite"]').setInputFiles(source);
  await before.getByText(/rows\.sql/).last().waitFor();
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await page.getByRole('button', { name: 'Select beta', exact: true }).waitFor();
  assert.equal(await sample.count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Guide', exact: true }).count(), 1);
  await page.close();
  console.log('expert: immediate YAML and SQL, custom relaunch, direct preset, reset and file-loaded seed preserved');
}

try {
  if (captures) await mkdir(captures, { recursive: true });
  await guided(1440, 'light', true);
  await guided(390, 'dark', true);
  await guided(390, 'dark', false);
  await expert();
} finally {
  await browser.close();
}
