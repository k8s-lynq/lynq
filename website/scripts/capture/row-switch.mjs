// What the Playground shows for acme while its row is switched off and on again, with the time of each
// change. components/landing/row-switch-lifecycle.ts replays it.
//   node scripts/capture/row-switch.mjs [site URL]   → prints each change
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'https://lynq.sh';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1400 } });
  await page.addInitScript(() => localStorage.setItem('lynq-playground-tour-v1', '1'));
  await page.goto(new URL('/playground', base).toString());
  const workload = page.locator('[data-workload="acme-web"]');
  const ready = page.locator('[data-workload="acme-web"][data-workload-phase="Ready"]');
  await ready.waitFor({ timeout: 40000 });
  await page.evaluate(() => {
    const rec = (window.rec = { start: 0, changes: [] });
    let last = '';
    const tick = () => {
      const node = document.querySelector('[data-workload="acme-web"]')?.innerText.replace(/\s+/g, ' ') ?? 'gone';
      const resources = [...document.querySelectorAll('[data-topology-anchor]')]
        .map((card) => card.getAttribute('aria-label') ?? '').filter((label) => /^(Deployment|Service) acme-web/.test(label));
      const state = [node, ...resources].join(' | ');
      if (state !== last) rec.changes.push(`${Math.round(performance.now() - rec.start)} ms  ${(last = state)}`);
      requestAnimationFrame(tick);
    };
    tick();
  });
  for (const active of ['FALSE', 'TRUE']) {
    await page.evaluate(() => Object.assign(window.rec, { start: performance.now(), changes: [] }));
    const terminal = page.getByRole('textbox', { name: /command/i });
    await terminal.fill(`UPDATE customers SET active = ${active} WHERE id = 'acme';`);
    await terminal.press('Enter');
    await (active === 'TRUE' ? ready.waitFor() : workload.waitFor({ state: 'detached' }));
    await page.waitForTimeout(1000);
    console.log([`active = ${active}`, ...(await page.evaluate(() => window.rec.changes))].join('\n'));
  }
} finally {
  await browser.close();
}
