'use client';

import { stringify } from 'yaml';
import { localizedProvisioningReason, useWorkbenchText } from './workbench-i18n';
import { Hexagon } from 'lucide-react';
import Link from '@/components/i18n/locale';
import { useMemo, useState } from 'react';
import type { RenderedNode } from '@/lib/lynq-engine';
import type { FileName, View } from '@/lib/sim/customers';
import { CUSTOMER_NAMESPACE, inspectCustomerPlan, type ClusterActivity, type CustomerReadiness, type CustomerResponse, type ObservedWorkloads } from '@/lib/sim/customer-workloads';
import type { BrowserPlanLimits } from '@/lib/sim/customer-workloads';
import { isRenderDegraded, nodeRenderIssues, primaryRenderIssue, type RenderTarget } from '@/lib/sim/render-diagnostics';
import { RenderDiagnostic, focusRenderDiagnostic } from './render-diagnostic';
import { CustomerAppResponse, useCustomerApp } from './customer-app';
import { SAMPLE_CUSTOMER } from './sample-run';
import { DesiredLayer, EventLayer, StorageLayer } from './cluster-layers';
import { ClusterOverview, RenderedOverview, anchorKey, deploymentKey, groupWorkloads, logicalNodeKey, planObjectKey, showUnprovisioned, workloadPhase, type MapSelection, type RouteSignal } from './cluster-overview';

export type CustomerWorkloadRow = {
  customer: string;
  name: string;
  active: boolean;
  renderOnly: boolean;
  canOpen?: boolean;
  status?: CustomerReadiness;
};

type Props = {
  supported: boolean;
  starting?: boolean;
  observed: ObservedWorkloads;
  row?: CustomerWorkloadRow;
  rows?: CustomerWorkloadRow[];
  rendered?: RenderedNode;
  renderedNodes?: RenderedNode[];
  configurationLimit?: BrowserPlanLimits;
  formName?: string;
  hubName?: string;
  syncing?: string;
  renderActivities?: View['renderActivities'];
  reconciling?: boolean;
  hubError?: string;
  selection?: string;
  selectionVersion?: number;
  linkedTable?: string;
  open: (name: string, receipt: string) => Promise<CustomerResponse>;
  onOpened?: (id: string) => void;
  imageEditor?: (customer: string) => (() => void) | undefined;
  sampleEngaged?: boolean;
  sampleSignal?: RouteSignal;
  openConfig?: (file: FileName) => void;
};

