'use client';

import { useEffect, useReducer, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useT } from '@/components/i18n/locale';
import { initialState, nextChange, reduce, viewOf, type StackView } from './row-switch-lifecycle';
import css from './row-switch.module.css';

export interface RowSwitchCustomer {
  id: string;
  plan: string;
  active: boolean;
  /** The LynqNode's name, from Lynq's engine. */
  node: string;
}

/*
 * One customer's row, one line, one stack. The order and the timing are the recorded Playground
 * run's (row-switch-lifecycle.ts); the drawing is an isometric SVG.
 */

const W = 300, D = 220, T = 58, GAP = 5;
const [COS, SIN, FLAT, UP] = [0.788, 0.616, 0.559, 0.829];
/** A point of the stack's own space, on the drawing. */
const iso = (x: number, y: number, z = 0) => [x * COS + y * SIN, (y * COS - x * SIN) * FLAT - z * UP].map((n) => Math.round(n * 10) / 10);
const face = (...points: [number, number, number][]) => points.map((p) => iso(...p).join()).join(' ');
const TOP = face([0, 0, T], [W, 0, T], [W, D, T], [0, D, T]);
const FRONT = face([0, D, T], [W, D, T], [W, D, 0], [0, D, 0]);
const LEFT = face([0, 0, T], [0, D, T], [0, D, 0], [0, 0, 0]);
const FLOOR = face([0, 0, 0], [W, 0, 0], [W, D, 0], [0, D, 0]);
const on = (x: number, y: number, z: number) => iso(x, y, z).join(' ');
const topText = `matrix(${COS} ${-SIN * FLAT} ${SIN} ${COS * FLAT} ${on(0, 0, T)})`;
const frontText = `matrix(${COS} ${-SIN * FLAT} 0 ${UP} ${on(0, D, T)})`;

function Slab({ kind, tone, state, level, name, label }: { kind?: string; tone: string; state: 'gone' | 'set' | 'up' | 'out'; level: number; name: string; label?: string }) {
  return (
    <g data-slab={tone} data-state={state} className={`${css.slab} ${css[tone]}`} style={{ '--level': `${-level * (T + GAP) * UP}px` } as CSSProperties}>
      <polygon points={LEFT} className={css.left} /><polygon points={FRONT} className={css.front} /><polygon points={TOP} className={css.top} />
      <text transform={topText} x="26" y="82" className={css.big}>{name}</text>
      {kind ? <g transform={frontText}><text x="16" y="36" className={css.kind}>{kind}</text><text x={W - 16} y="36" textAnchor="end" className={css.state}>{label}</text></g> : null}
    </g>
  );
}

function Stack({ name, view, t }: { name: string; view: StackView | null; t: (s: string) => string }) {
  const resource = (label?: string) => !label ? 'gone' : label === 'Deleting…' ? 'out' : label === '1/1 ready' || label === '1 endpoint' ? 'up' : 'set';
  const waiting = !view || view.node === 'Waiting for sync';
  const deployment = resource(view?.deployment);
  return (
    <>
      <polygon points={FLOOR} className={css.floor} />
      <polygon points={FLOOR} className={`${css.shadow} ${waiting ? css.none : ''}`} />
      <Slab kind="LynqNode" tone="node" state={waiting ? 'gone' : 'up'} level={0} name={name} label={t(waiting ? 'Removing' : view.node)} />
      <Slab kind="Deployment" tone="deployment" state={deployment} level={1} name={name} label={t(view?.deployment ?? 'Deleting…')} />
      <Slab kind="Service" tone="service" state={resource(view?.service)} level={deployment === 'gone' ? 1 : 2} name={name} label={t(view?.service ?? 'Deleting…')} />
    </>
  );
}

const FAR = ['node', 'deployment', 'service'];
interface Layout {
  className: string; box: string; line: string; stack: string;
  hub: [x: number, y: number]; form: [x: number, y: number]; below?: boolean;
  /** The other active customers: their line, and where their stack stands. */
  far: { line: string; at: string }[];
}
const WIDE: Layout = {
  className: css.wide, box: '0 0 1120 600', line: 'M360,436 H470 C560,436 540,462 660,462', stack: 'translate(640 459) scale(1.25)',
  hub: [456, 436], form: [566, 454], below: true,
  // The second line runs between the first stack and the large one.
  far: [{ line: 'M270,262 C520,262 470,151 562,151', at: 'translate(560 151) scale(0.46)' }, { line: 'M310,354 C470,354 520,315 640,245 L881,97', at: 'translate(880 97) scale(0.4)' }],
};
const NARROW: Layout = {
  className: css.narrow, box: '0 0 360 590', line: 'M34,190 V452 Q34,500 78,504', stack: 'translate(64 506) scale(0.85)',
  hub: [34, 228], form: [34, 268],
  far: [{ line: 'M200,17 C212,17 214,22 227,22', at: 'translate(226 22) scale(0.2)' }, { line: 'M200,93 C240,93 245,88 279,88', at: 'translate(278 88) scale(0.2)' }],
};

