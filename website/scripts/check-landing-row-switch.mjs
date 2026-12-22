// Run against the local server with node website/scripts/check-landing-row-switch.mjs [chromium|firefox|webkit …].
// The landing page's row switches: semantics, keyboard, the state order, lines attached while a stack
// changes, announcements, the demonstration, reduced motion, target size and overflow.
import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';

const url = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const names = process.argv.length > 2 ? process.argv.slice(2) : ['chromium'];

async function check(name, browser) {
  const open = async (options, theme = 'dark') => {
    const context = await browser.newContext({ colorScheme: theme, ...options });
    const page = await context.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    await page.addInitScript((theme) => localStorage.setItem('theme', theme), theme);
    await page.goto(url);
    await page.locator('[data-placed]').waitFor();
    return page;
  };
  const row = (page, id) => page.getByRole('switch', { name: id });
  // Samples every frame: the node's label, how far any line end is from its card, and folded lines.
  const watch = (page, id) => page.evaluate((id) => {
    const probe = (card, port) => {
      const p = document.createElement('i'), b = parseFloat(getComputedStyle(card).borderTopWidth), bw = parseFloat(getComputedStyle(card).borderLeftWidth);
      const [x, y] = { left: [`-${bw}px`, '50%'], right: [`calc(100% + ${bw}px)`, '50%'], top: ['50%', `-${b}px`], bottom: ['50%', `calc(100% + ${b}px)`] }[port];
      p.style.cssText = `position:absolute;width:0;height:0;left:${x};top:${y}`;
      card.append(p); const r = p.getBoundingClientRect(); p.remove(); return r;
    };
    const w = (window.watch = { seen: [], worst: 0, fold: Infinity, stall: 0, last: performance.now(), stop: false });
    const narrow = document.querySelector('[data-narrow]').dataset.narrow === 'true';
    const tick = () => {
      w.stall = Math.max(w.stall, performance.now() - w.last); w.last = performance.now();
      const label = ['node', 'deployment', 'service'].map((k) => {
        const c = document.querySelector(`[data-card="${k}:${id}"]`);
        const gone = c.className.includes('absent');
        return gone ? '-' : (k === 'node' ? c.firstElementChild : c.lastElementChild).textContent;
      }).join('|');
      if (w.seen.at(-1) !== label) w.seen.push(label);
      for (const e of document.querySelectorAll('[data-from]')) {
        if (getComputedStyle(e).display === 'none') continue;
        const cs = getComputedStyle(e);
        if (cs.visibility === 'visible' && cs.stroke === 'none') w.unseen = e.dataset.to;
        const { from, to, leg } = e.dataset, m = e.getScreenCTM();
        const [out, into] = !narrow || leg === 'resource' ? ['right', 'left'] : leg === 'row' ? ['right', 'top'] : leg === 'form' ? ['left', 'right'] : ['bottom', 'top'];
        const a = probe(document.querySelector(`[data-card="${from}"]`), out), b = probe(document.querySelector(`[data-card="${to}"]`), into);
        const p = e.getPointAtLength(0).matrixTransform(m), q = e.getPointAtLength(e.getTotalLength()).matrixTransform(m);
        w.worst = Math.max(w.worst, Math.hypot(p.x - a.x, p.y - a.y), Math.hypot(q.x - b.x, q.y - b.y));
        if (!narrow) w.fold = Math.min(w.fold, b.x - a.x);
      }
      if (!w.stop) requestAnimationFrame(tick);
    };
    tick();
  }, id);
  const result = (page) => page.evaluate(() => { window.watch.stop = true; return window.watch; });
  const OFF = ['Ready|1/1 ready|1 endpoint', 'Removing|1/1 ready|1 endpoint', 'Removing|Deleting…|1 endpoint', 'Removing|-|Deleting…', 'Removing|-|-', '-|-|-'];
  const ON = ['-|-|-', 'Waiting for sync|-|-', 'Planned|-|-', 'Applying|Applying…|-', 'Waiting|0/1 ready|Waiting', 'Applying|1/1 ready|Applying…', 'Ready|1/1 ready|1 endpoint'];

  // The states follow real time, so a page that stalls for longer than a state lasts skips that state.
  const sameStates = ({ seen, stall }, expected, message) => {
    if (stall > 250 && seen.length < expected.length) {
      console.log(message, `page stalled ${Math.round(stall)} ms, skipped ${expected.length - seen.length} state(s)`);
      let at = -1;
      assert(seen.at(-1) === expected.at(-1) && seen.every((s) => (at = expected.indexOf(s, at + 1)) >= 0), message);
    } else assert.deepEqual(seen, expected, message);
  };

  // Wide: off with the mouse while it crosses the scene, on with the keyboard.
  {
    const page = await open({ viewport: { width: 1280, height: 900 } });
    const stage = page.locator('[data-placed]'); await stage.scrollIntoViewIfNeeded();
    const box = await stage.boundingBox();
    await row(page, 'gamma').hover();
    // The demonstration may have started before the pointer arrived; from here on it must not.
    const early = await row(page, 'beta').getAttribute('aria-checked');
    await page.waitForTimeout(700);
    await watch(page, 'gamma');
    await row(page, 'gamma').click();
    for (const [x, y] of [[1, 1], [0, 0], [1, 0], [0, 1]]) { await page.mouse.move(box.x + 2 + x * (box.width - 4), box.y + 2 + y * (box.height - 4), { steps: 8 }); await page.waitForTimeout(650); }
    const off = await result(page);
    sameStates(off, OFF, `${name} off`);
    assert.equal(await row(page, 'gamma').getAttribute('aria-checked'), 'false');
    assert.equal((await page.getByRole('status').filter({ hasText: 'removed' }).textContent()).trim(), 'gamma-web and its resources were removed.');
    await page.mouse.move(5, 5);
    await row(page, 'beta').focus(); await page.keyboard.press(name === 'webkit' ? 'Alt+Tab' : 'Tab'); // Safari's Tab skips buttons unless the user's settings say otherwise
    assert.equal(await page.evaluate(() => document.activeElement.dataset.card), 'row:gamma', 'tab order');
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle + getComputedStyle(document.activeElement).outlineWidth);
    assert.equal(outline, 'solid3px');
    await watch(page, 'gamma');
    await page.keyboard.press('Space'); await page.waitForTimeout(2600);
    const on = await result(page);
    sameStates(on, ON, `${name} on`);
    assert.equal((await page.getByRole('status').filter({ hasText: 'Ready' }).textContent()).trim(), 'gamma-web is Ready.');
    assert.equal(await row(page, 'beta').getAttribute('aria-checked'), early, 'touching the scene stops the demonstration');
    assert.deepEqual(page.errors, []);
    for (const r of [off, on]) assert(!r.unseen && r.worst < 1 && r.fold > 3, `${name} lines ${r.worst} ${r.fold}`);
    console.log(name, 'wide ok (demo before touch:', early, '): line gap', Math.max(off.worst, on.worst).toFixed(3), 'px, narrowest column gap', Math.min(off.fold, on.fold).toFixed(1), 'px');
  }
  // The demonstration switches beta on once and is not announced.
  {
    const page = await open({ viewport: { width: 1280, height: 900 } }, 'light');
    await page.locator('[data-placed]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(4500);
    assert.equal(await row(page, 'beta').getAttribute('aria-checked'), 'true');
    assert.equal(await page.getByRole('status').filter({ hasText: 'beta' }).count(), 0);
  }
  // Reduced motion: no demonstration, no movement, the same states.
  {
    const page = await open({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    await page.locator('[data-placed]').scrollIntoViewIfNeeded(); await page.waitForTimeout(2500);
    assert.equal(await row(page, 'beta').getAttribute('aria-checked'), 'false');
    const pose = () => row(page, 'acme').evaluate((e) => e.style.transform);
    const rest = await pose(); await watch(page, 'acme');
    await row(page, 'acme').click(); await page.mouse.move(1200, 700); await page.waitForTimeout(2600);
    sameStates(await result(page), OFF, `${name} reduced`); assert.equal(await pose(), rest);
    assert(await row(page, 'acme').evaluate((e) => parseFloat(getComputedStyle(e).transitionDuration) < 0.001));
  }
  // Phones: targets, no sideways scroll, the stack of the tapped row.
  for (const width of [390, 320]) {
    const page = await open({ viewport: { width, height: 844 }, hasTouch: true, ...(name === 'firefox' ? {} : { isMobile: true }) });
    await page.locator('[data-placed]').scrollIntoViewIfNeeded();
    await row(page, 'delta').tap(); await page.waitForTimeout(400); await watch(page, 'delta'); await page.waitForTimeout(2200);
    const r = await result(page);
    sameStates(r, OFF, `${name} ${width}`); assert(r.worst < 1, `narrow gap ${r.worst}`);
    const heights = await page.getByRole('switch').evaluateAll((e) => e.map((x) => x.getBoundingClientRect().height));
    assert(Math.min(...heights) >= 43.9, `${width}: ${heights}`);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow');
    console.log(name, width, 'ok: smallest switch', Math.min(...heights).toFixed(1), 'px');
  }
}
for (const name of names) {
  const browser = await { chromium, firefox, webkit }[name].launch();
  try {
    await check(name, browser);
  } finally {
    await browser.close();
  }
}
console.log('Landing row switches passed.');
