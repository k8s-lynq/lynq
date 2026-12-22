'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { useT } from '@/components/i18n/locale';
import { initialState, nextChange, reduce, viewOf } from './row-switch-lifecycle';
import styles from './row-switch.module.css';

export interface RowSwitchCustomer {
  id: string;
  plan: string;
  active: boolean;
  /** The LynqNode's name, from Lynq's engine. */
  node: string;
}

type Column = 'table' | 'head' | 'row' | 'hub' | 'form' | 'node' | 'deployment' | 'service';
/** x, y: center at rest, for the first customer. size: scale at rest, which sets the depth. */
type Place = { x: number; y: number; size: number; w: number; h: number };
type Layout = Record<Column, Place> & { w: number; h: number; pitch: number };

const PERSPECTIVE = 1000;
const TILT = -9;
// More yaw than this moves a column over its neighbor and folds the lines between them.
const YAW = 1.5;
const PITCH = 1.4;

const WIDE: Layout = {
  w: 1120, h: 556, pitch: 114,
  table: { x: 164, y: 270, size: 1.36, w: 232, h: 376 },
  head: { x: 164, y: 42, size: 1.36, w: 232, h: 34 },
  row: { x: 164, y: 118, size: 1.4, w: 212, h: 38 },
  hub: { x: 414, y: 196, size: 0.95, w: 108, h: 44 },
  form: { x: 541, y: 196, size: 0.95, w: 90, h: 44 },
  node: { x: 726, y: 118, size: 1.35, w: 128, h: 46 },
  deployment: { x: 972, y: 94, size: 1.12, w: 226, h: 32 },
  service: { x: 972, y: 142, size: 1.12, w: 226, h: 32 },
};
// One stack at a time, below the table. Lines leave the hub and the form downwards.
const NARROW: Layout = {
  w: 360, h: 508, pitch: 60,
  table: { x: 130, y: 152, size: 1.2, w: 208, h: 241 },
  head: { x: 130, y: 29, size: 1.2, w: 208, h: 34 },
  row: { x: 130, y: 82, size: 1.25, w: 190, h: 45 },
  hub: { x: 294, y: 338, size: 0.95, w: 108, h: 44 },
  form: { x: 92, y: 338, size: 0.95, w: 90, h: 44 },
  node: { x: 92, y: 444, size: 1.15, w: 128, h: 46 },
  deployment: { x: 268, y: 422, size: 1, w: 158, h: 34 },
  service: { x: 268, y: 466, size: 1, w: 158, h: 34 },
};

type Port = 'left' | 'right' | 'top' | 'bottom';
const OUT: Record<Port, [number, number]> = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };

/** Gives each card one matrix, then draws every line between the same projected points. */
function place(scene: HTMLElement, layout: Layout, yaw: number, pitch: number, lift: number) {
  const narrow = layout === NARROW;
  const lens = new DOMMatrix();
  lens.m34 = -1 / PERSPECTIVE;
  const camera = new DOMMatrix().translate(layout.w / 2, layout.h / 2).multiply(lens).multiply(new DOMMatrix().rotate(pitch, yaw, 0));
  const cards = new Map<string, { matrix: DOMMatrix; w: number; h: number }>();
  for (const card of scene.querySelectorAll<HTMLElement>('[data-card]')) {
    const { x, y, size, w, h } = layout[card.dataset.column as Column];
    // On a narrow screen every stack takes the same place, and only the chosen one shows.
    const slot = narrow && card.dataset.column !== 'row' ? 0 : Number(card.dataset.slot ?? 0);
    const matrix = camera
      .translate((x - layout.w / 2) / size, (y + slot * layout.pitch - layout.h / 2) / size + lift, PERSPECTIVE * (1 - 1 / size))
      .rotate(0, narrow ? 0 : TILT, 0)
      .translate(-w / 2, -h / 2)
      // Laid out at the size it has on screen, so the text stays sharp and the target large.
      .scale(1 / size);
    card.style.width = `${w * size}px`;
    card.style.height = `${h * size}px`;
    card.style.setProperty('--size', String(size));
    card.style.transform = matrix.toString();
    cards.set(card.dataset.card!, { matrix, w: w * size, h: h * size });
  }
  const point = (id: string, port: Port) => {
    const { matrix, w, h } = cards.get(id)!;
    const [dx, dy] = OUT[port];
    const p = matrix.transformPoint(new DOMPoint(((1 + dx) * w) / 2, ((1 + dy) * h) / 2));
    return [p.x / p.w, p.y / p.w];
  };
  for (const line of scene.querySelectorAll<SVGPathElement>('[data-from]')) {
    const { from, to, leg } = line.dataset;
    const [out, into]: Port[] = !narrow || leg === 'resource' ? ['right', 'left']
      : leg === 'row' ? ['right', 'top'] : leg === 'form' ? ['left', 'right'] : ['bottom', 'top'];
    const a = point(from!, out);
    const b = point(to!, into);
    const turn = out === 'right' && into === 'top';
    const bend = (port: Port) => turn ? Math.abs(port === out ? b[0] - a[0] : b[1] - a[1]) * 0.9
      : Math.max(8, Math.abs(OUT[port][0] ? b[0] - a[0] : b[1] - a[1]) / 2);
    const control = ([x, y]: number[], port: Port) => `${x + OUT[port][0] * bend(port)},${y + OUT[port][1] * bend(port)}`;
    line.setAttribute('d', `M${a} C${control(a, out)} ${control(b, into)} ${b}`);
  }
}

