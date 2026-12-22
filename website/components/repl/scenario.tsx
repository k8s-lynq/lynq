'use client';

import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Rich } from '@/components/i18n/rich';
import { fmt, type Locale } from '@/lib/i18n/config';
import type { PlaygroundMessages } from '@/lib/i18n/playground/en';
import type { WorkbenchMessages } from '@/lib/i18n/playground/workbench';
import type { RenderedNode } from '@/lib/lynq-engine';
import type { Files, Row, Schema, View } from '@/lib/sim/customers';
import { isActive } from '@/lib/sim/customers';
import type { Dataset, FormPreset, ReplActivity, ReplHandle, TableSnapshot } from './use-session';
import { Workspace } from './workspace';
import { WorkbenchLanguage, workbenchText } from './workbench-i18n';

const CONFIGMAP = `  configMaps:
    - id: settings
      nameTemplate: "{{ .uid }}-settings"
      spec:
        apiVersion: v1
        kind: ConfigMap
        data:
          plan: "{{ .plan }}"
`;

interface Session {
  view: View;
  previousView?: View;
  commands: string[];
  openedCustomers: ReadonlySet<string>;
}

const ran = (s: Session, re: RegExp) => s.commands.some((c) => re.test(c));
const node = (s: Session, name: string) => s.view.nodes.find((n) => n.name === name);
const healthy = (n: RenderedNode) => !n.error && n.objects.every((o) => !o.error && !o.skippedFor);
const hasSettings = (n: RenderedNode) => n.objects.some((o) => o.kind === 'ConfigMap' && !o.error);
const betaRow = (rows: Row[], uid: string) => rows.find((row) => row[uid] === 'beta');
const hasBetaNode = (view?: View) => view?.nodes.some((n) => n.uid === 'beta') ?? false;

interface Step {
  title: string;
  body: ReactNode;
  run?: string[];
  /** Buttons that act on the terminal; `run` receives its handle at click time. */
  actions?: { label: string; run: (h: ReplHandle) => void }[];
  snippet?: string;
  done: (s: Session) => boolean;
  hint: string;
}

/**
 * Lynq in the browser, as a guided scenario: each step says what to type (or runs it for you),
 * and checks itself from the session's state. The terminal stays free for anything else.
 */
