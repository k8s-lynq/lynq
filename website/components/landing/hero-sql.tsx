'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

export interface HeroRow {
  id: string;
  active: boolean;
}

interface Step {
  comment: string;
  sql: string;
  apply: (rows: HeroRow[]) => HeroRow[];
}

const set = (id: string, active: boolean) => (rows: HeroRow[]) => rows.map((r) => (r.id === id ? { ...r, active } : r));

/** What the terminal types, in order. Row ids come from examples/customer-web/rows.sql. */
const STEPS: Step[] = [
  { comment: '-- turn a customer on', sql: "UPDATE customers SET active = TRUE WHERE id = 'beta';", apply: set('beta', true) },
  { comment: '-- a new customer', sql: "INSERT INTO customers (id) VALUES ('delta');", apply: (rows) => [...rows, { id: 'delta', active: true }] },
  { comment: '-- turn a customer off', sql: "UPDATE customers SET active = FALSE WHERE id = 'acme';", apply: set('acme', false) },
  { comment: '-- delete a customer', sql: "DELETE FROM customers WHERE id = 'delta';", apply: (rows) => rows.filter((r) => r.id !== 'delta') },
];

// Timeline (ms).
const LEAD = 700;
const TYPE = 32; // per character
const OK = 250; // typed → "Query OK"
const SYNC = 500; // "Query OK" → the hub starts its sync
const APPLY = 800; // sync → resources change
const HOLD = 2000; // after the change, before the next statement
const LEAVE = 700; // fade-out of removed resources
const REST = 2600; // after the last step, before looping

interface Timed extends Step {
  typeAt: number;
  okAt: number;
  syncAt: number;
  applyAt: number;
}

const TIMELINE: Timed[] = [];
let cursor = LEAD;
for (const s of STEPS) {
  const typeAt = cursor;
  const okAt = typeAt + s.sql.length * TYPE + OK;
  const syncAt = okAt + SYNC;
  const applyAt = syncAt + APPLY;
  TIMELINE.push({ ...s, typeAt, okAt, syncAt, applyAt });
  cursor = applyAt + HOLD;
}
const TOTAL = cursor - HOLD + REST;

const REDUCED = '(prefers-reduced-motion: reduce)';
const subscribeReduced = (cb: () => void) => {
  const mq = window.matchMedia(REDUCED);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};

/** Everything on screen is a pure function of the clock, so pausing is just not advancing it. */
function frame(t: number, initial: HeroRow[]) {
  let rows = initial;
  const leaving: string[] = [];
  let syncing = false;
  for (const s of TIMELINE) {
    if (t >= s.syncAt && t < s.applyAt) syncing = true;
    if (t < s.applyAt) continue;
    const before = rows;
    rows = s.apply(rows);
    if (t < s.applyAt + LEAVE) {
      for (const r of before) if (r.active && !rows.some((n) => n.id === r.id && n.active)) leaving.push(r.id);
    }
  }
  // Keep cards in table order; a leaving card stays where it was.
  const order = [...initial.map((r) => r.id), 'delta'];
  const shown = order.filter((id) => rows.some((r) => r.id === id && r.active) || leaving.includes(id));
  return { rows, shown, leaving, syncing };
}

/**
 * The landing hero: SQL typed into the example's customers table, and the resources Lynq creates
 * or removes for it on the next sync. Plays by itself; pauses on hover, focus, off-screen or with
 * the button. Reduced motion shows the finished session without animation.
 */
