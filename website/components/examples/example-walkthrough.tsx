'use client';

import { useT } from '@/components/i18n/locale';
import { ChevronLeft, ChevronRight, CircleDot, Database } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type ReactNode } from 'react';
import { StorageLayer } from '@/components/repl/cluster-layers';
import { logicalNodeKey, planObjectKey, RenderedOverview } from '@/components/repl/cluster-overview';
import { layoutNodeColumns, layoutResources } from '@/components/repl/topology-layout';
import type { TopologyEdge } from '@/components/repl/topology-canvas';
import type { RenderedNode } from '@/lib/lynq-engine';
import styles from './example-walkthrough.module.css';

type ExampleCue = { lines: string[] } & (
  { anchor: 'input:hub' | 'input:mysql' | 'plan:outcome'; item?: string } | { node: string; resource?: string }
);

export type ExampleStep = {
  id: string;
  title: string;
  nodes: RenderedNode[];
  hubs: string[];
  forms: string[];
  tables: string[];
  schema?: { table: string; columns: { name: string; type: string; primary: boolean }[] };
  focus?: { node: string; resource: string };
  detail?: { label: string; value: string };
  cue?: ExampleCue;
  selector?: { node: string; service: string; deployment: string; color: string };
};

export function ExampleStage({ id }: { id: string }) {
  return <span id={id} data-example-stage="" aria-hidden="true" className={styles.marker} />;
}

const inputEdges: TopologyEdge[] = [
  { from: 'input:mysql', to: 'input:hub', kind: 'input', direction: 'horizontal' },
  { from: 'input:hub', to: 'render:lynq', kind: 'input' },
  { from: 'input:form', to: 'render:lynq', kind: 'render' },
];

function SelectorCue({ children }: { children: ReactNode }) {
  return <span className={styles.selectorCue} data-selector-cue="">
    <CircleDot size={10} aria-hidden />{children}
  </span>;
}

function StageCue({ lines, reserve = 0 }: { lines?: string[]; reserve?: number }) {
  return (
    <span className={styles.cueSlot} style={{ minHeight: `${reserve * 0.75}rem` }} aria-hidden={lines ? undefined : true}>
      {lines && <span className={styles.cue} data-stage-cue="">
        {lines.map((line) => <span key={line}>{line}</span>)}
      </span>}
    </span>
  );
}

