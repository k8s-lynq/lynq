// npm run check:card-playback. In a browser: scripts/check-landing-cards.mjs.
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { createPlayback, INTENT_MS, REARM_MS } from '../components/landing/card-playback';
import { TIMELINES } from '../components/landing/card-timelines';

mock.timers.enable({ apis: ['setTimeout'] });
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const wait = async (ms: number) => { mock.timers.tick(ms); await flush(); };

/** Cards that play until `end` is called. The log has every start and every hurry. */
function setup() {
  const log: string[] = [];
  const done = new Map<string, () => void>();
  const playback = createPlayback({
    play: (id) => { log.push(id); return new Promise<void>((resolve) => done.set(id, resolve)); },
    hurry: (id) => log.push(`hurry ${id}`),
  });
  return { log, playback, end: async (id: string) => { done.get(id)!(); await flush(); } };
}

{
  const { log, playback, end } = setup();
  playback.enter('a'); await wait(INTENT_MS - 1); playback.leave('a'); await wait(1000);
  assert.deepEqual(log, [], 'a pointer that only crosses a card does not start it');
  playback.enter('a'); await wait(INTENT_MS);
  assert.deepEqual(log, ['a']);
  playback.leave('a'); await wait(REARM_MS); playback.enter('a'); await wait(INTENT_MS);
  assert.deepEqual(log, ['a'], 'coming back does not restart a card that is playing');
  await end('a'); await wait(5000);
  assert.deepEqual(log, ['a'], 'it does not repeat while the pointer stays');
  for (let i = 0; i < 10; i++) { playback.leave('a'); await wait(REARM_MS - 1); playback.enter('a'); await wait(INTENT_MS); }
  assert.deepEqual(log, ['a'], 'jitter at the edge is one visit');
  playback.leave('a'); await wait(REARM_MS); playback.enter('a'); await wait(INTENT_MS);
  assert.deepEqual(log, ['a', 'a'], 'a new visit replays');
}
{
  const { log, playback, end } = setup();
  playback.enter('a'); await wait(INTENT_MS); playback.leave('a'); playback.enter('b'); await wait(INTENT_MS);
  assert.deepEqual(log, ['a', 'hurry a', 'b'], 'the next card sends the previous one to its end');
  await end('a'); await end('b');
  playback.focus('c');
  assert.equal(log.at(-1), 'c', 'keyboard focus plays at once');
}
{
  const { log, playback, end } = setup();
  playback.show('a'); playback.show('b'); playback.show('c'); await wait(1000);
  assert.deepEqual(log, ['a'], 'without hover, one at a time');
  playback.hide('b'); await end('a');
  assert.deepEqual(log, ['a', 'c'], 'a card that left the view gives up its turn');
  await end('c'); playback.show('a'); playback.show('b');
  assert.deepEqual(log, ['a', 'c', 'b'], 'each plays once, and the one that gave up can still play');
  playback.enter('d'); playback.stop(); await wait(1000);
  assert.deepEqual(log, ['a', 'c', 'b'], 'nothing starts after stop');
}
// Every step is in order, so element.animate accepts it, and a play lasts 1.5 to 3 seconds.
for (const [id, cues] of Object.entries(TIMELINES)) {
  for (const { cue, steps, end } of cues) {
    const times = [0, ...steps.map(([at]) => at), end];
    assert.ok(times.every((t, i) => i === 0 || t >= times[i - 1]), `${id} ${cue}: ${times}`);
  }
  const longest = Math.max(...cues.map((c) => c.end));
  assert.ok(longest >= 1200 && longest <= 3000, `${id}: ${longest} ms`);
}
console.log('Landing feature card playback passed.');