export function CustomerWorkloads({ supported, starting, observed, row: selectedRow, rows = [], rendered, renderedNodes = [], configurationLimit, formName, hubName, syncing, renderActivities, reconciling, hubError, selection, selectionVersion, linkedTable, open, onOpened, imageEditor, sampleEngaged, sampleSignal, openConfig }: Props) {
  const ui = useWorkbenchText();
  const [selectedRender, setSelectedRender] = useState<{ name: string; namespace?: string; anchor?: string; form?: string; context?: string; version?: number }>();
  const renderSelected = !!selectedRender && selectedRender.form === formName && selectedRender?.context === selection && selectedRender?.version === selectionVersion;
  const inspectedRender = renderSelected
    ? renderedNodes.find(({ name, namespace }) => name === selectedRender.name && (!selectedRender.namespace || namespace === selectedRender.namespace)) ?? rendered : rendered;
  const [selectedGroup, setSelectedGroup] = useState<{ key: string; anchor?: string; context?: string; version?: number }>();
  const groups = useMemo(() => {
    const plans = new Map(renderedNodes.map((node) => [logicalNodeKey(node), node]));
    for (const { node } of Object.values(observed.lifecycle ?? {})) {
      const key = logicalNodeKey(node);
      if (!plans.has(key)) plans.set(key, node);
    }
    return groupWorkloads(observed.topology, [...plans.values()], observed.lifecycle, configurationLimit);
  }, [observed.topology, observed.lifecycle, renderedNodes, configurationLimit]);
  const hasSelection = selectedGroup?.context === selection && selectedGroup?.version === selectionVersion;
  const manual = hasSelection ? groups.find(({ key }) => key === selectedGroup?.key) : undefined;
  const mapAnchor = hasSelection ? selectedGroup?.anchor : undefined;
  const allVisible = hasSelection && selectedGroup?.key === '' && !mapAnchor;
  const mapFocus = mapAnchor ?? (renderSelected ? selectedRender?.anchor : undefined);
  function selectMap({ group, anchor }: MapSelection) {
    setSelectedGroup({ key: group.key, anchor, context: selection, version: selectionVersion });
  }
  function selectPlan(node: RenderedNode, anchor?: string) {
    const group = groups.find(({ plan }) => plan?.name === node.name && plan.namespace === node.namespace);
    if (supported && group) selectMap({ group, anchor });
    else {
      setSelectedGroup(undefined);
      setSelectedRender({ name: node.name, namespace: node.namespace, anchor, form: formName, context: selection, version: selectionVersion });
    }
  }

  function currentTarget(target: RenderTarget, reason: string, cause?: string) {
    return renderedNodes.find((node) => node.name === target.node && node.namespace === target.namespace &&
      nodeRenderIssues(node).some((issue) => issue.target.resourceId === target.resourceId && issue.reason === reason && issue.cause === cause));
  }

  const selectControl = () => setSelectedGroup({ key: '', anchor: 'render:lynq', context: selection, version: selectionVersion });
  function eventAction(event: ClusterActivity) {
    if (event.renderTargets) {
      const target = event.renderTargets.find((target) => currentTarget(target, event.reason, event.message));
      if (!target) return;
      return () => {
        const node = currentTarget(target, event.reason, event.message);
        if (!node) return;
        const item = node.objects.find(({ id }) => id === target.resourceId);
        selectPlan(node, item ? planObjectKey(node, item) : logicalNodeKey(node));
        focusRenderDiagnostic();
      };
    }
    if (event.source === 'Lynq WASM') return selectControl;
    const [kind, name] = event.object?.split('/') ?? [];
    for (const group of groups) {
      if (group.namespace !== event.namespace) continue;
      if (kind === 'LynqNode' && group.plan?.name === name) return () => selectMap({ group, anchor: `lynqnode:${group.namespace}/${name}` });
      const item = kind === 'Deployment' ? group.deployments.find((deployment) => deployment.name === name) :
        kind === 'ConfigMap' ? group.configMaps.find((config) => config.name === name) :
        kind === 'Service' ? group.services.find((service) => service.name === name) :
          kind === 'Pod' ? group.pods.find((pod) => pod.name === name) : undefined;
      if (item?.name === name && item) return () => selectMap({ group, anchor: anchorKey(kind, item) });
      if (kind === 'ReplicaSet' && group.replicasets.some((set) => set.name === name)) return () => selectMap({ group });
    }
  }
  const controlFocused = mapFocus === 'render:lynq';
  const row = controlFocused ? undefined : manual ? rows.find(({ name }) => name === manual.name && manual.namespace === CUSTOMER_NAMESPACE && (manual.deployments.length || manual.plan)) : selectedRow;
  const focused = manual ?? (row ? groups.find(({ key }) => key === deploymentKey(CUSTOMER_NAMESPACE, row.name)) : undefined);
  const affected = renderedNodes.filter(isRenderDegraded);
  const selectedPlan = manual?.plan ?? inspectedRender;
  const fallbackPlan = inspectedRender ?? renderedNodes[0];
  const fallbackReason = fallbackPlan && !isRenderDegraded(fallbackPlan) ? inspectCustomerPlan(fallbackPlan, configurationLimit).blocked?.reason : undefined;
  const issueNode = selectedPlan && isRenderDegraded(selectedPlan) ? selectedPlan : affected[0];
  const issues = issueNode ? nodeRenderIssues(issueNode) : [];
  const pickedManifest = issueNode?.objects.find((item) => planObjectKey(issueNode, item) === mapFocus);
  const diagnostic = primaryRenderIssue(issues, pickedManifest) ?? primaryRenderIssue(issues);
  const dependency = issueNode?.objects.find(({ id }) => id === diagnostic?.dependency);
  const dependencyIssue = dependency ? primaryRenderIssue(issues, dependency) : undefined;
  const subject = focused && mapAnchor ? [
    ...focused.configMaps.map((item) => ({ kind: 'ConfigMap', item })),
    ...focused.deployments.map((item) => ({ kind: 'Deployment', item })),
    ...focused.services.map((item) => ({ kind: 'Service', item })),
    ...focused.pods.map((item) => ({ kind: 'Pod', item })),
  ].find(({ kind, item }) => anchorKey(kind, item) === mapAnchor) : undefined;
  const title = controlFocused ? 'Lynq WASM' : mapAnchor?.startsWith('lynqnode:') ? `LynqNode/${focused?.name ?? inspectedRender?.name ?? ''}` : subject ? `${subject.kind}/${subject.item.name}` :
    focused?.name ?? row?.name ?? inspectedRender?.name ?? selection;
  const deploy = observed.deployments.find((item) => item.name === row?.name);
  const service = observed.services.find((item) => item.name === row?.name);
  const pods = observed.pods.filter((pod) => pod.app === row?.name);
  const sampleSelected = sampleEngaged && row?.customer === SAMPLE_CUSTOMER;
  const ready = supported && !hubError && !observed.unavailable && row?.active && !row.renderOnly && row.status?.phase === 'ready';
  const app = useCustomerApp(row, !!ready && !sampleSelected, open, onOpened);
  const routeSignal = sampleSignal && (!app.signal || sampleSignal.sequence > app.signal.sequence) ? sampleSignal : app.signal;

  const operation = row ? observed.lifecycle?.[row.name] : focused?.lifecycle;
  const selectedNode = focused?.plan ?? inspectedRender;
  const plannedResource = selectedNode?.objects.find((item) =>
    planObjectKey(selectedNode, item) === mapFocus || subject && item.kind === subject.kind &&
      item.name === subject.item.name && item.namespace === subject.item.namespace);
  const plannedReason = plannedResource && focused?.plannedOnly?.[plannedResource.id];
  const liveManifest = subject && observed.manifests?.[`${subject.kind}/${subject.item.namespace}/${subject.item.name}`];
  const unprovisioned = focused && showUnprovisioned(focused) ? focused.blocked : undefined;
  const editImage = unprovisioned?.image && focused?.plan ? imageEditor?.(focused.plan.uid) : undefined;
  const degraded = !!focused?.plan && isRenderDegraded(focused.plan);
  const removing = operation?.action === 'delete' || focused?.blocked && !unprovisioned && !degraded ||
    row && !row.active && (deploy || service || pods.length > 0);
  const phase = hubError ? 'Sync failed' : !supported ? selectedPlan && isRenderDegraded(selectedPlan) ? 'Degraded' : 'Render only' : observed.unavailable ? 'Unavailable' : operation?.stage === 'failed' ? 'Failed' :
    removing ? 'Removing' : degraded ? 'Degraded' : unprovisioned ? 'Not provisioned' :
      !row ? focused ? workloadPhase(focused, observed.apps) : 'No row selected' :
        !row.active ? 'Inactive' : ready ? 'Ready' : row.status?.phase === 'failed' ? 'Failed' : 'Pending';
  const desired = <DesiredLayer hub={hubName} form={formName} table={linkedTable} syncing={syncing} reconciled={!reconciling}
    error={hubError} degraded={affected.length} selected={mapFocus === 'render:lynq'} onSelect={selectControl} />;
  const storage = <StorageLayer nodes={renderedNodes} highlighted={allVisible ? undefined : inspectedRender?.name} onSelect={(name) => {
          setSelectedGroup(undefined);
          setSelectedRender({ name, form: formName, context: selection, version: selectionVersion });
        }} />;
  const openAction = !sampleSelected && supported && row?.active && !row.renderOnly && row.canOpen !== false && (
    <button type="button" aria-label={ui('Open app for {name}', { name: row.customer })}
      disabled={!app.ready || app.opening}
      onClick={() => void app.run()}
      className={`min-h-9 rounded-md px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lynq-primary disabled:bg-lynq-surface-muted disabled:text-lynq-muted ${sampleEngaged ?
        'border border-lynq-border text-lynq-primary hover:bg-lynq-accent' : 'bg-lynq-primary text-[var(--lynq-primary-foreground)]'}`}>
      {ui(app.opening ? 'Requesting…' : 'Open app')}
    </button>
  );
  const blockedReason = unprovisioned && (!focused?.plan || !isRenderDegraded(focused.plan)) && (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="min-w-0 break-words text-xs text-lynq-muted">{localizedProvisioningReason(ui, unprovisioned.reason)}</p>
      {editImage && <button type="button" onClick={editImage}
        className="ml-auto min-h-9 rounded-md px-2 text-xs font-semibold text-lynq-primary hover:bg-lynq-surface-muted focus-visible:outline-2 focus-visible:outline-lynq-primary">
        {ui('Edit image')}
      </button>}
      {!unprovisioned.image && openConfig && <button type="button" onClick={() => openConfig('lynqform.yaml')}
        className="ml-auto min-h-9 rounded-md px-2 text-xs font-semibold text-lynq-primary hover:bg-lynq-surface-muted focus-visible:outline-2 focus-visible:outline-lynq-primary">
        {ui('Edit LynqForm')}
      </button>}
    </div>
  );
  return (
    <section id={sampleEngaged ? 'beta-sample-service' : undefined} tabIndex={sampleEngaged ? -1 : undefined} aria-label={ui('Browser cluster')} className="min-w-0 scroll-mt-20 bg-lynq-surface">
      <div className="flex min-h-[56px] items-center justify-between gap-2 border-b border-lynq-border px-3.5 py-2.5">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Hexagon size={16} className="text-lynq-primary" aria-hidden /> {ui('Cluster')}
          {supported && (starting || observed.topology.nodes.length > 0) && <span className="text-xs font-normal text-lynq-muted">· Webernetes</span>}
        </h2>
        <button type="button" className="min-h-9 rounded-md px-2 text-xs text-lynq-muted hover:bg-lynq-surface-muted hover:text-lynq-fg focus-visible:outline-2 focus-visible:outline-lynq-primary"
          onClick={() => {
            setSelectedRender(undefined);
            setSelectedGroup({ key: '', context: selection, version: selectionVersion });
          }}>{ui('Clear highlight')}</button>
      </div>
      <div data-cluster="" className="relative space-y-3 px-3.5 py-3">
        <p data-hold-note="preset" className="absolute text-xs text-lynq-muted">{ui('Rendering preset…')}</p>
        <RenderDiagnostic count={affected.length} node={issueNode} issue={diagnostic} dependencyIssue={dependencyIssue}
          syncError={hubError} openConfig={openConfig}
          inspectDependency={issueNode && dependency ? () => {
            selectPlan(issueNode, planObjectKey(issueNode, dependency));
            focusRenderDiagnostic();
          } : undefined} />
        {!supported && fallbackReason && !hubError && (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-lynq-border px-3 py-2">
            <p className="min-w-0 flex-1 basis-44 break-words text-xs text-lynq-muted">{localizedProvisioningReason(ui, fallbackReason)}</p>
            {openConfig && <button type="button" onClick={() => openConfig('lynqform.yaml')}
              className="min-h-8 rounded-md border border-lynq-border px-2 text-xs font-medium hover:bg-lynq-accent focus-visible:outline-2 focus-visible:outline-lynq-primary">
              {ui('Edit LynqForm')}
            </button>}
          </div>
        )}
        {supported ? (
          <ClusterOverview key={linkedTable} observed={observed} groups={groups} highlighted={allVisible ? undefined : focused?.key}
            anchor={mapFocus} desired={desired} storage={storage} rowSlots={rows.map(({ name }) => name)}
            routeSignal={routeSignal} onSelect={selectMap} />
        ) : (
          <RenderedOverview key={`${linkedTable}/${formName}`} form={formName} source={linkedTable} nodes={renderedNodes} highlighted={allVisible ? undefined : inspectedRender?.name}
            anchor={mapFocus} desired={desired} storage={storage} pending={reconciling} error={hubError}
            onSelect={selectPlan} />
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" data-customer={row?.customer} data-phase={phase} className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
              {(controlFocused || focused || row || inspectedRender || selection) && <span className="max-w-full truncate font-mono font-semibold" title={title}>{title}</span>}
              {(focused || row || !supported) && (
                <span className={`rounded-full border px-2 py-0.5 font-medium ${
                  phase === 'Ready' ? 'border-lynq-primary/40 text-lynq-primary' :
                    phase === 'Failed' || phase === 'Unavailable' || phase === 'Degraded' || phase === 'Sync failed' ? 'border-status-failed/40 text-status-failed' :
                      phase === 'Pending' || phase === 'Removing' ? 'border-kind-hub/40 text-kind-hub' :
                        phase === 'Not provisioned' ? 'border-dashed border-kind-row/45 text-kind-row' : 'border-lynq-border text-lynq-muted'
                }`}>{ui(phase)}</span>
              )}
            </p>
            {openAction}
        </div>
        {focused && !unprovisioned && (
          <details className="rounded-md border border-lynq-border px-2.5 py-1.5 text-xs">
            <summary className="cursor-pointer py-1 text-lynq-muted">{ui('Resource details')} · {focused.namespace}</summary>
            <ul aria-label={ui('Observed resources')} className="space-y-1 pb-1 font-mono text-[11px]">
              {focused.configMaps.map((config) => <li key={config.name} className="break-words">ConfigMap/{config.name} · {ui('Applied')}</li>)}
              {focused.deployments.map((deployment) => <li key={deployment.name} className="break-words">
                Deployment/{deployment.name} · {deployment.ready}/{deployment.replicas} ready
              </li>)}
              {focused.replicasets.map((set) => <li key={set.name} className="break-words">ReplicaSet/{set.name}</li>)}
              {focused.pods.map((pod) => <li key={pod.name} className="break-words">Pod/{pod.name} · {pod.phase} {pod.ready}/{pod.total}{pod.node && ` on ${pod.node}`}</li>)}
              {focused.services.map((service) => <li key={service.name} className="break-words">
                Service/{service.name} · {service.ip} · {service.ports} · {service.readyEndpoints} ready
                {service.endpoints.map((endpoint, index) => <span key={`${endpoint.uid ?? ''}:${index}`} className="block pl-2 text-lynq-muted">
                  → {endpoint.name || endpoint.addresses.join(', ')}
                </span>)}
              </li>)}
            </ul>
          </details>
        )}
        {plannedReason && <p className="text-xs text-lynq-muted">{localizedProvisioningReason(ui, plannedReason.reason)}</p>}
        {[
          { title: ui('Observed YAML'), manifest: liveManifest },
          { title: ui('Rendered YAML'), manifest: plannedResource?.manifest },
        ].map(({ title, manifest }) => manifest ? (
          <details key={title} className="rounded-md border border-lynq-border px-2.5 py-1.5 text-xs">
            <summary className="cursor-pointer py-1 font-medium text-lynq-muted">{title}</summary>
            <pre className="max-h-64 overflow-auto whitespace-pre rounded bg-lynq-surface-muted px-2.5 py-2 font-mono text-[11px]">
              {stringify(manifest)}
            </pre>
          </details>
        ) : null)}
        {observed.unavailable && supported && <p role="alert" className="text-sm text-status-failed">{observed.unavailable}</p>}
        {unprovisioned ? blockedReason : supported && (row || removing) ? (
          <>
            {/* One line that is always there, so what follows stays in place when the app is ready. */}
            <p className="min-h-4 text-xs text-lynq-muted">{sampleSelected || ready ? null : starting && !hubError ? ui('Starting the browser cluster…') : removing ? ui('Deleting this customer’s resources') :
              !row?.active ? ui('The row is inactive. Its app is unavailable.') :
                row.status?.error ?? (operation?.stage === 'waiting' ? ui('{resource} is waiting for Deployment readiness.', { resource: operation.resource ?? '' }) : operation?.stage === 'applying' ? ui('Applying {resource} in Webernetes…', { resource: operation.resource ?? '' }) : operation?.stage === 'planning' ? ui('LynqNode planned from the rendered row.') : service?.readyEndpoints ? ui('Checking HTTP through the Service…') : ui('Waiting for a reachable endpoint…'))}</p>
            <CustomerAppResponse result={app.result} error={app.error} label={ui('HTTP response')} />
          </>
        ) : !controlFocused && (!focused || !supported) && (
          <div className="space-y-2">
            {(!fallbackReason || supported) && <p className="text-sm text-lynq-muted">{!supported ? ui('This view shows rendered manifests.') :
                linkedTable ? ui('Select a row in {table} to inspect its cluster resources.', { table: linkedTable }) : ui('Choose a customer in the database table to inspect its resources.')}</p>}
            {!!inspectedRender?.objects.length && (
              <ul aria-label={ui('Rendered resources')} className="space-y-1 font-mono text-xs">
                {inspectedRender.objects.map((object) => <li key={object.id} className="break-words">
                  {object.kind}/{object.name}
                  {object.namespace !== inspectedRender.namespace && ` · ${object.namespace}`}
                  {!!object.dependIds?.length && <span className="ml-2 text-lynq-muted">← {object.dependIds.join(', ')}</span>}
                  {object.error && <span className="ml-2 text-status-failed">{ui('Render failed').toLocaleLowerCase()}</span>}
                  {object.skippedFor && <span className="ml-2 text-lynq-muted">{ui('Skipped').toLocaleLowerCase()}</span>}
                </li>)}
              </ul>
            )}
          </div>
        )}
        <EventLayer reserve={supported && groups.length > 0} action={eventAction} events={[
          ...(observed.events ?? []),
          ...(renderActivities ?? []).flatMap(({ id, at, error, workloads, degraded, issues, databaseRows }): ClusterActivity[] => [
            {
              key: `lynq-render/${id}`, at, source: databaseRows ? 'SQLite' : 'Lynq WASM',
              reason: databaseRows ? 'SQL rows changed' : error ? 'Sync failed' : degraded ? 'Sync completed with issues' : 'Sync completed',
              message: databaseRows ? ui('{count} changed in the linked table', { count: databaseRows }) : error ??
                (degraded ? ui('{count} of {total} workloads need attention', { count: degraded, total: workloads }) : ui('{count} rendered workloads', { count: workloads })),
              warning: !!error || !!degraded,
            },
            ...(issues ?? []).map(({ reason, cause, targets }, index): ClusterActivity => ({
              key: `lynq-issue/${id}/${index}`, at, source: 'Lynq WASM',
              reason, message: cause, warning: true, count: targets.length, renderTargets: targets,
              object: targets.length === 1 ? `LynqNode/${targets[0].node}${targets[0].resourceId ? ` · ${targets[0].resourceId}` : ''}` : undefined,
            })),
          ]),
        ]} />
        <p className="border-t border-lynq-border pt-3 text-[11px] text-lynq-muted">
          {supported && `${ui('Browser simulation with a demo HTTP workload.')} `}
          <Link href="/docs/try" className="text-lynq-primary hover:underline">{ui('Run on a real cluster')}</Link>
        </p>
      </div>
    </section>
  );
}