function DatabaseSchema({ schema, highlightKey }: { schema: NonNullable<ExampleStep['schema']>; highlightKey: boolean }) {
  const t = useT();
  return (
    <div className={styles.schema} role="region" aria-label={t('Database schema')} tabIndex={0}
      data-topology-static="" data-scene-key="schema" data-scene-reflow="fade">
      <table>
        <caption>{t('External MySQL')} <code>{schema.table}</code></caption>
        <thead><tr><th scope="col">{t('Column')}</th><th scope="col">{t('Type')}</th><th scope="col">{t('Key')}</th></tr></thead>
        <tbody>
          {schema.columns.map(({ name, type, primary }) => (
            <tr key={name} data-walkthrough-key={highlightKey && primary ? '' : undefined}>
              <th scope="row"><code>{name}</code></th>
              <td><code>{type}</code></td>
              <td>{primary && <abbr title={t('Primary key')} aria-label={t('Primary key')}>PK</abbr>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Controls({ step, rows, selected, cueAnchor, cueSlots, onSelect }: {
  step: ExampleStep;
  rows: number;
  selected?: string;
  cueAnchor?: string;
  cueSlots: ReadonlyMap<string, number>;
  onSelect: (target: string) => void;
}) {
  const t = useT();
  const selectControl = (target: string) => ({
    'data-topology-anchor': target,
    'data-scene-fade': true,
    'aria-pressed': selected === target,
    onClick: () => onSelect(target),
    onFocus: (event: FocusEvent<HTMLButtonElement>) => {
      if (event.currentTarget.matches(':focus-visible')) onSelect(target);
    },
  });
  const currentCue = step.cue && 'anchor' in step.cue ? step.cue : undefined;
  const cue = (target: string) => cueSlots.has(target) && <StageCue reserve={1} lines={cueAnchor === target ? currentCue?.lines : undefined} />;
  return (
    <>
      <div className={styles.inputGrid} style={{ '--control-rows': rows } as CSSProperties}>
        <section aria-label={t('External MySQL')} className={styles.sourceGroup}>
          <button type="button" {...selectControl('input:mysql')} className={styles.inputCard}>
            <strong><Database size={12} aria-hidden />{t('External MySQL')}</strong>
            <span>{t('Source tables')}</span>
            {step.tables.map((table) => currentCue?.item === table ? (
              <span className={styles.sourceTable} key={table}>
                <code title={table}>{table}</code>
                {cue('input:mysql')}
              </span>
            ) : <code key={table} title={table}>{table}</code>)}
            {!currentCue?.item && cue('input:mysql')}
          </button>
        </section>
        <section aria-label={t('Lynq configuration')} className={styles.configuration}>
          <h3 data-topology-obstacle="configuration-heading">{t('Lynq configuration')}</h3>
          <div className={styles.configurationGrid}>
            <button type="button" {...selectControl('input:hub')} className={styles.inputCard}>
              <strong>LynqHub</strong>
              <span>{t('Reads & maps rows')}</span>
              {step.hubs.map((hub) => <code key={hub}>{hub}</code>)}
              {cue('input:hub')}
            </button>
            <button type="button" {...selectControl('input:form')} className={styles.inputCard}>
              <strong>LynqForm</strong>
              <span>{t('Resource blueprint')}</span>
              {step.forms.map((form) => <code key={form}>{form}</code>)}
            </button>
          </div>
        </section>
      </div>
      <button type="button" {...selectControl('render:lynq')} className={styles.renderer}>
        <strong>Lynq</strong>
      </button>
    </>
  );
}

function stageCueAnchor({ cue, nodes }: ExampleStep) {
  if (!cue) return;
  if ('anchor' in cue) return cue.anchor;
  const node = nodes.find(({ name }) => name === cue.node);
  if (!node) return;
  const resource = node.objects.find(({ id }) => id === cue.resource);
  return resource ? planObjectKey(node, resource) : logicalNodeKey(node);
}

export function ExampleWalkthrough({ steps, children }: { steps: ExampleStep[]; children: ReactNode }) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const prose = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [current, setActive] = useState<number>();
  const active = current ?? 0;
  const [inspected, setInspected] = useState<{ id: string; anchor: string }>();
  const step = steps[active];
  const lynqConfigured = step.hubs.length > 0;
  const focusedNode = step.nodes.find((node) => node.name === step.focus?.node);
  const focusedResource = focusedNode?.objects.find((resource) => resource.id === step.focus?.resource);
  const cueAnchor = stageCueAnchor(step);
  const anchor = inspected?.id === step.id ? inspected.anchor :
    focusedNode && focusedResource ? planObjectKey(focusedNode, focusedResource) : undefined;
  const primaryGroup = focusedNode ?? step.nodes[0];
  const selectedNode = step.nodes.find((node) => logicalNodeKey(node) === anchor);
  const selectedResource = step.nodes.flatMap((node) => node.objects.filter((resource) => planObjectKey(node, resource) === anchor))[0];
  const selectedInput = anchor === 'input:mysql' ? { label: 'MySQL tables', names: step.tables }
    : anchor === 'input:hub' ? { label: 'LynqHub', names: step.hubs }
    : anchor === 'input:form' ? { label: 'LynqForm', names: step.forms } : undefined;
  const selector = useMemo(() => {
    const relation = step.selector;
    if (!relation) return;
    const node = step.nodes.find(({ name }) => name === relation.node);
    const service = node?.objects.find(({ id }) => id === relation.service);
    const deployment = node?.objects.find(({ id }) => id === relation.deployment);
    if (!node || !service || !deployment) return;
    const serviceKey = planObjectKey(node, service);
    const deploymentKey = planObjectKey(node, deployment);
    const color = relation.color.charAt(0).toUpperCase() + relation.color.slice(1);
    return {
      frameTogether: [serviceKey, deploymentKey],
      cues: new Map([
        [serviceKey, { label: t('Shared Service'), content: <SelectorCue>{t('Selects {color}', { color })}</SelectorCue> }],
        [deploymentKey, { content: <SelectorCue>{t('Pod label match')}</SelectorCue> }],
      ]),
    };
  }, [step, t]);
  const { nodeColumns, resourceGrids, controlRows, cueSlots } = useMemo(() => {
    const slots = new Map<string, RenderedNode['objects'][]>();
    for (const stage of steps) for (const node of stage.nodes) {
      const key = logicalNodeKey(node);
      const resources = slots.get(key) ?? [];
      resources.push(node.objects);
      slots.set(key, resources);
    }
    const resourceGrids = new Map(Array.from(slots, ([key, stages]) => [key, layoutResources(stages, slots.size === 1 ? 2 : 1)]));
    const cueSlots = new Map<string, number>();
    for (const stage of steps) {
      const key = stageCueAnchor(stage);
      if (!key || !stage.cue) continue;
      const lines = stage.cue.lines.length;
      const reserve = lines === 2 && stage.cue.lines.some((line) => line.length > 20) ? 3 : lines;
      cueSlots.set(key, Math.max(cueSlots.get(key) ?? 0, reserve));
    }
    return {
      nodeColumns: layoutNodeColumns(resourceGrids),
      resourceGrids,
      controlRows: Math.max(1, ...steps.map((stage) => Math.max(stage.forms.length, stage.hubs.length, stage.tables.length))),
      cueSlots,
    };
  }, [steps]);
  const resourceCues = new Map(selector?.cues);
  const nodeCues = new Map<string, ReactNode>();
  for (const [key, reserve] of cueSlots) {
    const lines = key === cueAnchor ? step.cue?.lines : undefined;
    if (key.startsWith('render:')) resourceCues.set(key, { content: <StageCue lines={lines} reserve={reserve} /> });
    if (key.startsWith('lynqnode:')) nodeCues.set(key, <StageCue lines={lines} reserve={reserve} />);
  }
  const outcome = cueAnchor === 'plan:outcome' && (
    <div data-topology-anchor={cueAnchor} data-scene-fade="" className={styles.outcome}>
      <StageCue lines={step.cue?.lines} />
    </div>
  );

  useLayoutEffect(() => {
    const content = prose.current;
    const aside = panel.current;
    const layout = root.current;
    if (!content || !aside || !layout) return;
    const markers = Array.from(content.querySelectorAll<HTMLElement>('[data-example-stage]'));
    let frame = 0;
    const measure = () => {
      const stickyTop = parseFloat(getComputedStyle(aside).top) || 0;
      const mobile = getComputedStyle(layout).getPropertyValue('--walkthrough-inline').trim() === '1';
      const readingLine = stickyTop + (mobile ? aside.offsetHeight : 0) + 32;
      layout.style.setProperty('--stage-offset', `${readingLine - 10}px`);
      return readingLine;
    };
    const update = () => {
      frame = 0;
      const readingLine = measure();
      const current = markers.findLastIndex((marker) => marker.getBoundingClientRect().top <= readingLine);
      setActive(Math.max(0, current));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(content);
    resize.observe(aside);
    const events = new AbortController();
    const options = { passive: true, signal: events.signal };
    window.addEventListener('scroll', schedule, options);
    window.addEventListener('resize', schedule, options);
    window.addEventListener('pageshow', schedule, options);
    // The browser can locate a fragment before the measured mobile panel height is known.
    measure();
    const initial = document.getElementById(window.location.hash.slice(1));
    if (initial && content.contains(initial)) initial.scrollIntoView({ behavior: 'instant' });
    update();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      events.abort();
    };
  }, []);

  const select = (target: string) => setInspected({ id: step.id, anchor: target });
  const previous = steps[active - 1];
  const next = steps[active + 1];
  return (
    <div ref={root} className={styles.layout}>
      <div ref={prose} className={styles.prose}>{children}</div>
      <aside ref={panel} className={styles.panel} aria-label={t('Example topology')} data-example-step={step.id}>
        <div className={styles.header}>
          <div className="min-w-0">
            <p className="text-xs text-lynq-muted">{t('Walkthrough')} · {active + 1} / {steps.length}</p>
            <p className="text-sm font-semibold leading-tight" aria-live="polite" aria-atomic="true">
              <span data-example-stage-title="">{step.title}</span>
              {step.cue && <span className="sr-only">. {'item' in step.cue && step.cue.item && `${step.cue.item}. `}{step.cue.lines.join('. ')}</span>}
            </p>
          </div>
          <nav aria-label={t('Example steps')} className="flex shrink-0 gap-1">
            <a className={styles.stepControl} href={previous ? `#${previous.id}` : undefined} aria-disabled={!previous} aria-label={t('Previous step')}><ChevronLeft size={16} aria-hidden /></a>
            <a className={styles.stepControl} href={next ? `#${next.id}` : undefined} aria-disabled={!next} aria-label={t('Next step')}><ChevronRight size={16} aria-hidden /></a>
          </nav>
        </div>
        <RenderedOverview nodes={step.nodes} anchor={anchor}
          walkthrough={{ id: current === undefined ? undefined : step.id, started: lynqConfigured, nodeColumns, resourceGrids,
            inputEdges: lynqConfigured ? inputEdges : [],
            focus: cueAnchor ?? (focusedNode && focusedResource ? planObjectKey(focusedNode, focusedResource) : primaryGroup && logicalNodeKey(primaryGroup)),
            frameTogether: selector?.frameTogether ?? (outcome && primaryGroup ? [logicalNodeKey(primaryGroup)] : undefined),
            resourceCues,
            nodeCues,
            outcome,
            intro: step.schema ? <DatabaseSchema schema={step.schema} highlightKey={cueSlots.size > 0} /> : !lynqConfigured && (
              <p className={styles.empty}>{t('No database table or Kubernetes resources yet.')}</p>
            ),
          }}
          onSelect={(node, target) => select(target ?? logicalNodeKey(node))}
          desired={lynqConfigured && <Controls step={step} rows={controlRows} selected={anchor} cueAnchor={cueAnchor} cueSlots={cueSlots} onSelect={select} />}
          storage={<StorageLayer nodes={step.nodes} highlighted={selectedNode?.name} scene
            onSelect={(name) => {
              const node = step.nodes.find((item) => item.name === name);
              if (node) select(logicalNodeKey(node));
            }} />}
        />
        <div className={styles.detail}>
          {selectedInput ? <>
            <span>{selectedInput.label}</span><code tabIndex={0} className={styles.inputNames}>{selectedInput.names.join(', ')}</code>
          </> : step.detail && selectedResource === focusedResource ? <>
            <span>{step.detail.label}</span>
            <code className={styles.detailValue} key={step.detail.value} title={step.detail.value}>{step.detail.value}</code>
          </> : selectedResource && anchor !== cueAnchor ? <>
            <span>{selectedResource.kind}</span>
            <code title={selectedResource.name}>{selectedResource.namespace ? `${selectedResource.namespace}/` : ''}{selectedResource.name}</code>
          </> : selectedNode ? <>
            <span>LynqNode</span><code>{selectedNode.namespace}/{selectedNode.name}</code>
          </> : step.schema ? <span>{t('Next, connect Lynq to MySQL.')}</span> : null}
        </div>
      </aside>
    </div>
  );
}
