'use client';

// What the landing hero's picture shows: the terminal session's rows, their LynqNodes and pods.

import { useEffect, useImperativeHandle, useReducer, type Ref } from 'react';
import type { DemoEvent } from '@/components/repl/use-session';
import type { RenderedNode } from '@/lib/lynq-engine';
import { age, isActive, rowKey, type DemoPod, type Row, type Schema } from '@/lib/sim/customers';
import { SYNC_MS, nextChange, viewOf, type RowState, type StackView } from './row-switch-lifecycle';

export interface ClusterHeroHandle {
  receive: (event: DemoEvent) => void;
  /** Every pod in the picture's cluster, for the terminal's kubectl. */
  pods: () => DemoPod[];
}

/** Lines in the picture. The rows beyond them are counted. */
const ROOM = 4;
/** How long the phone's picture stays on a customer that has nothing left. */
const EMPTY_MS = 1800;
/** From a sync until the Deployment's pod exists, in the recording (row-switch-lifecycle.ts). */
const POD_MS = 678;

/** A LynqNode, and where its resources are in the Playground's recording. The session has done the wait for the sync. */
interface Stack {
  node: RenderedNode;
  born: number;
  run?: RowState['run'];
  /** Its pod is being replaced: the Service keeps its endpoint. */
  rolling?: boolean;
}
interface State {
  now: number;
  rows: Row[];
  /** By customer: a Map, because an id may be the name of an object's own property (`constructor`). */
  stacks: Map<string, Stack>;
  /** The customer that changed last. */
  followed?: string;
  emptied: number;
}

const rowState = ({ run }: Stack): RowState => ({ active: true, stack: true, run });
const deploymentOf = ({ objects }: RenderedNode) => objects.find((o) => o.kind === 'Deployment' && !o.error && !o.skippedFor);
const podTemplate = (node: RenderedNode) => JSON.stringify((deploymentOf(node)?.manifest?.spec as { template?: unknown } | undefined)?.template);

