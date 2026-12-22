// Run against the local server with node website/scripts/check-landing-cards.mjs [chromium|firefox|webkit …].
// The landing page's feature cards: hover, replay, leaving midway, one at a time, keyboard, touch,
// reduced motion, that every play ends on the picture the server drew, layout and overflow.
import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';

const url = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const names = process.argv.length > 2 ? process.argv.slice(2) : ['chromium'];
const IDS = ['upgrade', 'release', 'status', 'outage', 'leave'];

async function check(name, browser) {
  const open = async (options = {}, path = '') => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
    const page = await context.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    await page.addInitScript(() => {
      // Which card started when, from the calls the cards themselves make.
      window.plays = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const id = this.closest('[data-feature]')?.dataset.feature;
        const last = window.plays.at(-1);
        if (id && !(last?.id === id && performance.now() - last.at < 50)) window.plays.push({ id, at: performance.now() });
        return animate.apply(this, args);
      };
      window.shift = 0;
      try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { window.shift += e.value; })).observe({ type: 'layout-shift' }); } catch { /* Chromium only */ }
    });
    await page.goto(new URL(path, url).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(800); // hydrated
    return page;
  };
  const card = (page, id) => page.locator(`[data-feature="${id}"]`);
  const plays = (page) => page.evaluate(() => window.plays.map((p) => p.id));
  const moving = (page) => page.evaluate(() => [...document.querySelectorAll('[data-feature]')].filter((c) => c.getAnimations({ subtree: true }).some((a) => a.playState === 'running' && !('transitionProperty' in a))).map((c) => c.dataset.feature));
  const still = (page) => page.waitForFunction(() => ![...document.querySelectorAll('[data-feature]')].some((c) => c.getAnimations({ subtree: true }).some((a) => !('transitionProperty' in a))), null, { polling: 30 });
  const picture = (page, id) => card(page, id).evaluate((el) => [...el.querySelectorAll('[data-cue]')].map((e) => { const s = getComputedStyle(e); return `${e.dataset.cue} ${s.opacity} ${s.transform} ${s.strokeDashoffset}`; }).join('\n'));
  const boxes = (page) => page.evaluate(() => [...document.querySelectorAll('[data-feature], [data-feature] > div, [data-feature] > div:first-child *, [data-feature] :is(pre, table)')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y + scrollY, r.width, r.height].map(Math.round); }));
  const enter = async (page, id) => { const b = await card(page, id).locator('h3').boundingBox(); await page.mouse.move(b.x + 20, b.y + 10); };
  const show = async (page, id) => { await page.mouse.move(2, 2); await card(page, id).evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' })); await page.waitForTimeout(400); };
  const away = (page) => page.mouse.move(2, 400);

  await Promise.all([
    (async () => {
      const page = await open();
      for (const id of IDS) {
        await show(page, id);
        assert.deepEqual(await plays(page), IDS.slice(0, IDS.indexOf(id)).flatMap((x) => [x, x]), `${id}: scrolling does not play a card where there is hover`);
        const rest = await picture(page, id), layout = await boxes(page);
        await enter(page, id); await page.waitForTimeout(500);
        assert.deepEqual(await moving(page), [id]);
        assert.notEqual(await picture(page, id), rest, `${id} shows its beginning`);
        assert.deepEqual(await boxes(page), layout, `${id} moves no text or box`);
        await still(page);
        const took = await page.evaluate(() => performance.now() - window.plays.at(-1).at);
        assert.ok(took > 1400 && took < 3400, `${id} took ${took}`);
        assert.equal(await picture(page, id), rest, `${id} ends where it was drawn`);
        await page.waitForTimeout(500);
        assert.equal((await plays(page)).filter((x) => x === id).length, 1, `${id} does not loop`);
        // A second visit, which ends early: it still gets to the finished picture.
        await away(page); await page.waitForTimeout(400); await enter(page, id); await page.waitForTimeout(700); await away(page);
        await page.waitForTimeout(150);
        assert.deepEqual(await moving(page), [id], `${id} goes on after the pointer left`);
        await still(page);
        assert.equal(await picture(page, id), rest, `${id} left midway`);
        assert.equal((await plays(page)).filter((x) => x === id).length, 2);
      }
      assert.ok(await page.evaluate(() => window.shift) < 0.001, 'layout shift');
      assert.deepEqual(page.errors, []);
      console.log(name, 'hover, replay, leaving midway and the finished picture ok');
    })(),
    (async () => {
      const page = await open();
      await show(page, 'upgrade');
      // Straight across both cards of the row, faster than anyone would read.
      const a = await card(page, 'upgrade').boundingBox(), b = await card(page, 'release').boundingBox();
      await page.mouse.move(a.x + 30, a.y + 200); await page.mouse.move(b.x + b.width - 30, a.y + 200, { steps: 3 }); await page.mouse.move(b.x + b.width + 40, a.y + 200);
      await page.waitForTimeout(300);
      assert.ok((await plays(page)).length <= 1, 'crossing');
      await still(page); await page.waitForTimeout(400);
      const before = (await plays(page)).length;
      // From one card to the next: the first hurries to its end.
      await enter(page, 'upgrade'); await page.waitForTimeout(500); await enter(page, 'release'); await page.waitForTimeout(850);
      assert.deepEqual(await moving(page), ['release']);
      await still(page); await page.waitForTimeout(400);
      // Jitter over the edge.
      const n = (await plays(page)).length;
      assert.equal(n, before + 2);
      await away(page); await page.waitForTimeout(400);
      for (let i = 0; i < 12; i++) { await page.mouse.move(a.x + (i % 2 ? -4 : 4), a.y + 200); await page.waitForTimeout(110); }
      assert.ok((await plays(page)).length <= n + 1, 'jitter');
      await still(page);
      // Out of view: straight to the end.
      await away(page); await page.waitForTimeout(400); await enter(page, 'release'); await page.waitForTimeout(400);
      await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await page.waitForTimeout(200);
      assert.deepEqual(await moving(page), []);
      // Keyboard: Tab to the link of a card.
      await away(page); const k = (await plays(page)).length;
      await card(page, 'upgrade').locator('a').focus(); await page.keyboard.press(name === 'webkit' ? 'Alt+Tab' : 'Tab'); await page.waitForTimeout(400);
      assert.equal(await page.evaluate(() => document.activeElement.closest('[data-feature]')?.dataset.feature), 'release', 'tab order');
      assert.equal((await plays(page)).at(-1), 'release'); assert.ok((await plays(page)).length > k);
      console.log(name, 'crossing, one at a time, jitter, out of view and keyboard ok');
    })(),
    (async () => {
      const page = await open({ reducedMotion: 'reduce' });
      for (const id of IDS) { await show(page, id); await enter(page, id); await page.waitForTimeout(250); await card(page, id).locator('a').focus(); }
      assert.deepEqual(await plays(page), []);
      const touch = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(name === 'firefox' ? {} : { isMobile: true }) });
      if (await touch.evaluate(() => matchMedia('(hover: hover)').matches)) return console.log(name, 'reduced motion ok; this browser cannot emulate a device without hover');
      for (const id of IDS) {
        const rest = await picture(touch, id);
        await card(touch, id).locator('[role=img]').evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await touch.waitForTimeout(500);
        assert.ok((await moving(touch)).length <= 1, 'one at a time');
        await touch.waitForFunction((i) => window.plays.some((p) => p.id === i), id); await still(touch);
        assert.equal(await picture(touch, id), rest);
      }
      await touch.evaluate(() => scrollTo(0, 0)); await touch.waitForTimeout(300);
      await card(touch, 'upgrade').locator('[role=img]').evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' })); await touch.waitForTimeout(500);
      assert.deepEqual(await plays(touch), IDS, 'each once');
      console.log(name, 'reduced motion and touch ok');
    })(),
  ]);

  const widths = [1440, 1024, 768, 390, 320];
  const page = await open({ reducedMotion: 'reduce' });
  for (const lang of ['', 'ko', 'ja', 'zh', 'es', 'de', 'fr', 'pt']) {
    await page.goto(new URL(lang ? `${lang}/` : '', url).href);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      // The row switch above fits its scene to the new width a frame later, and a language brings its own glyphs.
      await page.evaluate(async () => { await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 100))); });
      const wrong = await page.evaluate(() => [document.documentElement.scrollWidth > innerWidth && 'page', ...[...document.querySelectorAll('[data-feature] > div:first-child > *')].map((e) => {
        const c = e.closest('[data-feature]').getBoundingClientRect(), r = e.getBoundingClientRect();
        return (e.scrollWidth > e.clientWidth + 1 || r.right > c.right || r.bottom > c.bottom) && e.textContent;
      }), ...[...document.querySelectorAll('[data-feature=outage] [role=img] b, [data-feature=status] [role=img] b')].map((e) => {
        // A name in the drawing that the card cuts. The range is the text itself, not its box.
        const c = e.closest('[data-feature]').getBoundingClientRect(), range = document.createRange();
        range.selectNodeContents(e);
        const r = range.getBoundingClientRect();
        return r.width > 0 && (r.left < c.left + 2 || r.right > c.right - 2) && `cut: ${e.textContent}`;
      }), ...[...document.querySelectorAll('[data-feature=status] svg text')].map((e) => {
        // A name in the graph that touches the text above it.
        const r = e.getBoundingClientRect(), above = e.closest('[data-feature]').querySelector(':scope > div:first-child');
        return [...above.children].some((c) => {
          const range = document.createRange();
          range.selectNodeContents(c);
          return [...range.getClientRects()].some((q) => q.right > r.left && q.left < r.right && q.bottom > r.top && q.top < r.bottom);
        }) && `touches the text: ${e.textContent}`;
      })].filter(Boolean));
      assert.deepEqual(wrong, [], `${lang || 'en'} ${width}`);
    }
  }
  console.log(name, 'text fits in 8 languages at', widths.join(', '));
}
await Promise.all(names.map(async (name) => {
  const browser = await { chromium, firefox, webkit }[name].launch();
  try {
    await check(name, browser);
  } finally {
    await browser.close();
  }
}));
console.log('Landing feature cards passed.');
