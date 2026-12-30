'use client';

import { useT } from '@/components/i18n/locale';
import { localizedProvisioningReason, useWorkbenchText } from './workbench-i18n';
import { Blocks, Box, CircleDot, CircleMinus, GitFork, Network, Server } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import type { RenderedNode, RenderedObject } from '@/lib/lynq-engine';
import { isRenderDegraded } from '@/lib/sim/render-diagnostics';
import type { ResourceGrid } from './topology-layout';
import { TopologyCanvas, type TopologyEdge } from './topology-canvas';
import { CUSTOMER_NAMESPACE, inspectCustomerPlan, type UnprovisionedPlan, type ClusterTopology, type ObservedWorkloads, type CustomerLifecycle, type RuntimeConfigMap, type RuntimeDeployment, type RuntimePod, type RuntimeService } from '@/lib/sim/customer-workloads';
import type { BrowserPlanLimits } from '@/lib/sim/customer-workloads';

export type WorkloadGroup = {
  key: string;
  namespace: string;
  name: string;
  deployments: RuntimeDeployment[];
  configMaps: RuntimeConfigMap[];
  plannedOnly?: Readonly<Record<string, UnprovisionedPlan>>;
  runtimeDependencies?: Readonly<Record<string, readonly string[]>>;
  plan?: RenderedNode;
  blocked?: UnprovisionedPlan;
  lifecycle?: CustomerLifecycle;
  replicasets: ClusterTopology['replicasets'];
  pods: RuntimePod[];
  services: RuntimeService[];
};

export const deploymentKey = (namespace: string, name: string) => `Deployment/${namespace}/${name}`;

export function groupWorkloads(topology: ClusterTopology, desired: RenderedNode[] = [], lifecycle?: ObservedWorkloads['lifecycle'], configurationLimit?: BrowserPlanLimits): WorkloadGroup[] {
  const groups: WorkloadGroup[] = [];
  const owners = new Map<string, WorkloadGroup>();
  const podGroups = new Map<string, WorkloadGroup>();
  const planned = new Map<string, WorkloadGroup>();
  const plannedResources = new Map<string, WorkloadGroup>();

  function add(kind: string, object: { name: string; namespace: string; uid?: string }) {
    const { name, namespace, uid } = object;
    const group: WorkloadGroup = { key: `${kind}/${namespace}/${name}`, name, namespace, deployments: [], configMaps: [], replicasets: [], pods: [], services: [] };
    groups.push(group);
    if (uid) owners.set(uid, group);
    return group;
  }

  for (const node of desired) {
    const { target, blocked } = inspectCustomerPlan(node, configurationLimit);
    const group = add('Deployment', node);
    group.plan = node;
    group.blocked = blocked;
    group.plannedOnly = target?.plannedOnly;
    group.runtimeDependencies = target && Object.fromEntries(target.resources.map(({ id, dependsOn }) => [id, dependsOn]));
    group.lifecycle = node.namespace === CUSTOMER_NAMESPACE ? lifecycle?.[node.name] : undefined;
    if (target || group.lifecycle) {
      planned.set(`${node.namespace}/${node.name}`, group);
      // Keep the previous children grouped during cleanup.
      const source = group.lifecycle?.action === 'delete' ? group.lifecycle.node : node;
      for (const item of source.objects) {
        plannedResources.set(`${item.kind}/${item.namespace}/${item.name}`, group);
      }
    }
  }
  for (const deployment of topology.deployments) {
    const group = planned.get(`${deployment.namespace}/${deployment.lynqNode}`) ??
      plannedResources.get(deploymentKey(deployment.namespace, deployment.name)) ?? add('Deployment', deployment);
    if (deployment.uid) owners.set(deployment.uid, group);
    group.deployments.push(deployment);
  }
  for (const config of topology.configMaps ?? []) {
    const group = planned.get(`${config.namespace}/${config.lynqNode}`) ??
      plannedResources.get(`ConfigMap/${config.namespace}/${config.name}`) ?? add('ConfigMap', config);
    group.configMaps.push(config);
  }
  for (const set of topology.replicasets) {
    const group = (set.owner && owners.get(set.owner)) ||
      planned.get(`${set.namespace}/${set.app}`) || add('ReplicaSet', set);
    if (set.uid) owners.set(set.uid, group);
    group.replicasets.push(set);
  }
  for (const pod of topology.pods) {
    const group = (pod.owner && owners.get(pod.owner)) ||
      planned.get(`${pod.namespace}/${pod.app}`) || add('Pod', pod);
    group.pods.push(pod);
    if (pod.uid) podGroups.set(pod.uid, group);
  }
  for (const service of topology.services) {
    const targets = new Set(service.endpoints.flatMap(({ uid }) => uid && podGroups.has(uid) ? [podGroups.get(uid)!] : []));
    const selectors = Object.entries(service.selector);
    // Use live endpoint identities first. Before endpoints are ready, place the Service beside
    // a Deployment only if its API selector matches that Pod template unambiguously.
    const matching = targets.size || !selectors.length ? [] : groups.filter(({ namespace, deployments }) =>
      namespace === service.namespace && deployments.some((deployment) => selectors.every(([name, value]) => deployment.labels[name] === value)));
    // The supported plan identifies its Service even after its Deployment is deleted.
    const group = planned.get(`${service.namespace}/${service.lynqNode}`) ?? plannedResources.get(`Service/${service.namespace}/${service.name}`) ??
      (targets.size === 1 ? [...targets][0] : matching.length === 1 ? matching[0] : add('Service', service));
    group.services.push(service);
  }
  return groups.sort((left, right) => left.name.localeCompare(right.name));
}