export function useCluster({ ref, schema, seed, prerendered, running }: {
  ref: Ref<ClusterHeroHandle>;
  schema: Schema;
  seed: Row[];
  prerendered: Record<string, RenderedNode>;
  running: boolean;
}) {
  const { activeColumn } = schema;
  /** The seed rows have been there for 95 seconds, as in the terminal (use-session.ts). */
  const start = (now: number): State => {
    const live = seed.filter((r) => isActive(r[activeColumn]));
    return { now, rows: seed, emptied: 0, followed: live[0]?.id, stacks: new Map(live.map((r) => [r.id, { node: prerendered[rowKey(schema, r)], born: now - 95_000 }])) };
  };
  const [state, send] = useReducer((old: State, { event, now, settle }: { event?: DemoEvent; now: number; settle?: boolean }): State => {
    if (event?.type === 'reset') return start(now);
    if (event?.type === 'database-write') {
      const { rows } = event;
      const text = (list: Row[], id: string) => JSON.stringify(list.find((r) => r.id === id));
      const changed = [...rows, ...old.rows].find(({ id }) => text(rows, id) !== text(old.rows, id));
      // The session edits its rows in place: keep copies, or the next comparison finds no change.
      return { ...old, now, rows: rows.map((r) => ({ ...r })), followed: changed?.id ?? old.followed };
    }
    const stacks = new Map(old.stacks);
    let { followed, emptied } = old;
    if (event) {
      // Reduced motion shows where a sync ends, not the steps to it.
      const synced = settle ? -Infinity : now - SYNC_MS;
      for (const [uid, stack] of stacks) {
        if (stack.run?.create !== false && !event.nodes.some((n) => n.uid === uid)) stacks.set(uid, { ...stack, run: { create: false, at: synced } });
      }
      for (const node of event.nodes) {
        const was = stacks.get(node.uid);
        if (!was || was.run?.create === false) stacks.set(node.uid, { node, born: now, run: { create: true, at: synced } });
        // shortcut: a new pod template shows only the new pod; a rolling update also has the old one for a moment.
        else if (podTemplate(was.node) !== podTemplate(node)) stacks.set(node.uid, { node, born: now, rolling: !!deploymentOf(was.node), run: { create: true, at: synced - POD_MS } });
        else stacks.set(node.uid, { ...was, node });
      }
    }
    for (const [uid, stack] of stacks) {
      if (viewOf(rowState(stack), now)) continue;
      stacks.delete(uid);
      if (uid === followed) emptied = now;
    }
    const row = old.rows.find(({ id }) => id === followed);
    if (followed && !stacks.has(followed) && !(row && isActive(row[activeColumn])) && now - emptied >= EMPTY_MS) followed = stacks.keys().next().value ?? followed;
    return { ...old, now, stacks, followed, emptied };
  }, 0, start);

  useImperativeHandle(ref, () => ({
    receive: (event: DemoEvent) => send({ event, now: performance.now(), settle: matchMedia('(prefers-reduced-motion: reduce)').matches }),
    pods: () => [...state.stacks.values()].flatMap((stack) => podOf(stack, state.now) ?? []),
  }), [state]);
  // The next change of a stack, or the next refresh of the ages, whichever is first (`watch` runs every two seconds).
  useEffect(() => {
    if (!running) return;
    const due = nextChange({ now: state.now, rows: Object.fromEntries([...state.stacks].map(([id, s]) => [id, rowState(s)])) });
    const next = Math.min(state.now + 2000, due ?? Infinity);
    const timer = setTimeout(() => send({ now: Math.max(next, performance.now()) }), Math.max(0, next - performance.now()));
    return () => clearTimeout(timer);
  }, [state, running]);

  const { rows, stacks, now, followed } = state;
  // One line per customer. A deleted row keeps its line until its resources are gone.
  const ids = [...new Set([...rows.map(({ id }) => id), ...stacks.keys()])];
  const shown = ids.slice(0, ROOM);
  if (followed && ids.includes(followed) && !shown.includes(followed)) shown[ROOM - 1] = followed;
  const lines = shown.map((id) => {
    const row = rows.find((r) => r.id === id);
    const stack = stacks.get(id);
    const view = stack && viewOf(rowState(stack), now);
    return {
      id, row, on: !!row && isActive(row[activeColumn]), followed: id === followed,
      node: stack && view ? nodeOf(stack, view) : undefined,
      pod: stack && podOf(stack, now),
    };
  });
  return { lines, more: ids.length - lines.length };
}
export type Line = ReturnType<typeof useCluster>['lines'][number];

function nodeOf({ node, rolling }: Stack, view: StackView) {
  const ok = node.objects.filter((o) => !o.error && !o.skippedFor);
  const ready = ok.filter(({ kind }) => {
    if (kind === 'Deployment') return view.deployment === '1/1 ready';
    if (kind === 'Service') return rolling || view.service === '1 endpoint';
    return view.node === 'Ready';
  });
  return { name: node.name, removing: view.node === 'Removing', failed: !!node.error || ok.length < node.objects.length, ready: `${ready.length}/${node.objects.length}` };
}

function podOf(stack: Stack, now: number) {
  const { node, born } = stack;
  const deployment = viewOf(rowState(stack), now)?.deployment;
  const name = deploymentOf(node)?.name;
  if (!name || !deployment || deployment === 'Applying…') return undefined;
  const state = deployment === '0/1 ready' ? 'creating' : deployment === '1/1 ready' ? 'running' : 'terminating';
  // Kubernetes cuts the generated part of a pod's name at 58 characters and adds five.
  const pod = `${name}-${hash(`${name}${podTemplate(node)}`, 10)}-`.slice(0, 58) + hash(`${name}${born}`, 5);
  return {
    state, pod, app: pod.slice(0, Math.min(name.length, 58)), age: age(now - born),
    ready: state === 'creating' ? '0/1' : '1/1',
    status: { creating: 'ContainerCreating', running: 'Running', terminating: 'Terminating' }[state],
  };
}

/** A name's hash as Kubernetes writes it: from its own alphabet, and new when the pod template changes. */
const SAFE = 'bcdfghjklmnpqrstvwxz2456789';
function hash(text: string, length: number) {
  let h = 2166136261;
  return Array.from({ length }, (_, i) => {
    for (const c of text + i) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
    return SAFE[(h >>> 8) % SAFE.length];
  }).join('');
}