/** Moves the scene a little with the pointer and the scroll; still under reduced motion. */
function useDepth(stage: React.RefObject<HTMLDivElement | null>, scene: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const box = stage.current!;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const target = { x: 0, y: 0, scroll: 0 };
    const now = { x: 0, y: 0, scroll: 0 };
    const clamp = (value: number) => Math.max(-1, Math.min(1, value));
    let layout = WIDE;
    let frame = 0;
    let last = 0;

    const draw = () => place(scene.current!, layout, now.x * YAW, -now.y * PITCH - now.scroll * 2, now.scroll * -8);
    function tick(time: number) {
      const step = 1 - Math.exp(-Math.min(50, time - last) / 140);
      last = time;
      frame = 0;
      for (const key of ['x', 'y', 'scroll'] as const) {
        now[key] += (target[key] - now[key]) * step;
        if (Math.abs(target[key] - now[key]) > 0.0005) frame ||= requestAnimationFrame(tick);
        else now[key] = target[key];
      }
      draw();
    }
    function wake() {
      if (still.matches) {
        cancelAnimationFrame(frame);
        frame = 0;
        Object.assign(now, { x: 0, y: 0, scroll: 0 });
        draw();
      } else if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    }
    function onScroll() {
      const { top, height } = box.getBoundingClientRect();
      if (top > window.innerHeight || top + height < 0) return;
      target.scroll = clamp((top + height / 2 - window.innerHeight / 2) / ((window.innerHeight + height) / 2));
      wake();
    }
    function onPointer(event: PointerEvent) {
      if (event.pointerType !== 'mouse') return;
      const { left, top, width, height } = box.getBoundingClientRect();
      target.x = clamp(((event.clientX - left) / width) * 2 - 1);
      target.y = clamp(((event.clientY - top) / height) * 2 - 1);
      wake();
    }
    function onLeave() {
      target.x = 0;
      target.y = 0;
      wake();
    }
    const resize = new ResizeObserver(() => {
      // The aspect ratio comes from the stylesheet, so the first paint already has the right box.
      layout = box.clientHeight > box.clientWidth ? NARROW : WIDE;
      box.dataset.narrow = String(layout === NARROW);
      scene.current!.style.cssText = `width:${layout.w}px;height:${layout.h}px;transform:scale(${box.clientWidth / layout.w})`;
      draw();
      onScroll();
      box.dataset.placed = 'true';
    });
    resize.observe(box);
    box.addEventListener('pointermove', onPointer);
    box.addEventListener('pointerleave', onLeave);
    window.addEventListener('scroll', onScroll, { passive: true });
    still.addEventListener('change', wake);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      box.removeEventListener('pointermove', onPointer);
      box.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('scroll', onScroll);
      still.removeEventListener('change', wake);
    };
  }, [stage, scene]);
}

const CARD = 'topo-card border font-mono';

