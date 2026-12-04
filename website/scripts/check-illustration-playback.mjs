// Run against the local dev server with node website/scripts/check-illustration-playback.mjs.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const url = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const browser = await chromium.launch({ args: ['--autoplay-policy=document-user-activation-required'] });
const loop = 'section[aria-labelledby=loop-title] figure';
const scale = 'section[aria-labelledby=scale-title] figure';

async function setup(options) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, ...options });
  const session = await page.context().newCDPSession(page);
  // Playwright page.evaluate may grant user activation. CDP lets the test exercise the same
  // no-gesture path that the browser takes when it restores scroll on a reload.
  const read = async (expression) => {
    const { result, exceptionDetails } = await session.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      userGesture: false,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const sample = (figure) => read(`(() => {
    const node = document.querySelector(${JSON.stringify(figure)});
    const range = node?.querySelector('input[type=range]');
    const bounds = node?.getBoundingClientRect();
    const timestamp = !range && Array.from(node?.querySelectorAll('div') ?? [])
      .map((part) => part.textContent?.trim().split(' / '))
      .find((parts) => parts?.length === 2 && parts.every((part) => part.length === 4 && part[1] === ':'));
    return {
      progress: range ? Number(range.value) : timestamp ? Number(timestamp[0][0]) * 60 + Number(timestamp[0].slice(2)) : null,
      scroll: scrollY,
      inView: !!bounds && bounds.bottom > 0 && bounds.top < innerHeight,
      active: navigator.userActivation.hasBeenActive,
    };
  })()`);
  const center = (figure) =>
    read(`document.querySelector(${JSON.stringify(figure)}).scrollIntoView({block:'center'})`);

  async function waitForProgress(figure) {
    let first;
    for (let attempt = 0; attempt < 40; attempt++) {
      const current = await sample(figure);
      if (current.inView && current.progress !== null) {
        first ??= current;
        if (current.progress !== first.progress) return { first, current };
      }
      await delay(100);
    }
    throw new Error(`No frame advanced in ${figure}: ${JSON.stringify(await sample(figure))}`);
  }

  return { page, session, read, sample, center, waitForProgress };
}

try {
  for (const [figure, hardReload] of [[loop, false], [scale, true]]) {
    const { page, session, read, sample, center, waitForProgress } = await setup();
    await page.goto(url);
    await center(figure);
    const beforeReload = await sample(figure);
    assert.ok(beforeReload.scroll > 0 && beforeReload.inView);
    if (hardReload) {
      await session.send('Network.enable');
      await session.send('Network.setCacheDisabled', { cacheDisabled: true });
      const loaded = page.waitForEvent('domcontentloaded');
      await session.send('Page.reload', { ignoreCache: true });
      await loaded;
    } else {
      await page.reload({ waitUntil: 'domcontentloaded' });
    }
    const { first, current } = await waitForProgress(figure);
    assert.equal(current.active, false);
    assert.ok(Math.abs(current.scroll - beforeReload.scroll) < 24, 'the browser should restore the previous scroll position');
    console.log(`${hardReload ? 'Hard reload' : 'Reload'} ${figure} at y=${current.scroll}: ${first.progress}% → ${current.progress}% without user activation`);

    await read('scrollTo(0, 0)');
    await delay(250);
    const offscreen = await sample(figure);
    assert.equal(offscreen.inView, false);
    await delay(500);
    assert.equal((await sample(figure)).progress, offscreen.progress);
    await center(figure);
    await waitForProgress(figure);
    await page.close();
  }

  const anchor = await setup({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await anchor.page.goto(new URL('#loop-title', url).href);
  assert.equal((await anchor.waitForProgress(loop)).current.active, false);
  const details = anchor.page.locator(loop).locator('details');
  await details.locator('summary').tap();
  const pause = details.getByRole('button', { name: 'Pause illustration', exact: true });
  await pause.tap();
  await anchor.read('scrollTo(0, 0)');
  await delay(250);
  await anchor.center(loop);
  await delay(250);
  const paused = await anchor.sample(loop);
  await delay(500);
  assert.equal((await anchor.sample(loop)).progress, paused.progress);
  await details.getByRole('slider').fill('60');
  assert.equal((await anchor.sample(loop)).progress, 60);
  await details.getByRole('button', { name: 'Replay illustration', exact: true }).tap();
  const replay = await anchor.waitForProgress(loop);
  assert.ok(replay.current.progress < 20, 'replay should begin at the first frame');
  await anchor.page.close();

  const reduced = await setup({ reducedMotion: 'reduce' });
  await reduced.page.goto(new URL('#scale-title', url).href);
  await reduced.page.locator(scale).locator('details summary').waitFor();
  await reduced.page.reload({ waitUntil: 'domcontentloaded' });
  await reduced.page.locator(scale).locator('details summary').waitFor();
  const poster = await reduced.sample(scale);
  assert.ok(poster.progress > 0 && poster.inView);
  await delay(650);
  assert.deepEqual(await reduced.sample(scale), poster);
  await reduced.page.close();

  const docs = await setup();
  const docFigure = 'figure[aria-label="The Lynq loop"]';
  await docs.page.goto(new URL('docs/why', url).href);
  await docs.center(docFigure);
  await docs.page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal((await docs.waitForProgress(docFigure)).current.active, false);
  await docs.page.close();
  console.log('Viewport suspension, direct mobile anchor, manual pause, seek, replay, reduced motion and the shared docs player passed.');
} finally {
  await browser.close();
}