export function workloadPhase(group: WorkloadGroup, apps: ObservedWorkloads['apps']) {
  if (group.lifecycle?.stage === 'failed') return 'Failed';
  if (group.lifecycle?.action === 'delete') return 'Removing';
  if (group.pods.some((pod) => pod.phase === 'Terminating')) return 'Removing';
  if (group.plan && isRenderDegraded(group.plan)) return 'Degraded';
  if (group.blocked) return showUnprovisioned(group) ? 'Not provisioned' : 'Removing';
  if (group.pods.some((pod) => pod.phase === 'Failed')) return 'Failed';
  const app = group.namespace === CUSTOMER_NAMESPACE && (group.deployments.length || group.plan) ? apps[group.name] : undefined;
  if (app) return app.phase[0].toUpperCase() + app.phase.slice(1);
  if (group.plan && !(group.deployments.length || group.configMaps.length)) return 'Pending';
  if (group.deployments.some(({ ready, replicas }) => ready < replicas)) return 'Pending';
  if (group.pods.some(({ ready, total }) => !total || ready < total)) return 'Pending';
  if (group.services.some(({ selector, readyEndpoints }) => Object.keys(selector).length && !readyEndpoints)) return 'Pending';
  return group.pods.length || group.services.some(({ readyEndpoints }) => readyEndpoints > 0) ? 'Ready' : 'Observed';
}

const phaseColor: Record<string, string> = {
  Ready: 'text-lynq-primary', Pending: 'text-kind-hub', Removing: 'text-kind-hub',
  Failed: 'text-status-failed', Degraded: 'text-[color-mix(in_srgb,var(--lynq-status-failed)_72%,var(--lynq-foreground))]', Observed: 'text-lynq-muted', 'Not provisioned': 'text-kind-row',
};

export const anchorKey = (kind: string, object: { name: string; namespace: string; uid?: string }) =>
  `${kind}/${object.namespace}/${object.uid ?? object.name}`;

export const showUnprovisioned = (group: WorkloadGroup) =>
  !!group.blocked && !group.lifecycle && !group.deployments.length && !group.configMaps.length && !group.services.length && !group.pods.length && !group.replicasets.length;

export const planObjectKey = (node: RenderedNode, item: RenderedObject) => `render:${node.namespace}/${node.name}/${item.id}`;

export const logicalNodeKey = (node: RenderedNode) => `lynqnode:${node.namespace}/${node.name}`;

function resourcePlanEdges(node: RenderedNode): TopologyEdge[] {
  return node.objects.flatMap((item): TopologyEdge[] => {
    const to = planObjectKey(node, item);
    const dependencies = new Set(item.dependIds);
    if (item.skippedFor) dependencies.add(item.skippedFor);
    if (!dependencies.size) return [{
      from: logicalNodeKey(node), to, kind: 'render',
    }];
    return node.objects.filter(({ id }) => dependencies.has(id)).map((dependency) => ({
      from: planObjectKey(node, dependency), to, kind: 'render', blocked: item.skippedFor === dependency.id,
    }));
  });
}

function manifestStatus(item: RenderedObject) {
  if (item.skippedFor) return { text: 'Skipped', tone: 'border-dashed border-kind-row/60 bg-kind-row/5 text-[color-mix(in_srgb,var(--lynq-kind-row)_54%,var(--lynq-foreground))]' };
  if (item.error) return { text: 'Render failed', tone: 'border-status-failed/55 bg-status-failed/5 text-[color-mix(in_srgb,var(--lynq-status-failed)_72%,var(--lynq-foreground))]' };
  return undefined;
}

/** A resource that fails to render has no namespace of its own: it is the LynqNode's. */
const liveResource = (group: WorkloadGroup, { kind, name, namespace }: RenderedObject) =>
  (kind === 'Deployment' ? group.deployments : kind === 'Service' ? group.services : kind === 'ConfigMap' ? group.configMaps : [])
    .find((live) => live.name === name && live.namespace === (namespace || group.namespace));

/** The rendered object of a live resource that now fails to render or is skipped: it still runs as last applied. */
const failedPlan = (group: WorkloadGroup, live: { name: string; namespace: string }) =>
  group.plan?.objects.find((item) => manifestStatus(item) && liveResource(group, item) === live);

