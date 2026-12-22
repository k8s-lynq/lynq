// npm run check:row-switch. In a browser: scripts/check-landing-row-switch.mjs.
import assert from 'node:assert/strict';
import { initialState, nextChange, READY, reduce, SYNC_MS, viewOf, type SwitchState } from '../components/landing/row-switch-lifecycle';

const start = initialState([{ id: 'acme', active: true }, { id: 'beta', active: false }]);
const view = (state: SwitchState, uid: string) => viewOf(state.rows[uid], state.now);
/** Follows the component's own timer until nothing is due. */
function settle(state: SwitchState, uid: string) {
  const seen = [view(state, uid)];
  for (let due = nextChange(state); due !== undefined; due = nextChange(state)) {
    state = reduce(state, { now: due });
    seen.push(view(state, uid));
  }
  return { state, seen: seen.map((v) => v && [v.node, v.deployment, v.service].filter(Boolean).join(' | ')) };
}

assert.deepEqual([view(start, 'acme'), view(start, 'beta'), nextChange(start)], [READY, null, undefined]);

const on = settle(reduce(start, { now: 100, toggle: 'beta' }), 'beta');
assert.deepEqual(on.seen, [
  'Waiting for sync', 'Planned', 'Applying | Applying…', 'Waiting | 0/1 ready | Waiting',
  'Applying | 1/1 ready | Applying…', 'Ready | 1/1 ready | 1 endpoint',
]);
assert.deepEqual(on.state.finished, { uid: 'beta', active: true });
assert.equal(view(on.state, 'acme'), READY, 'the other rows keep their stacks');

const off = settle(reduce(start, { now: 100, toggle: 'acme' }), 'acme');
assert.deepEqual(off.seen, [
  'Ready | 1/1 ready | 1 endpoint', 'Removing | 1/1 ready | 1 endpoint', 'Removing | Deleting… | 1 endpoint',
  'Removing | Deleting…', 'Removing', null,
]);
assert.deepEqual(off.state.finished, { uid: 'acme', active: false });

// Switched back before the sync: nothing happens.
const undone = reduce(reduce(start, { now: 0, toggle: 'beta' }), { now: SYNC_MS - 1, toggle: 'beta' });
assert.equal(nextChange(undone), undefined);
assert.equal(view(undone, 'beta'), null);

// Switched off while its stack is being created: creation finishes, then cleanup runs.
const midway = settle(reduce(reduce(start, { now: 0, toggle: 'beta' }), { now: SYNC_MS + 700, toggle: 'beta' }), 'beta');
assert.ok(midway.seen.includes('Ready | 1/1 ready | 1 endpoint') && midway.seen.includes('Removing'));
assert.equal(midway.seen.at(-1), null);

// Three quick clicks end on the last value, and two rows can change at once.
let quick = start;
for (const [i, uid] of ['beta', 'acme', 'beta', 'beta'].entries()) quick = reduce(quick, { now: 600 * i, toggle: uid });
quick = settle(quick, 'beta').state;
assert.deepEqual([view(quick, 'beta'), view(quick, 'acme')], [READY, null]);
console.log('Row switch lifecycle passed.');