export function HeroSql({ rows: initial, formName, syncInterval, filesHref }: {
  rows: HeroRow[]; formName: string; syncInterval: string; filesHref: string;
}) {
  const reduced = useSyncExternalStore(subscribeReduced, () => window.matchMedia(REDUCED).matches, () => true);
  const [t, setT] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [visible, setVisible] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const term = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const playing = !reduced && !stopped && !hovered && visible;
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(now - last, 100); // a background tab must not skip ahead
      last = now;
      setT((v) => (v + dt) % TOTAL);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const clock = reduced ? TOTAL - REST : t;

  // Like a real terminal: start at the top, keep the newest line in view once it overflows.
  useEffect(() => {
    const el = term.current;
    if (el) el.scrollTop = el.scrollHeight;
  });
  const { shown, leaving, syncing } = frame(clock, initial);

  return (
    <div
      ref={root}
      className="rounded-xl border border-lynq-border bg-lynq-surface"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="flex items-center justify-between border-b border-lynq-border px-4 py-2.5">
        <span className="font-mono text-xs text-lynq-muted">
          mysql <span className="text-kind-row">customers</span> → <span className="text-lynq-primary">cluster</span>
        </span>
        <button
          type="button"
          onClick={() => setStopped((s) => !s)}
          hidden={reduced}
          className="font-mono text-xs text-lynq-muted hover:text-lynq-fg"
          aria-label={stopped ? 'Play the animation' : 'Pause the animation'}
        >
          {stopped ? '▶' : '❚❚'}
        </button>
      </div>

      <div
        role="img"
        aria-label={`Animation: SQL statements change the customers table, and on its next sync Lynq creates or removes each customer's ${formName} Deployment and Service.`}
        className="grid sm:grid-cols-[1.35fr_1fr]"
      >
        {/* terminal */}
        <div aria-hidden ref={term} className="h-[320px] overflow-hidden border-lynq-border p-4 font-mono text-[13px] leading-relaxed sm:border-r">
          {TIMELINE.filter((s) => clock >= s.typeAt).map((s) => {
            const typed = Math.min(s.sql.length, Math.floor((clock - s.typeAt) / TYPE));
            const done = clock >= s.okAt;
            return (
              <div key={s.sql} className="mb-3">
                <div className="text-lynq-muted">{s.comment}</div>
                <div className="break-words">
                  <span className="text-lynq-primary">mysql&gt; </span>
                  {s.sql.slice(0, typed)}
                  {!done && <span className="ml-px inline-block h-[1.05em] w-[0.55em] translate-y-[0.15em] animate-pulse bg-lynq-fg" />}
                </div>
                {done && <div className="hero-fade text-status-ready">Query OK, 1 row affected</div>}
              </div>
            );
          })}
        </div>

        {/* cluster */}
        <div aria-hidden className="border-t border-lynq-border p-4 sm:border-t-0">
          <div className="mb-3 flex items-center justify-between">
            <span className="font-mono text-xs uppercase tracking-widest text-lynq-primary">cluster</span>
            <span className={`font-mono text-xs transition-opacity duration-300 ${syncing ? 'text-kind-hub opacity-100' : 'opacity-0'}`}>
              <span className="mr-1 inline-block animate-spin">↻</span>LynqHub sync
            </span>
          </div>
          <ul className="flex flex-col gap-2">
            {shown.map((id) => {
              const out = leaving.includes(id);
              return (
                // The pop-in animation and the fade-out transition sit on separate elements: a filled
                // animation would pin opacity and transform and swallow the fade.
                <li key={id} className="hero-pop">
                  <div
                    className={`rounded-lg border px-3 py-2 transition-all duration-700 ${
                      out ? 'scale-95 border-dashed border-lynq-border opacity-0' : 'border-lynq-primary bg-lynq-accent'
                    }`}
                  >
                  <span className="font-mono text-sm font-semibold">{`${id}-${formName}`}</span>
                  <span className="mt-1.5 flex gap-1.5">
                    {['Deployment', 'Service'].map((k) => (
                      <span key={k} className="rounded bg-lynq-primary px-1.5 py-0.5 font-mono text-[11px] text-[var(--lynq-primary-foreground)]">
                        {k}
                      </span>
                    ))}
                  </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      <p className="flex flex-wrap items-center justify-between gap-2 border-t border-lynq-border px-4 py-2.5 text-xs text-lynq-muted">
        <span>Changes land on the hub&apos;s next sync (every {syncInterval} here).</span>
        <a href={filesHref} className="font-medium text-lynq-primary hover:underline">
          See the files →
        </a>
      </p>
    </div>
  );
}