/** The customers table with a real switch on its last row, and the stack that row gets. */
export function RowSwitch({ customers, hubName, formName, children }: {
  customers: RowSwitchCustomer[];
  hubName: string;
  formName: string;
  /** The line of text under the table. */
  children?: ReactNode;
}) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null);
  const cleared = useRef(false);
  const [touched, setTouched] = useState(false);
  const { id: hero, plan, node } = customers.at(-1)!;
  const others = customers.slice(0, -1);
  const running = others.filter(({ active }) => active).slice(0, WIDE.far.length);
  // Drawn finished: that is what stays without JavaScript and under reduced motion.
  const [state, dispatch] = useReducer(reduce, [{ id: hero, active: true }], initialState);
  const row = state.rows[hero];
  const view = viewOf(row, state.now);

  const due = nextChange(state);
  useEffect(() => {
    if (due === undefined) return;
    const timer = setTimeout(() => dispatch({ now: Math.max(due, performance.now()) }), Math.max(0, due - performance.now()));
    return () => clearTimeout(timer);
  }, [due]);

  useEffect(() => {
    if (touched || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = stage.current!;
    if (!cleared.current) {
      const { top, bottom } = el.getBoundingClientRect();
      if (top < innerHeight && bottom > 0) return;
      // Out of sight: take the stack away at once, so that it can arrive when the visitor does.
      dispatch({ now: performance.now() - 10_000, toggle: hero });
      dispatch({ now: performance.now() });
      cleared.current = true;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const seen = new IntersectionObserver(([entry]) => {
      clearTimeout(timer);
      if (!entry.isIntersecting) return;
      timer = setTimeout(() => {
        seen.disconnect();
        dispatch({ now: performance.now(), toggle: hero });
      }, 700);
    }, { threshold: 0.6 });
    seen.observe(el);
    return () => {
      clearTimeout(timer);
      seen.disconnect();
    };
  }, [hero, touched]);

  const drawing = ({ className, box, line, stack, hub, form, below, far }: Layout) => (
    <svg key={box} aria-hidden viewBox={box} className={`${css.drawing} ${className}`}>
      {running.map(({ id }, i) => <path key={id} data-line={id} d={far[i].line} className={css.farLine} />)}
      {running.map(({ id }, i) => (
        <g key={id} data-stack={id} transform={far[i].at} className={css.far}>
          {FAR.map((tone, level) => <Slab key={tone} tone={tone} state="up" level={level} name={id} />)}
        </g>
      ))}
      <path d={line} className={css.lineOff} />
      <path d={line} pathLength={1} className={`${css.line} ${row.active ? '' : css.lineGone}`} />
      <g data-stack={hero} transform={stack}><Stack name={hero} view={view} t={t} /></g>
      {([['LynqHub', hubName, hub, css.hub, false], ['LynqForm', formName, form, css.form, below]] as const).map(([kind, name, [x, y], tone, under]) => (
        <g key={kind} transform={`translate(${x} ${y})`} className={css.label}>
          <circle r="8" className={tone} />
          <text x={below ? 0 : 20} y={below ? (under ? 34 : -22) : 5} textAnchor={below ? 'middle' : 'start'}>{kind} <tspan>{name}</tspan></text>
        </g>
      ))}
    </svg>
  );

  return (
    <div ref={stage} data-row-switch className={css.stage}>
      {drawing(WIDE)}{drawing(NARROW)}
      <div aria-hidden data-rows className={css.rows}>
        {others.map(({ id, plan, active }) => <div key={id} className={css.other}><b>{id}</b><span>{plan}</span><span>{Number(active)}</span></div>)}
      </div>
      <button type="button" role="switch" aria-checked={row.active} aria-label={t('{id} is active', { id: hero })} className={css.row}
        onClick={() => { setTouched(true); dispatch({ now: performance.now(), toggle: hero }); }}>
        <b>{hero}</b><span>{plan}</span><i className={css.track}><i /></i>
      </button>
      <div className={css.note}>{children}</div>
      <p role="status" className="sr-only">
        {touched && state.finished ? (state.finished.active ? t('{name} is Ready.', { name: node }) : t('{name} and its resources were removed.', { name: node })) : null}
      </p>
    </div>
  );
}