const liveKey = (group: WorkloadGroup, kind: string, live: { name: string; namespace: string; uid?: string }) => {
  const failed = failedPlan(group, live);
  return failed && group.plan ? planObjectKey(group.plan, failed) : anchorKey(kind, live);
};

export type MapSelection = { group: WorkloadGroup; anchor?: string };
export type RouteSignal = { service: string; pod: string; sequence: number };

const tile = 'relative z-[3] flex min-h-11 min-w-0 flex-col justify-center rounded-md border px-1 py-1 sm:px-1.5 text-left focus-visible:outline-2 focus-visible:outline-lynq-primary';
const band = 'rounded-xl border border-lynq-border bg-lynq-surface-muted/35 px-2.5 pb-2.5';
const grid = 'grid grid-cols-3 gap-x-2.5 gap-y-4';
const pinned = (active: boolean, dim: boolean) => active ? 'ring-1 ring-lynq-primary' : dim ? 'opacity-65 hover:opacity-100 focus-visible:opacity-100' : '';
const activateOnKeyboard = (event: React.FocusEvent<HTMLButtonElement>, activate: () => void) => {
  if (event.currentTarget.matches(':focus-visible')) activate();
};

function LogicalNodeBoundary({ node, selected, phase, lifecycle, reason, renderedOnly, resourceColumns, cue, onSelect, children }: {
  node: RenderedNode;
  selected: boolean;
  phase?: string;
  lifecycle?: CustomerLifecycle;
  reason?: string;
  renderedOnly?: boolean;
  resourceColumns?: number;
  cue?: ReactNode;
  onSelect: () => void;
  children: ReactNode;
}) {
  const ui = useWorkbenchText();
  const phaseId = useId();
  const detail = lifecycle && phase === 'Pending' && lifecycle.stage !== 'observing'
    ? lifecycle.stage === 'planning' ? 'Planned' :
      lifecycle.stage === 'waiting' ? 'Waiting' : lifecycle.action === 'update' ? 'Updating' : 'Applying'
    : phase;
  return (
    <div role="group" aria-label={`LynqNode ${node.namespace}/${node.name}`}
      data-topology-anchor={logicalNodeKey(node)} data-related={selected} data-lifecycle-stage={lifecycle?.stage} data-lifecycle-action={lifecycle?.action} data-lifecycle-resource={lifecycle?.resource}
      data-scene-origin={resourceColumns ? 'render:lynq' : undefined} data-scene-fade={resourceColumns !== undefined || undefined}
      data-rendered-workload={renderedOnly ? node.name : undefined}
      className={`min-w-0 rounded-lg border border-dashed ${phase === 'Degraded' ? 'border-status-failed/65 bg-status-failed/5' : selected ? 'border-kind-form bg-kind-form/10' : 'border-kind-form/55 bg-kind-form/5'} ${phase && !renderedOnly ? 'min-h-[176px]' : ''}`}>
      <button type="button" data-topology-obstacle={resourceColumns && `${logicalNodeKey(node)}/label`} data-workload={phase ? node.name : undefined} data-workload-phase={phase} aria-label={node.name} aria-describedby={phase || cue ? phaseId : undefined} aria-pressed={selected} onClick={onSelect} onFocus={(event) => activateOnKeyboard(event, onSelect)}
        className="relative z-[3] block min-h-11 w-full rounded-t-lg px-2 py-1 text-left hover:bg-kind-form/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lynq-primary"
        title={node.name}>
        <span className="block text-[10px] font-medium text-kind-form">LynqNode</span>
        <span className="block [overflow-wrap:anywhere] font-mono text-[11px] font-semibold">{node.name}</span>
        {phase && <span id={phaseId} className={`flex items-center gap-0.5 text-[10px] ${phaseColor[phase]}`}>
          {reason ? <CircleMinus size={9} aria-hidden className="shrink-0" /> : <CircleDot size={9} aria-hidden />}
          {reason ? <><span aria-hidden="true">{ui('Blocked')}</span><span className="sr-only">{ui(detail ?? '')}. {localizedProvisioningReason(ui, reason)}</span></> : ui(detail ?? '')}
        </span>}
        {cue && <span id={phase ? undefined : phaseId}>{cue}</span>}
      </button>
      <div data-logical-children="" style={resourceColumns ? { gridTemplateColumns: `repeat(${resourceColumns}, minmax(0, 1fr))` } : undefined}
        className={resourceColumns ? 'grid auto-rows-[minmax(44px,auto)] gap-x-6 gap-y-4 px-3 pt-2 pb-3' : 'space-y-4 pt-1 pr-1.5 pb-1.5 pl-5'}>{children}</div>
    </div>
  );
}