/** The customers table with a real switch on every row, and the stack each active row gets. */
export function RowSwitch({ customers, hubName, formName, demo }: {
  customers: RowSwitchCustomer[];
  hubName: string;
  formName: string;
  /** The inactive customer that is switched on once, by itself, when the scene is first seen. */
  demo?: string;
}) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const [state, dispatch] = useReducer(reduce, customers, initialState);
  const [chosen, setChosen] = useState(customers[0].id);
  const [touched, setTouched] = useState(false);
  useDepth(stage, scene);

  const due = nextChange(state);
  useEffect(() => {
    if (due === undefined) return;
    const timer = setTimeout(() => dispatch({ now: Math.max(due, performance.now()) }), due - performance.now());
    return () => clearTimeout(timer);
  }, [due]);

  useEffect(() => {
    if (!demo || touched || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const seen = new IntersectionObserver(([entry]) => {
      clearTimeout(timer);
      if (!entry.isIntersecting) return;
      timer = setTimeout(() => {
        seen.disconnect();
        setChosen(demo);
        dispatch({ now: performance.now(), toggle: demo });
      }, 1100);
    }, { threshold: 0.6 });
    seen.observe(stage.current!);
    return () => {
      clearTimeout(timer);
      seen.disconnect();
    };
  }, [demo, touched]);

  function choose(id: string) {
    setTouched(true);
    setChosen(id);
  }

  const chosenRow = state.rows[chosen];
  const finished = touched ? state.finished : undefined;
  const finishedNode = customers.find(({ id }) => id === finished?.uid)?.node ?? '';

  return (
    <figure className="not-prose">
      <div ref={stage} className={styles.stage} role="group" aria-label={t('customers table: switch a row on or off')}>
        <div ref={scene} className={styles.scene}>
          <div data-card="table" data-column="table" className={cn(CARD, 'rounded-xl border-kind-row/40 bg-[color-mix(in_srgb,var(--lynq-kind-row)_4%,var(--lynq-surface))]')} />
          <svg aria-hidden className={styles.lines}>
            {[...customers].sort((a, b) => Number(a.id === chosen) - Number(b.id === chosen)).map(({ id }) => {
              const row = state.rows[id];
              const view = viewOf(row, state.now);
              const bright = id === chosen && row.active;
              const tone = view?.node === 'Ready' ? 'topo-ok' : 'topo-idle';
              const resource = (label?: string) => cn('topo-edge', !label && styles.absent, label === '1/1 ready' || label === '1 endpoint' ? 'topo-ok' : 'topo-idle', bright && styles.bright, id !== chosen && styles.other);
              return (
                <g key={id}>
                  <path data-from={`row:${id}`} data-to="hub" data-leg="row" className={cn('topo-edge', row.active ? 'topo-row' : 'topo-idle', bright && styles.bright, id !== chosen && styles.quiet)} />
                  <path data-from="form" data-to={`node:${id}`} data-leg="node" className={cn('topo-edge', tone, !view && styles.absent, bright && styles.bright, id !== chosen && styles.other)} />
                  <path data-from={`node:${id}`} data-to={`deployment:${id}`} data-leg="resource" className={resource(view?.deployment)} />
                  <path data-from={`node:${id}`} data-to={`service:${id}`} data-leg="resource" className={resource(view?.service)} />
                </g>
              );
            })}
            <path data-from="hub" data-to="form" data-leg="form" className={cn('topo-edge topo-base', chosenRow.active && styles.bright)} />
          </svg>
          <div data-card="head" data-column="head" className={cn(CARD, styles.head, 'border-0 border-b border-kind-row/30')}>
            <span className="font-semibold">customers</span>
            <span className="text-lynq-muted">active</span>
          </div>
          <div aria-hidden data-card="hub" data-column="hub" className={cn(CARD, styles.box, 'rounded-lg border-kind-hub/60 bg-[color-mix(in_srgb,var(--lynq-kind-hub)_10%,var(--lynq-surface))]')}>
            <span className={cn(styles.kind, 'text-kind-hub')}>LynqHub</span>
            <span className={styles.name}>{hubName}</span>
          </div>
          <div aria-hidden data-card="form" data-column="form" className={cn(CARD, styles.box, 'rounded-lg border-kind-form/60 bg-[color-mix(in_srgb,var(--lynq-kind-form)_10%,var(--lynq-surface))]')}>
            <span className={cn(styles.kind, 'text-kind-form')}>LynqForm</span>
            <span className={styles.name}>{formName}</span>
          </div>

          {customers.map(({ id, plan, node }, slot) => {
            const row = state.rows[id];
            const view = viewOf(row, state.now);
            const ready = view?.node === 'Ready';
            const other = id !== chosen && styles.other;
            return (
              <div key={id} className="contents">
                <button
                  type="button"
                  role="switch"
                  aria-checked={row.active}
                  aria-label={t('{id} is active', { id })}
                  aria-describedby={`row-switch-${id}`}
                  data-card={`row:${id}`}
                  data-column="row"
                  data-slot={slot}
                  onClick={() => {
                    choose(id);
                    dispatch({ now: performance.now(), toggle: id });
                  }}
                  onPointerEnter={() => choose(id)}
                  onFocus={() => choose(id)}
                  className={cn(CARD, styles.row, 'rounded-md', row.active
                    ? 'border-kind-row/60 bg-[color-mix(in_srgb,var(--lynq-kind-row)_9%,var(--lynq-surface))]'
                    : 'border-dashed border-lynq-border bg-lynq-surface text-lynq-muted', id === chosen && styles.chosen)}
                >
                  <span className="truncate text-left font-semibold">{id}</span>
                  <span className="text-lynq-muted">{plan}</span>
                  <span className={cn('tabular-nums', !row.active && 'text-lynq-muted')}>{Number(row.active)}</span>
                  <span aria-hidden className={cn(styles.track, row.active ? 'border-kind-row bg-kind-row' : 'border-lynq-muted bg-transparent')}>
                    <span className={cn(styles.knob, row.active ? 'bg-[#1a1203]' : 'bg-lynq-muted')} />
                  </span>
                </button>
                <span id={`row-switch-${id}`} className="sr-only">
                  {view ? `${node}: ${t(view.node)}` : t('No resources in the cluster.')}
                </span>
                <div aria-hidden data-card={`node:${id}`} data-column="node" data-slot={slot}
                  className={cn(CARD, styles.box, 'rounded-lg', ready ? 'border-kind-node/70 bg-[color-mix(in_srgb,var(--lynq-kind-node)_12%,var(--lynq-surface))]' : 'border-dashed border-lynq-muted/60 bg-lynq-surface',
                    !view && styles.absent, other)}>
                  <span className={cn(styles.status, 'text-lynq-muted')}>
                    <span className={cn(styles.dot, ready ? 'bg-status-ready' : view?.node === 'Removing' ? 'bg-lynq-muted' : 'bg-status-progressing')} />
                    {t(view?.node ?? 'Removing')}
                  </span>
                  <span className={styles.name}>{node}</span>
                </div>
                {(['deployment', 'service'] as const).map((kind) => {
                  const label = view?.[kind];
                  const live = label === '1/1 ready' || label === '1 endpoint';
                  return (
                    <div key={kind} aria-hidden data-card={`${kind}:${id}`} data-column={kind} data-slot={slot}
                      className={cn(CARD, styles.resource, 'rounded-md bg-lynq-surface', live ? 'border-lynq-border' : 'border-dashed border-lynq-muted/60', !label && styles.absent, other)}>
                      <span className="text-lynq-muted">{kind === 'deployment' ? 'Deployment' : 'Service'}</span>
                      <span className={styles.object}>{node}</span>
                      <span className={cn('ml-auto whitespace-nowrap', live ? 'text-lynq-fg' : 'text-lynq-muted')}>{t(label ?? 'Deleting…')}</span>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
      <figcaption className="mt-3 text-sm text-pretty text-lynq-muted">
        {t('Recorded in the Playground, with a shorter sync wait. Cleanup shown: deletionPolicy Delete, the default.')}
      </figcaption>
      <p role="status" className="sr-only">
        {finished && (finished.active ? t('{name} is Ready.', { name: finishedNode }) : t('{name} and its resources were removed.', { name: finishedNode }))}
      </p>
    </figure>
  );
}
