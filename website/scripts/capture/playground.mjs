// Screenshots of the Playground, light and dark, for /docs/try. Real, not drawn.
//   node scripts/capture/playground.mjs [site URL]   → public/captures/playground-<theme>.png
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'https://lynq.sh';
const browser = await chromium.launch();
try {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
    const page = await context.newPage();
    await page.goto(new URL('/playground', base).toString(), { waitUntil: 'networkidle' });
    await page.waitForTimeout(3000); // the WebAssembly engine
    await page.screenshot({ path: join('public/captures', `playground-${theme}.png`) });
    await context.close();
  }
} finally {
  await browser.close();
}
