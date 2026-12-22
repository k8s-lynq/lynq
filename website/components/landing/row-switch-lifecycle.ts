import { msg } from '@/lib/i18n/config';

/**
 * What a customer's stack goes through when its row is switched, replayed from a recording of the
 * Playground's browser cluster (scripts/capture/row-switch.mjs prints one). Only the wait for the
 * next sync is shorter (SYNC_MS). The order in which cleanup removes the resources is the
 * Playground's.
 */
export interface StackView {
  node: 'Waiting for sync' | 'Planned' | 'Applying' | 'Waiting' | 'Ready' | 'Removing';
  deployment?: '0/1 ready' | '1/1 ready' | 'Applying…' | 'Deleting…';
  service?: 'Waiting' | '1 endpoint' | 'Applying…' | 'Deleting…';
}

/** Stands in for spec.source.syncInterval (30s by default; about 1.5s in the Playground). */
export const SYNC_MS = 500;

export const READY: StackView = { node: msg('Ready'), deployment: msg('1/1 ready'), service: msg('1 endpoint') };

type Step = { at: number; view: StackView | null };
const CREATE: Step[] = [
  { at: 0, view: { node: msg('Waiting for sync') } },
  { at: SYNC_MS, view: { node: msg('Planned') } },
  { at: SYNC_MS + 323, view: { node: msg('Applying'), deployment: msg('Applying…') } },
  { at: SYNC_MS + 678, view: { node: msg('Waiting'), deployment: msg('0/1 ready'), service: msg('Waiting') } },
  { at: SYNC_MS + 1379, view: { node: msg('Applying'), deployment: msg('1/1 ready'), service: msg('Applying…') } },
  { at: SYNC_MS + 1745, view: READY },
];
const REMOVE: Step[] = [
  { at: 0, view: READY },
  { at: SYNC_MS, view: { ...READY, node: msg('Removing') } },
  { at: SYNC_MS + 359, view: { ...READY, node: msg('Removing'), deployment: msg('Deleting…') } },
  { at: SYNC_MS + 719, view: { node: msg('Removing'), service: msg('Deleting…') } },
  { at: SYNC_MS + 1091, view: { node: msg('Removing') } },
  { at: SYNC_MS + 1453, view: null },
];

export interface RowState {
  /** The row's value in the table. */
  active: boolean;
  /** Whether the cluster has a finished stack for it. */
  stack: boolean;
  /** The change in progress, and when it started. */
  run?: { create: boolean; at: number };
}

export interface SwitchState {
  now: number;
  rows: Record<string, RowState>;
  /** The last change that finished with the cluster matching the row. */
  finished?: { uid: string; active: boolean };
}

const steps = (row: RowState) => (row.run!.create ? CREATE : REMOVE);

export function initialState(rows: { id: string; active: boolean }[]): SwitchState {
  return { now: 0, rows: Object.fromEntries(rows.map(({ id, active }) => [id, { active, stack: active }])) };
}

export function viewOf(row: RowState, now: number): StackView | null {
  if (!row.run) return row.stack ? READY : null;
  return steps(row).findLast(({ at }) => at <= now - row.run!.at)?.view ?? null;
}

/** When the next state change is due, or undefined when every row is settled. */
export function nextChange({ rows, now }: SwitchState): number | undefined {
  const due = Object.values(rows).flatMap((row) => {
    const step = row.run && steps(row).find(({ at }) => at > now - row.run!.at);
    return step ? [row.run!.at + step.at] : [];
  });
  return due.length ? Math.min(...due) : undefined;
}

function start(row: RowState, now: number): RowState {
  return { ...row, run: row.active === row.stack ? undefined : { create: row.active, at: now } };
}

/** `now` moves the changes in progress; `toggle` also flips a row. */
export function reduce(state: SwitchState, { now, toggle }: { now: number; toggle?: string }): SwitchState {
  let { finished } = state;
  const rows = Object.fromEntries(Object.entries(state.rows).map(([uid, previous]) => {
    let row = previous;
    if (row.run && now - row.run.at >= steps(row).at(-1)!.at) {
      // A change made meanwhile starts once this one is done, as the next sync would.
      row = start({ ...row, stack: row.run.create }, now);
      if (!row.run) finished = { uid, active: row.active };
    }
    if (uid === toggle) {
      row = { ...row, active: !row.active };
      if (!row.run || now - row.run.at < SYNC_MS) row = start(row, now);
      finished = undefined;
    }
    return [uid, row];
  }));
  return { now, rows, finished };
}
