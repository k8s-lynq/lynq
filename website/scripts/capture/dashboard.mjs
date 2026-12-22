// Screenshots of the Lynq Dashboard on the capture cluster, light and dark, for the docs.
// capture.sh's `dashboard` part starts the published dashboard image against the cluster and runs
// this; nothing here is drawn or edited (website/CONTENT.md § Visuals).
//
//   node scripts/capture/dashboard.mjs <dashboard URL> <output dir>
//
// Writes <output dir>/<shot>-<theme>.png. The dashboard keeps its theme in localStorage
// (dashboard/ui/src/components/theme-provider.tsx), so each theme gets a fresh context with it set.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [base, out] = process.argv.slice(2);
if (!base || !out) {
  console.error('usage: node scripts/capture/dashboard.mjs <dashboard URL> <output dir>');
  process.exit(2);
}
mkdirSync(out, { recursive: true });

// What each shot shows, and the text that must be on screen before it is taken (the data loaded).
const SHOTS = [
  // The Node Status ring starts drawing after 400 ms and takes 1500 ms (recharts' Pie defaults).
  { name: 'overview', path: '/', ready: 'customers', settle: 3000 },
  { name: 'topology', path: '/topology', ready: 'gamma-web' },
  // Problem Mode: the toggle on the Topology page dims everything healthy.
  { name: 'topology-problems', path: '/topology', ready: 'gamma-web', click: { role: 'button', name: /^Problems/ } },
  { name: 'nodes', path: '/nodes', ready: 'acme-typo' },
];

const browser = await chromium.launch();
try {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
    await context.addInitScript((t) => {
      localStorage.setItem('lynq-ui-theme', t);
      localStorage.setItem('lynq-language', 'en'); // the docs are English; the dashboard follows the browser otherwise
    }, theme);
    const page = await context.newPage();
    for (const shot of SHOTS) {
      await page.goto(new URL(shot.path, base).toString(), { waitUntil: 'networkidle' });
      await page.getByText(shot.ready, { exact: false }).first().waitFor({ timeout: 30_000 });
      if (shot.click) await page.getByRole(shot.click.role, { name: shot.click.name }).click();
      if (shot.then) await page.getByText(shot.then, { exact: false }).first().waitFor({ timeout: 30_000 });
      await page.waitForTimeout(shot.settle ?? 800); // let the canvas or chart finish its animation
      const file = join(out, `${shot.name}-${theme}.png`);
      await page.screenshot({ path: file });
      console.log(`dashboard: ${file}`);
    }
    await context.close();
  }
} finally {
  await browser.close();
}