export function ClusterOverview({ observed, groups, highlighted, anchor, onSelect, desired, storage, rowSlots = [], routeSignal }: {
  observed: ObservedWorkloads;
  groups: WorkloadGroup[];
  highlighted?: string;
  anchor?: string;
  onSelect: (selection: MapSelection) => void;
  desired?: ReactNode;
  storage?: ReactNode;
  rowSlots?: string[];
  routeSignal?: RouteSignal;
}) {
  const { topology, apps } = observed;
  const ui = useWorkbenchText();
  const primary = groups.filter(({ namespace }) => namespace === CUSTOMER_NAMESPACE);
  const system = groups.filter(({ namespace }) => namespace !== CUSTOMER_NAMESPACE);
  const [remembered, setRemembered] = useState<string[]>([]);
  const requested = rowSlots.length <= 12 ? rowSlots : [];
  const additions = requested.filter((name) => !remembered.includes(name));
  const slotNames = [...remembered];
  for (const name of additions) {
    const vacancy = slotNames.findIndex((old) => !requested.includes(old));
    if (vacancy >= 0) slotNames[vacancy] = name;
    else slotNames.push(name);
  }
  if (additions.length) setRemembered(slotNames);
  const slots = requested.length
    ? [...slotNames.map((name) => primary.find((group) => group.name === name)),
      ...primary.filter(({ name }) => !slotNames.includes(name))] : primary;
  const edges: TopologyEdge[] = [];
  const focus = new Set<string>();
  const focusedGroup = groups.find(({ key }) => key === highlighted);
  const hasPlannedCard = (group: WorkloadGroup, item: RenderedObject) =>
    showUnprovisioned(group) || !!group.plannedOnly?.[item.id] && !liveResource(group, item);

  const groupAnchors = (group: WorkloadGroup) => {
    const plan = group.plan;
    return [
      ...(plan ? [logicalNodeKey(plan)] : []),
      ...(plan ? plan.objects.filter((item) => hasPlannedCard(group, item)).map((item) => planObjectKey(plan, item)) : []),
      ...group.configMaps.map((config) => liveKey(group, 'ConfigMap', config)),
      ...group.deployments.map((deployment) => liveKey(group, 'Deployment', deployment)),
      ...group.services.map((service) => liveKey(group, 'Service', service)),
      ...group.pods.map((pod) => anchorKey('Pod', pod)),
    ];
  };
  const selectedAnchor = anchor ?? (focusedGroup ? groupAnchors(focusedGroup)[0] : undefined);
  const readyCount = primary.filter((group) => workloadPhase(group, apps) === 'Ready').length;
  for (const group of groups) {
    const plan = group.plan;
    const sourceLogicalNode = plan && logicalNodeKey(plan);
    if (plan) {
      const id = logicalNodeKey(plan);
      edges.push({ from: 'render:lynq', to: id, kind: 'render', revision: JSON.stringify(plan.objects.map((item) => item.manifest)) });
      const observedPlan = group.lifecycle?.action === 'delete' ? group.lifecycle.node : plan;
      const keys = new Map<string, string>();
      for (const item of observedPlan.objects) {
        const observed = liveResource(group, item);
        if (observed) keys.set(item.id, liveKey(group, item.kind, observed));
        else if (hasPlannedCard(group, item)) keys.set(item.id, planObjectKey(plan, item));
      }
      for (const item of observedPlan.objects) {
        const to = keys.get(item.id);
        if (!to) continue;
        const dependencies = new Set([...(item.dependIds ?? []), ...(group.runtimeDependencies?.[item.id] ?? [])]);
        if (item.skippedFor) dependencies.add(item.skippedFor);
        for (const dep of dependencies) {
          const from = keys.get(dep);
          if (from) edges.push({ from, to, kind: 'render', blocked: item.skippedFor === dep });
        }
        if (![...dependencies].some((dep) => keys.has(dep))) {
          edges.push({ from: id, to, kind: 'render' });
        }
      }
    }
    for (const deployment of group.deployments) {
      const id = liveKey(group, 'Deployment', deployment);
      for (const pod of group.pods) {
        if (pod.owner && group.replicasets.some((set) => set.uid === pod.owner && set.owner === deployment.uid)) {
          edges.push({ from: id, to: anchorKey('Pod', pod), kind: 'owner', sourceLogicalNode, revision: `${pod.node ?? ''}:${pod.phase}:${pod.ready}` });
        }
      }
    }
    for (const service of group.services) {
      const seen = new Set<string>();
      for (const endpoint of service.endpoints) {
        const pod = topology.pods.find((item) => endpoint.uid && item.uid === endpoint.uid);
        if (!pod || !endpoint.uid || seen.has(endpoint.uid)) continue;
        seen.add(endpoint.uid);
        edges.push({
          from: liveKey(group, 'Service', service), to: anchorKey('Pod', pod), kind: 'route', sourceLogicalNode, revision: endpoint.uid,
          request: routeSignal?.service === service.name && routeSignal.pod === pod.name ? routeSignal.sequence : undefined,
        });
      }
    }
  }
  if (anchor) {
    focus.add(anchor);
    if (focusedGroup?.plan && anchor === logicalNodeKey(focusedGroup.plan)) {
      for (const key of groupAnchors(focusedGroup)) focus.add(key);
    }
    for (const edge of edges) {
      if (edge.from === anchor || edge.to === anchor) {
        focus.add(edge.from);
        focus.add(edge.to);
      }
    }
  } else if (focusedGroup) {
    for (const key of groupAnchors(focusedGroup)) focus.add(key);
    if (edges.some(({ kind, to }) => kind === 'render' && focus.has(to))) focus.add('render:lynq');
  }

  function resource(group: WorkloadGroup, kind: 'ConfigMap' | 'Deployment' | 'Service' | 'Pod', item: RuntimeConfigMap | RuntimeDeployment | RuntimeService | RuntimePod) {
    const id = liveKey(group, kind, item);
    const chosen = focus.has(id);
    const select = () => onSelect({ group, anchor: id });
    const status = kind === 'Deployment' && 'replicas' in item ? ui('{count} ready', { count: `${item.ready}/${item.replicas}` }) :
      kind === 'Service' && 'readyEndpoints' in item ? ui(item.readyEndpoints === 1 ? '1 endpoint' : '{count} endpoints', { count: item.readyEndpoints }) :
        'phase' in item ? `${item.phase} · ${item.ready}/${item.total}` : ui('Applied');
    const active = group.lifecycle?.resource === kind ? group.lifecycle.stage : undefined;
    const failed = failedPlan(group, item);
    const issue = failed && manifestStatus(failed);
    const metric = issue ? ui(issue.text) : active === 'applying' ? ui('Applying') : active === 'deleting' ? ui('Deleting') : kind === 'Service' && 'readyEndpoints' in item ? ui('{count} ready', { count: item.readyEndpoints }) :
      kind === 'Pod' && 'phase' in item ? item.phase === 'Running' ? ui('{count} ready', { count: `${item.ready}/${item.total}` }) : item.phase : status;
    const Icon = kind === 'Deployment' ? Blocks : kind === 'Service' ? Network : Box;
    const variant = kind === 'Deployment' ? 'border-kind-hub/45 bg-lynq-surface text-kind-hub' :
      kind === 'Service' ? 'border-lynq-primary/40 bg-lynq-surface text-lynq-primary' : 'border-lynq-border bg-lynq-surface text-lynq-fg';
    return (
      <button type="button" key={id} data-topology-anchor={id} data-placement={kind === 'Pod' ? item.name : undefined}
        data-related={chosen} aria-label={`${kind} ${item.name}, ${issue || active === 'applying' || active === 'deleting' ? metric : status}`} aria-pressed={chosen}
        onFocus={(event) => activateOnKeyboard(event, select)} onClick={select} title={item.name}
        className={`${tile} ${issue?.tone ?? variant} ${pinned(chosen, focus.size > 0)} ${kind === 'Service' && !group.plan ? 'ml-2 w-[calc(100%_-_0.5rem)]' : 'w-full'}`}>
        <span className="min-w-0 text-[9.5px] font-semibold tracking-tight sm:text-[10px]">{kind === 'Pod' ? `Pod · ${item.name.split('-').at(-1)}` : kind}</span>
        <span className="flex min-w-0 items-center gap-0.5 break-words text-[10px] leading-4 tabular-nums text-lynq-muted">
          <Icon size={10} aria-hidden className="hidden shrink-0 sm:block" />{metric}
        </span>
      </button>
    );
  }

  function unprovisionedResource(group: WorkloadGroup, node: RenderedNode, item: RenderedObject) {
    const id = planObjectKey(node, item);
    const chosen = focus.has(id);
    const select = () => onSelect({ group, anchor: id });
    const issue = manifestStatus(item);
    const limit = group.plannedOnly?.[item.id];
    const status = issue?.text ?? (limit?.blocked ? 'Blocked' : limit ? 'Rendered only' : 'Not provisioned');
    const reason = item.error ?? (limit && localizedProvisioningReason(ui, limit.reason)) ??
      (group.blocked && localizedProvisioningReason(ui, group.blocked.reason));
    return (
      <button key={id} type="button" data-topology-anchor={id} data-provisioning-status="unprovisioned" data-related={chosen}
        aria-label={[`${item.kind} ${item.name || item.id}`, ui(status), reason].filter(Boolean).join(', ')} aria-pressed={chosen} title={reason}
        onFocus={(event) => activateOnKeyboard(event, select)} onClick={select}
        className={`${tile} w-full ${issue?.tone ?? 'border-dashed border-kind-row/55 bg-kind-row/5 text-lynq-muted'} ${pinned(chosen, !!focus.size)}`}>
        <span data-resource-label="" className={`w-full text-[9px] font-semibold tracking-tight sm:text-[10px] ${item.kind === 'Deployment' ? 'whitespace-nowrap' : 'break-words'}`}>{item.kind}</span>
        {(issue || limit) && <span className="text-[9px] leading-tight">{ui(status)}</span>}
      </button>
    );
  }

  function lane(group: WorkloadGroup | undefined, index: number) {
    if (!group) return <span key={`slot-${index}`} aria-hidden />;
    const phase = workloadPhase(group, apps);
    const cards = <>
      {group.configMaps.map((config) => resource(group, 'ConfigMap', config))}
      {group.deployments.map((deployment) => resource(group, 'Deployment', deployment))}
      {group.plan && !group.deployments.length && group.services.length > 0 ? <div aria-hidden className="min-h-11" /> : null}
      {group.services.map((service) => resource(group, 'Service', service))}
    </>;
    if (group.plan) {
      const plan = group.plan;
      const id = logicalNodeKey(plan);
      const { stage, resource: currentResource, action } = group.lifecycle ?? {};
      const empty = !group.deployments.length && !group.services.length && !group.configMaps.length;
      const unprovisioned = showUnprovisioned(group);
      const waiting = stage === 'waiting' ? ui('{resource} waiting', { resource: currentResource ?? '' }) :
        stage === 'applying' && (currentResource === 'Deployment' ? !group.deployments.length : currentResource === 'ConfigMap' ? !group.configMaps.length : !group.services.length) ? ui('Applying {resource}…', { resource: currentResource ?? '' }) :
          empty ? stage === 'planning' ? 'Waiting for apply' : action === 'delete' ? 'Finishing cleanup' : 'Waiting for resources' : '';
      return (
        <LogicalNodeBoundary key={group.key} node={group.plan} phase={phase} lifecycle={group.lifecycle} reason={unprovisioned && phase !== 'Degraded' ? group.blocked?.reason : undefined} selected={focus.has(id) || highlighted === group.key}
          onSelect={() => onSelect({ group, anchor: id })}>
          {!unprovisioned && cards}
          {plan.objects.filter((item) => hasPlannedCard(group, item)).map((item) => unprovisionedResource(group, plan, item))}
          {unprovisioned && !group.plan.objects.length && <p className="text-[10px] text-lynq-muted">{ui('No child manifests')}</p>}
          {!unprovisioned && waiting && <span className="block py-1 text-[10px] text-lynq-muted">{ui(waiting)}</span>}
        </LogicalNodeBoundary>
      );
    }
    const selected = highlighted === group.key;
    const select = () => onSelect({ group });
    return (
      <div key={group.key} className="min-w-0 space-y-3 rounded-lg bg-lynq-surface/50 px-1.5 pb-1.5">
        <button type="button" data-workload={group.name} data-workload-phase={phase} aria-pressed={selected}
          onFocus={(event) => activateOnKeyboard(event, select)} onClick={select} title={group.name}
          className={`${tile} w-full border-lynq-border bg-lynq-surface ${pinned(selected, !!focus.size)}`}>
          <span className="block truncate font-mono text-[11px] font-semibold">{group.name}</span>
          <span className={`flex items-center gap-0.5 text-[10px] ${phaseColor[phase]}`}><CircleDot size={10} aria-hidden />{ui(phase)}</span>
        </button>
        {cards}
      </div>
    );
  }

  function podLanes(node?: string) {
    return (
      <div className={`${grid} ${node !== undefined && primary.length ? 'min-h-11' : ''}`}>
        {slots.map((group, index) => (
          <div key={group?.key ?? `slot-${index}`} className="min-w-0 space-y-1.5 px-1.5">
            {group?.pods.filter((pod) => node === undefined ? !pod.node : pod.node === node).map((pod) => resource(group, 'Pod', pod))}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div role="region" aria-label={ui('Cluster overview')} className="min-w-0">
      <TopologyCanvas edges={edges} focus={focus} selectedAnchor={selectedAnchor}
        summary={primary.length ? ui('{ready}/{total} workloads ready', { ready: readyCount, total: primary.length }) : undefined}>
        {desired}
        <section data-topology-boundary="" aria-label={ui('Logical resources')} className={`${band} mt-3 border-lynq-primary/30`}>
          <div className="relative z-[3] flex items-center gap-2 px-1.5 pt-2">
            <h3 className="text-xs font-semibold">{ui('Logical resources')}</h3>
            <p className="font-mono text-[10px] text-lynq-muted">{CUSTOMER_NAMESPACE}</p>
          </div>
          {/* Until the cluster has started: the line of its other namespaces, and below its node. */}
          {!topology.nodes.length && <p aria-hidden className="invisible mt-1 text-[11px]">–</p>}
          {topology.namespaces.some(({ name }) => name !== CUSTOMER_NAMESPACE) && (
            <details className="relative z-[3] mt-1 pl-1.5">
              <summary className="w-fit cursor-pointer rounded bg-lynq-surface px-1 text-[11px] text-lynq-muted">{ui('Other namespaces')}</summary>
              {topology.namespaces.filter(({ name }) => name !== CUSTOMER_NAMESPACE).map(({ name, phase }) => (
                <section key={name} aria-label={ui('Namespace {name}', { name })} className="mt-1 text-[11px]">
                  <span className="font-mono font-semibold">{name}</span> <span className="text-lynq-muted">{ui(phase)}</span>
                  <div className={grid}>{system.filter(({ namespace }) => namespace === name).map(lane)}</div>
                </section>
              ))}
            </details>
          )}
          <section aria-label={ui('Namespace {name}', { name: CUSTOMER_NAMESPACE })} className="pt-8">
            {primary.length > 0 ? <div className={grid}>{slots.map(lane)}</div> :
              <p className="px-1.5 py-2 text-xs text-lynq-muted">{ui('No observed workloads')}</p>}
          </section>
        </section>

        <section data-topology-boundary="" aria-label={ui('Compute')} className={`${band} mt-6 flex flex-col pt-2 ${primary.length ? 'min-h-[162px]' : ''}`}>
          <div className="order-last mt-auto flex items-center justify-between gap-1 pt-2">
            <h3 className="relative z-[3] pl-1.5 text-xs font-semibold">{ui('Compute')}</h3>
            <span className="font-mono text-[10px] text-lynq-muted">{topology.nodes.length} node · {topology.pods.length} Pods</span>
          </div>
          {topology.nodes.map((node) => {
            const systemPods = system.flatMap((group) => group.pods.filter((pod) => pod.node === node.name).map((pod) => resource(group, 'Pod', pod)));
            return (
              <div key={node.name} data-compute-node={node.name} className="flex flex-col rounded-lg border border-lynq-border bg-lynq-surface/60 px-0.5 pt-5 pb-1.5">
                <p className="flex items-center gap-1 px-2 pt-1.5 text-[11px]"><Server size={13} aria-hidden className="text-lynq-primary" />
                  <span className="font-mono font-semibold">{node.name}</span><span className="sr-only">{ui('Kubernetes node')}</span>
                  <span className="ml-auto text-[10px] text-lynq-muted">{ui(node.ready ? 'Ready' : 'Not Ready')}</span>
                </p>
                <div className="order-first">{podLanes(node.name)}</div>
                {!!systemPods.length && <details className="relative z-[3] px-2 pt-1.5">
                  <summary className="cursor-pointer text-[11px] text-lynq-muted">{ui('System Pods')} · {systemPods.length}</summary>
                  <div className={`${grid} mt-1`}>{systemPods}</div>
                </details>}
              </div>
            );
          })}
          {topology.pods.some(({ node, namespace }) => !node && namespace === CUSTOMER_NAMESPACE) && (
            <div className="mt-1 rounded border border-dashed border-lynq-border p-1.5">
              <p className="pb-1 text-[11px] text-lynq-muted">{ui('Unassigned Pods')}</p>
              {podLanes()}
            </div>
          )}
        </section>
        {storage}
      </TopologyCanvas>
      <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 px-1 text-[10px] text-lynq-muted">
        <span className="flex items-center gap-1"><i className="w-3 border-t border-kind-form" />{ui('Rendered by Lynq')}</span>
        <span className="flex items-center gap-1"><i className="w-3 border-t border-kind-hub" />{ui('Manages Pods')}</span>
        <span className="flex items-center gap-1"><i className="w-3 border-t border-dashed border-lynq-primary" />{ui('Ready endpoint')}</span>
      </p>
    </div>
  );
}

export function RenderedOverview({ form, source, nodes, highlighted, anchor, pending, error, desired, storage, onSelect, walkthrough }: {
  form?: string;
  source?: string;
  nodes: RenderedNode[];
  highlighted?: string;
  anchor?: string;
  pending?: boolean;
  error?: string;
  desired?: ReactNode;
  storage?: ReactNode;
  walkthrough?: {
    id?: string;
    focus?: string;
    started: boolean;
    intro?: ReactNode;
    inputEdges: TopologyEdge[];
    nodeColumns: string[][];
    resourceGrids: ReadonlyMap<string, ResourceGrid>;
    frameTogether?: readonly string[];
    resourceCues?: ReadonlyMap<string, { label?: string; content: ReactNode }>;
    nodeCues?: ReadonlyMap<string, ReactNode>;
    outcome?: ReactNode;
  };
  onSelect: (node: RenderedNode, anchor?: string) => void;
}) {
  const t = useT();

  const ui = useWorkbenchText();
  const edges: TopologyEdge[] = [...(walkthrough?.inputEdges ?? []), ...nodes.flatMap((node) => [
    { from: 'render:lynq', to: logicalNodeKey(node), kind: 'render' as const,
      revision: walkthrough ? undefined : JSON.stringify(node.objects.map((item) => item.manifest)) },
    ...resourcePlanEdges(node),
  ])];
  const focusedNode = nodes.find((node) => anchor ? logicalNodeKey(node) === anchor : node.name === highlighted);
  const selectedAnchor = anchor ?? (focusedNode ? logicalNodeKey(focusedNode) : undefined);
  const focus = new Set(focusedNode ? ['render:lynq', logicalNodeKey(focusedNode), ...focusedNode.objects.map((item) => planObjectKey(focusedNode, item))] :
    anchor ? [anchor] : []);
  if (anchor) for (const edge of edges) {
    if (edge.from === anchor || edge.to === anchor) {
      focus.add(edge.from);
      focus.add(edge.to);
    }
  }
  const nodesByKey = new Map(nodes.map((node) => [logicalNodeKey(node), node]));
  function renderNode(node: RenderedNode) {
    const key = logicalNodeKey(node);
    const placement = walkthrough?.resourceGrids.get(key);
    return (
      <LogicalNodeBoundary key={key} node={node} renderedOnly resourceColumns={placement?.columns}
        cue={walkthrough?.nodeCues?.get(key)}
        phase={isRenderDegraded(node) ? 'Degraded' : undefined} selected={focus.has(key)}
        onSelect={() => onSelect(node, key)}>
        {node.objects.map((item) => {
          const id = planObjectKey(node, item);
          const select = () => onSelect(node, id);
          const issue = manifestStatus(item);
          const parent = node.objects.find((candidate) => item.dependIds?.includes(candidate.id));
          const cue = walkthrough?.resourceCues?.get(id);
          return (
            <button key={id} type="button" aria-pressed={focus.has(id)} data-topology-anchor={id} data-related={focus.has(id)}
              data-scene-origin={walkthrough && (parent ? planObjectKey(node, parent) : key)}
              data-scene-fade={!!walkthrough || undefined}
              data-scene-revision={walkthrough && JSON.stringify(item.manifest)}
              style={placement?.positions.get(item.id)}
              title={`${item.kind}/${item.name || item.id}`} onClick={select} onFocus={(event) => activateOnKeyboard(event, select)}
              data-render-status={ui(issue?.text ?? 'Rendered')}
              className={`${tile} w-full ${issue?.tone ?? 'border-lynq-border bg-lynq-surface'} ${pinned(focus.has(id), !walkthrough && !!focus.size)}`}>
              <span className="flex items-center gap-0.5 break-words text-[10px] font-semibold sm:text-[11px]">
                <GitFork size={11} aria-hidden className="hidden shrink-0 text-kind-form sm:block" />{cue?.label ?? item.kind}
              </span>
              {walkthrough && <span className="max-w-full truncate font-mono text-[10px]" title={item.name}>{item.name}</span>}
              {(!walkthrough || issue) && <span className={`text-[10px] leading-tight ${issue ? 'font-medium' : 'text-lynq-muted'}`}>{ui(issue?.text ?? 'Rendered')}</span>}
              {cue?.content}
            </button>
          );
        })}
      </LogicalNodeBoundary>
    );
  }

  return (
    <div role="region" aria-label={ui('Rendered topology')}>
      <TopologyCanvas edges={edges} focus={focus} selectedAnchor={selectedAnchor}
        viewportHeight={walkthrough && 'var(--example-viewport-height)'} compact={!!walkthrough}
        scene={walkthrough && { id: walkthrough.id, anchor: walkthrough.focus, frameTogether: walkthrough.frameTogether, contextEdgeOpacity: .58 }}
        summary={!walkthrough && nodes.length ? ui('{count} LynqNodes', { count: nodes.length }) : undefined}>
        {walkthrough?.intro}
        {desired}
        {(!walkthrough || walkthrough.started) && <div data-topology-boundary="" className={`${band} mt-3`}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2"
            data-scene-key={walkthrough && 'logical-heading'} data-scene-origin={walkthrough && 'render:lynq'}>
            <h3 data-topology-obstacle={walkthrough && 'logical-heading'} className="text-xs font-semibold">{walkthrough ? t('Rendered Kubernetes plan') : ui('Logical resources')}</h3>
            <span data-topology-obstacle={walkthrough && 'rendered-only'} className="rounded border border-lynq-border px-1.5 py-0.5 text-[10px] text-lynq-muted">{walkthrough ? t('Rendered by Lynq from this example') : ui('Rendered only')}</span>
          </div>
          {(source || form) && <p className="pb-2 text-[10px] text-lynq-muted">{[source, form && `LynqForm/${form}`].filter(Boolean).join(' · ')}</p>}
          {!walkthrough && !error && (pending ? <p role="status" className="text-xs">{ui('Rendering preset…')}</p> :
            !nodes.length ? <p className="text-xs text-lynq-muted">{ui('No resources rendered from the active rows.')}</p> : null)}
          {walkthrough && !walkthrough.outcome && !nodes.length && <p className="text-xs text-lynq-muted">{t('No resources rendered from the active rows.')}</p>}
          <div className={`${walkthrough ? `grid items-start gap-4 ${walkthrough.nodeColumns.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}` : grid} ${!walkthrough || nodes.length ? 'pt-5' : ''}`}>
            {walkthrough ? walkthrough.nodeColumns.map((keys) => (
              <div key={keys[0]} className="min-w-0 space-y-4">
                {keys.map((key) => {
                  const node = nodesByKey.get(key);
                  return node && renderNode(node);
                })}
              </div>
            )) : nodes.map(renderNode)}
          </div>
          {walkthrough?.outcome}
        </div>}
        {storage}
      </TopologyCanvas>
    </div>
  );
}