export function Scenario({
  messages,
  title,
  intro,
  actions,
  workbench,
  ...props
}: {
  schema: Schema;
  seed: Row[];
  prerendered: Record<string, RenderedNode>;
  files: Files;
  syncInterval: string;
  messages: Pick<PlaygroundMessages, 'scenario' | 'repl' | 'workspace' | 'topology' | 'tour' | 'sample'>;
  workbench?: WorkbenchMessages;
  title: string;
  /** Shown above the steps: what this page is. */
  intro?: ReactNode;
  actions?: ReactNode;
  presets?: FormPreset[];
  locale?: Locale;
  rowsSql?: string;
  datasets?: Dataset[];
  snapshot?: TableSnapshot;
}) {
  const t = messages.scenario;
  const tx = t.steps;
  const ui = workbenchText(workbench);
  const repl = useRef<ReplHandle>(null);

  // Commands accumulate in a ref: a command and its sync can arrive before a re-render.
  const commands = useRef<string[]>([]);
  const previousView = useRef<View>(undefined);
  const openedCustomers = useRef(new Set<string>());
  const onAppOpened = useCallback((customer: string) => { openedCustomers.current.add(customer); }, []);
  // The LynqNodes that exist now, broken ones first: commands that name a node use one of these,
  // so they work after a row was switched off or the LynqForm (and with it every name) changed.
  const [liveNodes, setLiveNodes] = useState<string[]>([]);
  const [view, setView] = useState<View>();
  const [at, setAt] = useState(0);
  const [copied, setCopied] = useState(false);
  const { schema } = props;
  const browserExercise = !!props.rowsSql;
  const table = view?.mapping.table ?? schema.table;
  const beta = betaRow(view?.rows ?? props.seed, view?.mapping.uid ?? 'id');
  const betaActive = beta && isActive(beta[view?.mapping.activate ?? schema.activeColumn]);
  const betaState = browserExercise && !view?.catalog ? '' : ui(beta ? betaActive ?
    'The beta row is active.' : 'The beta row is inactive.' : 'The current source has no beta row.');
  const customersExample = table === schema.table && (!view || view.mapping.uid === 'id' && view.mapping.activate === schema.activeColumn);
  const target = liveNodes[0] ?? `acme-${schema.formName}`;

  const steps: Step[] = [
    {
      title: browserExercise ? ui('Inspect the database') : tx.table.title,
      body: browserExercise ? <p>{ui('The current source is {table}. Select a row to see its workload.', { table })} {betaState}</p> :
        <p><Rich text={tx.table.body} vars={{ table: schema.table }} /></p>,
      run: [`SELECT * FROM ${table === schema.table ? table : `"${table.replaceAll('"', '""')}"`};`, 'kubectl get lynqnodes'],
      done: (s) => ran(s, /^select\b/i) && ran(s, /^kubectl get (lynqnodes?|ln)\b/),
      hint: browserExercise ? ui('Run both commands to compare the database rows and LynqNodes.') : tx.table.hint,
    },
    {
      title: tx.activate.title,
      body: <p>{!browserExercise || customersExample && beta && !betaActive ? <Rich text={tx.activate.body} /> : betaState}</p>,
      run: customersExample && beta && !betaActive ? ["UPDATE customers SET active = TRUE WHERE id = 'beta';", 'kubectl get lynqnodes'] : ['kubectl get lynqnodes'],
      done: (s) => {
        const row = betaRow(s.view.rows, s.view.mapping.uid);
        return !!row && isActive(row[s.view.mapping.activate]) && (browserExercise || hasBetaNode(s.view));
      },
      hint: !browserExercise || customersExample && beta && !betaActive ? tx.activate.hint : betaState,
    },
    browserExercise ? {
      title: ui('Open a customer app, then deactivate it'),
      body: <p>{customersExample && beta ? ui('Select beta. When its Service is ready, open the app and check the HTTP response. Then deactivate beta.') : betaState}</p>,
      run: customersExample && beta ? ["UPDATE customers SET active = FALSE WHERE id = 'beta';", 'kubectl get pods,deployments,services'] : ['kubectl get pods,deployments,services'],
      done: (s) => s.openedCustomers.has('beta') && !node(s, `beta-${schema.formName}`),
      hint: ui('Deactivating beta removes its endpoint. Other customers keep theirs.'),
    } : {
      title: tx.deactivate.title,
      body: <p>{beta ? <Rich text={tx.deactivate.body} /> : betaState}</p>,
      run: customersExample && beta ? ["UPDATE customers SET active = FALSE WHERE id = 'beta';", 'kubectl get lynqnodes'] : ['kubectl get lynqnodes'],
      done: (s) => {
        const row = betaRow(s.view.rows, s.view.mapping.uid);
        return !hasBetaNode(s.view) && (!row || (!isActive(row[s.view.mapping.activate]) && hasBetaNode(s.previousView)));
      },
      hint: beta ? tx.deactivate.hint : betaState,
    },
    {
      title: tx.insert.title,
      body: <p><Rich text={tx.insert.body} /></p>,
      run: customersExample ? ["INSERT INTO customers (id, plan, image) VALUES ('zeta', 'pro', 'nginx:1.28');", `kubectl get deployment zeta-${schema.formName} -o yaml`] : undefined,
      done: (s) => !!node(s, `zeta-${schema.formName}`),
      hint: tx.insert.hint,
    },
    {
      title: tx.form.title,
      body: <p><Rich text={tx.form.body} /></p>,
      snippet: CONFIGMAP,
      actions: [
        { label: tx.form.open, run: (h) => h.edit('lynqform.yaml') },
        { label: tx.form.addForMe, run: (h) => h.change('lynqform.yaml', (txt) => (txt.includes('id: settings') ? txt : `${txt.trimEnd()}\n${CONFIGMAP}`)) },
      ],
      run: ['kubectl apply -f lynqform.yaml', 'kubectl get configmaps'],
      done: (s) => s.view.nodes.length > 0 && s.view.nodes.every(hasSettings),
      hint: tx.form.hint,
    },
    {
      title: tx.break.title,
      body: <p><Rich text={tx.break.body} /></p>,
      // Every preset reads .plan; renaming its first use breaks any of them.
      actions: [{ label: tx.break.changeForMe, run: (h) => h.change('lynqform.yaml', (txt) => txt.replace('.plan', '.tier')) }],
      run: ['kubectl apply -f lynqform.yaml', `kubectl describe lynqnode ${target}`],
      done: (s) => s.view.nodes.some((n) => !healthy(n)) && ran(s, /^kubectl describe/),
      hint: tx.break.hint,
    },
    {
      title: tx.fix.title,
      body: <p><Rich text={tx.fix.body} /></p>,
      actions: [{ label: tx.fix.fixForMe, run: (h) => h.change('lynqform.yaml', (txt) => txt.replaceAll('.tier', '.plan')) }],
      run: ['kubectl apply -f lynqform.yaml', 'kubectl get lynqnodes'],
      done: (s) =>
        s.previousView?.renderedForm !== s.view.renderedForm &&
        !!s.previousView?.nodes.some((n) => n.form === s.view.names.formName && !healthy(n)) &&
        s.view.nodes.length > 0 &&
        s.view.nodes.every((n) => healthy(n) && n.form === s.view.names.formName),
      hint: tx.fix.hint,
    },
    {
      title: tx.blueprints.title,
      body: <p><Rich text={tx.blueprints.body} /></p>,
      actions: [{ label: tx.blueprints.switchForMe, run: (h) => h.preset?.('database') }],
      run: ['kubectl get lynqnodes', 'kubectl get lynqforms'],
      done: (s) => s.view.nodes.length > 0 && s.view.nodes.every((n) => n.form !== schema.formName),
      hint: tx.blueprints.hint,
    },
  ];

  // A step stays done once its check passed, even if a later step changes the state again.
  const [completed, setCompleted] = useState<Set<number>>(new Set());
  const onActivity = (a: ReplActivity) => {
    if (a.command?.trim().toLowerCase() === 'reset') {
      commands.current = [];
      previousView.current = undefined;
      openedCustomers.current.clear();
      setCompleted(new Set());
      setAt(0);
    }
    const bad = (n: RenderedNode) => !!n.error || n.objects.some((o) => o.error || o.skippedFor);
    setLiveNodes([...a.view.nodes].sort((x, y) => Number(bad(y)) - Number(bad(x)) || x.name.localeCompare(y.name)).map((n) => n.name));
    if (a.command) commands.current.push(a.command);
    const next: Session = { view: a.view, previousView: previousView.current, commands: [...commands.current], openedCustomers: new Set(openedCustomers.current) };
    previousView.current = a.view;
    setCompleted((c) => {
      const add = steps.flatMap((st, i) => (!c.has(i) && st.done(next) ? [i] : []));
      return add.length ? new Set([...c, ...add]) : c;
    });
  };

  const allDone = completed.size === steps.length;
  const step = steps[Math.min(at, steps.length - 1)];
  const isDone = (i: number) => completed.has(i);

  const guide = (
    <div className="flex flex-col gap-4 p-5">
      {intro && <div className="text-xs leading-relaxed text-lynq-muted [&_code]:text-lynq-fg">{intro}</div>}
        <ol className="flex gap-1.5" aria-label={t.stepsLabel}>
          {steps.map((s, i) => (
            <li key={s.title} className="flex-1">
              <button
                type="button"
                onClick={() => setAt(i)}
                aria-label={`${fmt(t.stepLabel, { n: i + 1, title: s.title })}${isDone(i) ? ` ${t.doneSuffix}` : ''}`}
                aria-current={i === at ? 'step' : undefined}
                className={`block h-1.5 w-full rounded-full ${isDone(i) ? 'bg-status-ready' : i === at ? 'bg-lynq-primary' : 'bg-lynq-border'}`}
              />
            </li>
          ))}
        </ol>

        <div>
          <p className="font-mono text-xs text-lynq-muted">
            {fmt(t.stepOf, { n: at + 1, total: steps.length })}
          </p>
          <h2 className="mt-1 text-lg font-semibold">
            {step.title} {isDone(at) && <span className="text-status-ready" aria-label={t.doneSuffix}>✓</span>}
          </h2>
          <div className="mt-2 flex flex-col gap-2 text-sm text-lynq-muted [&_code]:text-lynq-fg">{step.body}</div>
        </div>

        {step.snippet && (
          <div className="relative">
            <pre className="overflow-x-auto rounded-lg border border-lynq-border bg-lynq-surface-muted p-3 font-mono text-xs">{step.snippet}</pre>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(step.snippet!).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
              className="absolute top-2 right-2 rounded border border-lynq-border bg-lynq-surface px-2 py-0.5 text-[11px]"
            >
              {copied ? t.copied : t.copy}
            </button>
          </div>
        )}

        {step.actions && (
          <div className="flex flex-wrap gap-2">
            {step.actions.map((a) => (
              <button key={a.label} type="button" onClick={() => repl.current && a.run(repl.current)} className="rounded-full border border-lynq-border px-3 py-1.5 text-xs font-medium hover:border-lynq-primary">
                {a.label}
              </button>
            ))}
          </div>
        )}

        {step.run && (
          <ul className="flex flex-col gap-2">
            {step.run.map((cmd) => (
              <li key={cmd}>
                <button
                  type="button"
                  onClick={() => void repl.current?.type(cmd)}
                  className="group flex w-full items-start gap-2 rounded-lg border border-lynq-border px-3 py-2 text-left font-mono text-xs hover:border-lynq-primary"
                  title={t.runTitle}
                >
                  <span aria-hidden className="text-lynq-primary group-hover:translate-x-0.5">
                    ▶
                  </span>
                  <span className="break-all">{cmd}</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <p className={`text-xs ${isDone(at) ? 'text-status-ready' : 'text-lynq-muted'}`}>{isDone(at) ? `${t.done} ` : ''}{step.hint}</p>

        <div className="flex items-center justify-between">
          <button type="button" disabled={at === 0} onClick={() => setAt(at - 1)} className="text-sm text-lynq-muted hover:text-lynq-fg disabled:opacity-40">
            {t.back}
          </button>
          {at < steps.length - 1 ? (
            <button
              type="button"
              onClick={() => setAt(at + 1)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium ${isDone(at) ? 'bg-lynq-primary text-[var(--lynq-primary-foreground)]' : 'border border-lynq-border hover:border-lynq-primary'}`}
            >
              {isDone(at) ? t.next : t.skip}
            </button>
          ) : (
            <span className={`text-sm font-medium ${allDone ? 'text-status-ready' : 'text-lynq-muted'}`}>{allDone ? t.complete : t.lastStep}</span>
          )}
        </div>

        {allDone && (
          <div className="rounded-lg border border-status-ready/50 bg-status-ready/10 p-3 text-sm">
            <p className="font-semibold">{t.completeTitle}</p>
            <p className="mt-1 text-lynq-muted">
              <Rich text={t.completeBody} />
            </p>
          </div>
        )}
    </div>
  );

  // A link to a preset lands on the step about presets: the earlier steps are written for the
  // example's own LynqForm.
  const onLinkedPreset = (id: string) => {
    if (id !== 'web') setAt(steps.findIndex((s) => s.title === tx.blueprints.title));
  };

  return (
    <WorkbenchLanguage.Provider value={workbench}>
      <Workspace ref={repl} title={title} guide={guide} actions={actions} onActivity={onActivity} onView={setView} onAppOpened={onAppOpened} onLinkedPreset={onLinkedPreset} messages={messages} {...props} />
    </WorkbenchLanguage.Provider>
  );
}
