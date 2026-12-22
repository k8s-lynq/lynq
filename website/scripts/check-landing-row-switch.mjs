// Run against the local server with node website/scripts/check-landing-row-switch.mjs [chromium|firefox|webkit …].
// The landing page's row switch: plays once, mouse, keyboard, touch, quick switching, the state
// order, announcements, reduced motion, no JavaScript, lines that reach their own stack, and layout.
import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';

const url = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const names = process.argv.length > 2 ? process.argv.slice(2) : ['chromium'];
const UP = 'up LynqNode Ready|up Deployment 1/1 ready|up Service 1 endpoint';
const OFF = [
  UP,
  'up LynqNode Removing|up Deployment 1/1 ready|up Service 1 endpoint',
  'up LynqNode Removing|out Deployment Deleting…|up Service 1 endpoint',
  'up LynqNode Removing|out Service Deleting…',
  'up LynqNode Removing',
  '',
];
const ON = [
  '',
  'up LynqNode Planned',
  'up LynqNode Applying|set Deployment Applying…',
  'up LynqNode Waiting|set Deployment 0/1 ready|set Service Waiting',
  'up LynqNode Applying|up Deployment 1/1 ready|set Service Applying…',
  UP,
];

async function check(name, browser) {
  const open = async (options = {}) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
    const page = await context.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    await page.goto(url, { waitUntil: 'load' });
    if (options.javaScriptEnabled !== false) await page.waitForTimeout(1200); // hydrated
    return page;
  };
  const row = (page) => page.locator('[data-row-switch] [role=switch]');
  const on = async (page) => (await row(page).getAttribute('aria-checked')) === 'true';
  const see = (page) => page.locator('[data-row-switch]').evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
  /** What the visible drawing says about the large stack, bottom up. */
  const read = () => {
    const svg = [...document.querySelectorAll('[data-row-switch] > svg')].find((s) => getComputedStyle(s).display !== 'none');
    return [...svg.querySelectorAll('[data-stack=delta] [data-slab]')].filter((s) => s.dataset.state !== 'gone')
      .map((s) => [s.dataset.state, ...[...s.querySelectorAll(':scope > g text')].map((t) => t.textContent)].join(' ')).join('|');
  };
  /** Records each state the drawing goes through, and the longest time the page stood still. */
  const watch = (page) => page.evaluate((source) => {
    const read = new Function(`return (${source})()`);
    const w = window.watch = { seen: [], stall: 0, last: performance.now() };
    const tick = () => {
      w.stall = Math.max(w.stall, performance.now() - w.last);
      w.last = performance.now();
      const now = read();
      if (w.seen.at(-1) !== now) w.seen.push(now);
      requestAnimationFrame(tick);
    };
    tick();
  }, read.toString());
  // The states follow real time, so a page that stalls for longer than a state lasts skips that state.
  const went = async (page, expected, what) => {
    const { seen, stall } = await page.evaluate(() => window.watch);
    if (stall > 250 && seen.length < expected.length) {
      let at = -1;
      assert(seen.at(-1) === expected.at(-1) && seen.every((s) => (at = expected.indexOf(s, at + 1)) >= 0), what);
      console.log(name, what, `page stalled ${Math.round(stall)} ms, skipped ${expected.length - seen.length} state(s)`);
    } else assert.deepEqual(seen, expected, what);
  };
  const said = (page) => page.locator('[data-row-switch] [role=status]').textContent();

  await Promise.all([
    (async () => {
      const page = await open();
      await page.locator('[data-row-switch] [aria-checked=false]').waitFor(); // the stack is taken away before it is seen
      await watch(page);
      await see(page); await page.waitForTimeout(3600);
      assert.equal(await on(page), true);
      await went(page, ON, 'plays by itself');
      assert.equal(await said(page), '', 'and says nothing');
      await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(300); await see(page); await page.waitForTimeout(1500);
      assert.equal(await on(page), true, 'once');

      await watch(page); await row(page).click(); await page.waitForTimeout(2500);
      await went(page, OFF, 'off with the mouse');
      assert.equal(await said(page), 'delta-web and its resources were removed.');
      await page.mouse.move(2, 2);
      const tab = name === 'webkit' ? 'Alt+Tab' : 'Tab'; // Safari's Tab skips buttons unless the user's settings say otherwise
      await row(page).focus(); await page.keyboard.press(tab); await page.keyboard.press(`Shift+${tab}`);
      assert(await row(page).evaluate((e) => e === document.activeElement), 'tab order');
      assert.equal(await row(page).evaluate((e) => getComputedStyle(e, '::before').outlineStyle), 'solid');
      await watch(page); await page.keyboard.press('Space'); await page.waitForTimeout(2800);
      await went(page, ON, 'on with the keyboard');
      assert.equal(await said(page), 'delta-web is Ready.');

      for (let i = 0; i < 5; i++) await row(page).click();
      await page.waitForTimeout(4800);
      assert.equal(await on(page), false);
      assert.equal(await page.evaluate(read), '', 'quick switching settles on what the row says');
      assert.deepEqual(page.errors, []);
      console.log(name, 'plays once, mouse, keyboard, quick switching ok');
    })(),
    (async () => {
      const page = await open();
      await see(page); await page.waitForTimeout(150); await row(page).click(); // before it plays
      await page.waitForTimeout(3600);
      assert.equal(await on(page), true, 'a visitor who is faster is not undone');
      const still = await open({ reducedMotion: 'reduce' });
      await see(still); await still.waitForTimeout(1200);
      assert.equal(await still.evaluate(read), UP, 'reduced motion: finished from the start');
      await row(still).click(); await still.waitForTimeout(2500);
      assert.equal(await still.evaluate(read), '');
      assert(await still.locator('[data-slab]').first().evaluate((e) => parseFloat(getComputedStyle(e).transitionDuration) < 0.001));
      const plain = await open({ javaScriptEnabled: false });
      assert.equal(await on(plain), true);
      // Text only: evaluate() does not run on such a page in every browser.
      const drawn = await plain.locator('[data-row-switch] > svg').first().locator('[data-stack=delta] [data-state=up]').count();
      assert.equal(drawn, 3, 'without JavaScript: finished');
      console.log(name, 'early press, reduced motion, no JavaScript ok');
    })(),
    (async () => {
      const page = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(name === 'firefox' ? {} : { isMobile: true }) });
      await see(page); await page.waitForTimeout(3600); assert.equal(await on(page), true);
      await row(page).tap(); await page.waitForTimeout(2500); assert.equal(await page.evaluate(read), '');
      console.log(name, 'touch ok');
    })(),
  ]);

  const page = await open({ reducedMotion: 'reduce' });
  for (const lang of ['', 'ko', 'ja', 'zh', 'es', 'de', 'fr', 'pt']) {
    await page.goto(new URL(lang ? `${lang}/` : '', url).href);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [1440, 1280, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))));
      const wrong = await page.evaluate(() => {
        const stage = document.querySelector('[data-row-switch]'), section = stage.closest('section');
        const svg = [...stage.querySelectorAll(':scope > svg')].find((s) => getComputedStyle(s).display !== 'none');
        const out = [];
        const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        // The words' own boxes, not their paragraph's.
        const words = [...section.querySelectorAll('h2, h2 + p')].flatMap((e) => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()]; });
        const drawn = [...svg.querySelectorAll('polygon'), ...stage.querySelectorAll('[data-rows] > div')].filter((e) => !e.closest('[data-state=gone]'));
        if (drawn.some((d) => words.some((w) => meets(w, d.getBoundingClientRect())))) out.push('the drawing covers the text');
        for (const line of svg.querySelectorAll('[data-line]')) {
          const own = line.dataset.line, length = line.getTotalLength();
          const hits = new Set();
          for (let i = 0; i <= 200; i++) {
            const p = line.getPointAtLength((length * i) / 200), screen = p.matrixTransform(line.getScreenCTM());
            if (words.some((w) => screen.x > w.left && screen.x < w.right && screen.y > w.top && screen.y < w.bottom)) hits.add('the text');
            for (const face of svg.querySelectorAll('[data-stack] polygon')) {
              if (face.isPointInFill(screen.matrixTransform(face.getScreenCTM().inverse()))) hits.add(face.closest('[data-stack]').dataset.stack);
            }
          }
          if ([...hits].join() !== own) out.push(`the line of ${own} meets: ${[...hits]}`);
        }
        // A label must not run into the name on the left of its slab.
        for (const slab of svg.querySelectorAll('[data-stack=delta] [data-slab]')) {
          const [kind, label] = slab.querySelectorAll(':scope > g text');
          if (label.getBBox().x < kind.getBBox().x + kind.getBBox().width + 8) out.push(label.textContent);
        }
        if (stage.querySelector('button').getBoundingClientRect().height < 44) out.push('small target');
        if (document.documentElement.scrollWidth > innerWidth) out.push('sideways scroll');
        return out;
      });
      assert.deepEqual(wrong, [], `${lang || 'en'} ${width}`);
    }
  }
  console.log(name, 'layout ok in 8 languages');
}

await Promise.all(names.map(async (name) => {
  const browser = await { chromium, firefox, webkit }[name].launch();
  try {
    await check(name, browser);
  } finally {
    await browser.close();
  }
}));
console.log('Landing row switch passed.');
