import { CaseControls } from './case-controls';
import { SampleRun } from './sample-run';
import { RenderDiagnostic } from './render-diagnostic';
import { en } from '@/lib/i18n/playground/en';
import { ko } from '@/lib/i18n/playground/ko';
import { workbenchMessages } from '@/lib/i18n/playground/workbench';
import { emptyWorkloads } from '@/lib/sim/customer-workloads';
import { groupRenderIssues, nodeRenderIssues } from '@/lib/sim/render-diagnostics';
import type { GridCell, GridColumn } from '@/lib/sim/sqlite';
import type { Schema, View } from '@/lib/sim/customers';
import { CustomerWorkbench } from './customer-workbench';
import { ClusterOverview, RenderedOverview, groupWorkloads } from './cluster-overview';
import { CustomerWorkloads } from './customer-workloads';
import { useCustomerCluster } from './use-customer-cluster';
import { Scenario } from './scenario';
import { Topology } from './topology';

export default { title: 'Playground/Customer lifecycle', component: Scenario };

const schema: Schema = {
  table: 'customers', namespace: 'customers', hubName: 'customers', formName: 'web', activeColumn: 'active',
  columns: [
    { name: 'id', type: 'VARCHAR', primary: true, boolean: false, default: null },
    { name: 'active', type: 'BOOLEAN', primary: false, boolean: true, default: '1' },
    { name: 'image', type: 'VARCHAR', primary: false, boolean: false, default: 'nginx:1.27' },
    { name: 'plan', type: 'VARCHAR', primary: false, boolean: false, default: 'basic' },
  ],
};
const seed = [
  { id: 'acme', active: '1', image: 'nginx:1.27', plan: 'pro' },
  { id: 'beta', active: '0', image: 'nginx:1.27', plan: 'basic' },
];
const nodes: View['nodes'] = [{
  name: 'acme-web', uid: 'acme', namespace: 'customers', form: 'web',
  objects: [
    { id: 'app', kind: 'Deployment', name: 'acme-web', namespace: 'customers',
      manifest: { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'acme-web', namespace: 'customers' },
        spec: { selector: { matchLabels: { app: 'acme-web' } }, template: {
          metadata: { labels: { app: 'acme-web', plan: 'pro' } },
          spec: { containers: [{ name: 'web', image: 'nginx:1.27', ports: [{ containerPort: 80 }] }] },
        } } } },
    { id: 'svc', kind: 'Service', name: 'acme-web', namespace: 'customers',
      dependIds: ['app'], manifest: { apiVersion: 'v1', kind: 'Service', metadata: { name: 'acme-web', namespace: 'customers' },
        spec: { selector: { app: 'acme-web' }, ports: [{ port: 80, targetPort: 80 }] } } },
  ],
}];
const files = {
  'lynqhub.yaml': `apiVersion: operator.lynq.sh/v1
kind: LynqHub
metadata: {name: customers}
spec:
  source:
    type: mysql
    syncInterval: 30s
    mysql: {table: customers}
  valueMappings: {uid: id, activate: active}
  extraValueMappings: {image: image, plan: plan}
`,
  'lynqform.yaml': `apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata: {name: web}
spec:
  hubId: customers
  deployments:
    - id: app
      nameTemplate: "{{ .uid }}-web"
      spec:
        apiVersion: apps/v1
        kind: Deployment
        spec:
          replicas: 1
          selector:
            matchLabels: {app: "{{ .uid }}-web"}
          template:
            metadata:
              labels: {app: "{{ .uid }}-web", plan: "{{ .plan }}"}
            spec:
              containers:
                - name: web
                  image: "{{ .image }}"
                  ports: [{containerPort: 80}]
  services:
    - id: svc
      nameTemplate: "{{ .uid }}-web"
      dependIds: [app]
      spec:
        apiVersion: v1
        kind: Service
        spec:
          selector: {app: "{{ .uid }}-web"}
          ports: [{port: 80, targetPort: 80}]
`,
};

export const LocalCaseFiles = {
  render: () => <CaseControls ready epoch={0} currentEpoch={() => 0}
    save={() => { throw new Error('Open SQLite to save a case.'); }}
    restore={() => ({ persisted: true })} />,
};

const degradedNode = {
  ...nodes[0],
  objects: [
    { ...nodes[0].objects[0], error: 'template rendering failed for field "plan": executing "template" at <.tier>: map has no entry for key "tier"' },
    { ...nodes[0].objects[1], dependIds: ['app'], skippedFor: 'app' },
  ],
};
const [failedDeployment, skippedService] = nodeRenderIssues(degradedNode);

export const SkippedResourceDiagnostic = {
  render: () => <RenderDiagnostic count={3} node={degradedNode} issue={skippedService}
    dependencyIssue={failedDeployment} openConfig={() => {}} inspectDependency={() => {}} />,
};

export const MissingSourceDiagnostic = {
  render: () => <RenderDiagnostic count={0} syncError="failed to query nodes: no such table: customers_missing"
    openConfig={() => {}} />,
};

export const DegradedWorkloadTopology = {
  render: () => <CustomerWorkloads supported={false} observed={emptyWorkloads}
    renderedNodes={[degradedNode]} hubName="customers" formName="web" linkedTable="customers"
    renderActivities={[{ id: 1, at: 0, workloads: 1, degraded: 1, issues: groupRenderIssues([degradedNode]) }]}
    openConfig={() => {}} open={async () => { throw new Error('This form is render-only.'); }} />,
};

function CompatibleCustomForm() {
  const form = `# Equivalent customer form\n${files['lynqform.yaml']}`;
  const live = useCustomerCluster(true, {
    nodes, renderedForm: form, reconciled: true, environmentId: 0,
  });
  const row = { customer: 'acme', name: 'acme-web', active: true, renderOnly: false, status: live.observed.apps['acme-web'] };
  return <CustomerWorkloads supported={live.supported} starting={live.starting} observed={live.observed}
    renderedNodes={nodes} row={row} rows={[row]} hubName="customers" formName="web" linkedTable="customers" open={async (name, receipt) => {
      if (!live.cluster) throw new Error('The browser cluster has not started.');
      return live.cluster.open(name, receipt);
    }} />;
}

export const CompatibleCustomFormSimulation = { render: () => <CompatibleCustomForm /> };

export const BetaSampleInvitation = {
  render: () => <SampleRun messages={en.sample} started={false} progress={{ row: 'Inactive', node: 'Absent', service: 'Absent' }}
    onActivate={() => {}} onDismiss={() => {}} />,
};

export const BetaSampleProvisioning = {
  render: () => <SampleRun messages={en.sample} started progress={{ row: 'Active', node: 'Applying', service: 'Waiting' }}
    onDismiss={() => {}} />,
};

export const BetaSampleReady = {
  render: () => <SampleRun messages={en.sample} started progress={{ row: 'Active', node: 'Applied', service: 'Reachable' }}
    app={{ ready: true, opening: false, run: async () => {}, result: {
      endpoint: 'http://beta-web.customers.svc.cluster.local', status: 200, body: '{"customer":"beta"}', receipt: 'storybook',
    } }} onDeactivate={() => true} onDismiss={() => {}} />,
};

export const GuidedDemo = {
  args: {
    title: 'Run Lynq in your browser', schema, seed, files, prerendered: {}, syncInterval: '30s', messages: en,
  },
};

export const GuidedExercise = {
  args: {
    ...GuidedDemo.args,
    rowsSql: "CREATE TABLE customers(id VARCHAR(63) PRIMARY KEY, active BOOLEAN NOT NULL DEFAULT TRUE, image VARCHAR(255) DEFAULT 'nginx:1.27', plan VARCHAR(32) DEFAULT 'basic'); INSERT INTO customers (id, active, plan) VALUES ('acme', TRUE, 'pro'), ('beta', FALSE, 'basic');",
  },
};

export const LocalizedGuidedExercise = {
  args: { ...GuidedExercise.args, locale: 'ko', title: ko.page.title, messages: ko, workbench: workbenchMessages('ko') },
};

export const WorkloadPanel = {
  render: () => (
    <CustomerWorkloads supported hubName="customers" formName="web" linkedTable="customers" renderedNodes={nodes} rows={[
      { name: 'acme-web', customer: 'acme', active: true, renderOnly: false, status: { phase: 'ready', receipt: 'storybook' } },
      { name: 'beta-web', customer: 'beta', active: true, renderOnly: false, status: { phase: 'pending' } },
    ]} observed={{
      ...emptyWorkloads,
      events: [
        { key: 'scheduled', source: 'Kubernetes', reason: 'Scheduled', namespace: 'customers', object: 'Pod/acme-web-example' },
        { key: 'ready', source: 'Observer', reason: 'HTTP probe passed', namespace: 'customers', object: 'Service/acme-web' },
      ],
      deployments: [{ name: 'acme-web', replicas: 1, ready: 1, updated: 1, available: 1 }],
      pods: [{ name: 'acme-web-example', app: 'acme-web', ready: 1, total: 1, phase: 'Running', restarts: 0 }],
      services: [{ name: 'acme-web', ip: '10.96.0.1', type: 'ClusterIP', ports: '80/TCP', readyEndpoints: 1 }],
      topology: {
        nodes: [{ name: 'node-1', ready: true }],
        namespaces: [{ name: 'customers', phase: 'Active' }, { name: 'default', phase: 'Active' }],
        deployments: [
          { name: 'acme-web', namespace: 'customers', uid: 'acme', labels: { app: 'acme-web' }, replicas: 1, ready: 1, updated: 1, available: 1 },
          { name: 'beta-web', namespace: 'customers', uid: 'beta', labels: { app: 'beta-web' }, replicas: 1, ready: 0, updated: 0, available: 0 },
        ],
        replicasets: [{ name: 'acme-web-set', namespace: 'customers', uid: 'acme-set', owner: 'acme' }],
        pods: [{ name: 'acme-web-example', namespace: 'customers', uid: 'acme-pod', owner: 'acme-set', node: 'node-1', app: 'acme-web', ready: 1, total: 1, phase: 'Running', restarts: 0 }],
        services: [{ name: 'acme-web', namespace: 'customers', ip: '10.96.0.1', type: 'ClusterIP', ports: '80/TCP', selector: { app: 'acme-web' }, readyEndpoints: 1,
          endpoints: [{ name: 'acme-web-example', uid: 'acme-pod', addresses: ['10.0.0.1'] }],
        }],
      },
    }} row={{ name: 'acme-web', customer: 'acme', active: true, renderOnly: false, status: { phase: 'ready', receipt: 'storybook' } }} open={async (_name, receipt) => ({
      endpoint: 'http://acme-web.customers.svc.cluster.local', status: 200, body: '{"customer":"acme"}', receipt,
    })} />
  ),
};

export const EmptyLogicalBoundary = {
  render: () => <ClusterOverview observed={emptyWorkloads} groups={groupWorkloads(emptyWorkloads.topology, nodes)}
    highlighted="Deployment/customers/acme-web" onSelect={() => {}} />,
};

export const ReconciliationStages = {
  render: () => {
    const lifecycle = { 'acme-web': { node: nodes[0], action: 'create', stage: 'planning' } } as const;
    const observed = { ...emptyWorkloads, lifecycle };
    return <ClusterOverview observed={observed} groups={groupWorkloads(observed.topology, nodes, lifecycle)}
      highlighted="Deployment/customers/acme-web" onSelect={() => {}} />;
  },
};

export const UnprovisionedImage = {
  render: () => {
    const node = {
      ...nodes[0],
      objects: nodes[0].objects.map((item) => item.kind === 'Deployment' ? {
        ...item,
        manifest: {
          ...item.manifest,
          spec: { template: { metadata: { labels: { app: 'acme-web' } }, spec: { containers: [{ name: 'web', image: 'nginx:1.29' }] } } },
        },
      } : item),
    };
    const row = { name: node.name, customer: node.uid, active: true, renderOnly: true };
    return <CustomerWorkloads supported observed={emptyWorkloads} row={row} rows={[row]}
      renderedNodes={[node]} linkedTable="customers" open={async () => { throw new Error('Image unavailable'); }} />;
  },
};

export const RenderedLogicalBoundary = {
  render: () => <RenderedOverview nodes={nodes} highlighted="acme-web" onSelect={() => {}} />,
};

export const ManyRenderedWorkloads = {
  render: () => {
    const workloads = Array.from({ length: 14 }, (_, index) => {
      const uid = `tenant-${index + 1}`;
      const name = `${uid}-web`;
      return { ...nodes[0], uid, name, objects: nodes[0].objects.map((object) => ({ ...object, name })) };
    });
    return <RenderedOverview nodes={workloads} highlighted="tenant-14-web" form="web" source="customers" onSelect={() => {}} />;
  },
};

export const PendingTopology = {
  render: () => (
    <Topology mapping={{ table: 'customers', uid: 'id', activate: 'active', extra: {} }}
      rows={seed} nodes={nodes} leaving={new Set()} fresh={new Set()} syncing={false} hubName="customers"
      formName="web" messages={en.topology} runtime={{ 'acme-web': 'pending' }} />
  ),
};

export const DataWorkbench = {
  render: () => (
    <CustomerWorkbench mappedTable="customers" identityColumn="id" sampleMessages={en.sample} loaded supported
      catalog={[
        { name: 'customers', kind: 'table', withoutRowid: false },
        { name: 'orders', kind: 'table', withoutRowid: true },
      ]}
      inspect={(name) => {
        const cols: GridColumn[] = name === 'customers' ? [
          { name: 'id', type: 'VARCHAR(63)', primary: 1, generated: false, notNull: true },
          { name: 'plan', type: 'VARCHAR(32)', primary: 0, generated: false, notNull: true },
          { name: 'image', type: 'VARCHAR(255)', primary: 0, generated: false, notNull: true },
          { name: 'active', type: 'BOOLEAN', primary: 0, generated: false, notNull: true },
        ] : [{ name: 'order_id', type: 'INTEGER', primary: 1, generated: false, notNull: true }];
        return {
          columns: cols, version: 1,
          records: name === 'customers' ? seed.map(({ id, plan, image, active }) => {
            const key: GridCell = { storage: 'text', value: id };
            return { key: id, identity: [{ column: 'id', cell: key }], cells: [
              key, { storage: 'text', value: plan }, { storage: 'text', value: image }, { storage: 'integer', value: active },
            ] };
          }) : [],
        };
      }}
      observed={emptyWorkloads} nodes={nodes}
      workloads={[
        { name: 'acme-web', customer: 'acme', active: true, renderOnly: false },
        { name: 'beta-web', customer: 'beta', active: false, renderOnly: false },
      ]}
      mutate={(_, done) => done({ wrote: false, lines: [], error: 'Start Guided Exercise to write to SQLite.' })} open={async () => { throw new Error('Open the guided exercise to start the simulator.'); }} />
  ),
};

const previewName = 'acme-preview';
const previewNodes: View['nodes'] = [{
  ...nodes[0], name: previewName, form: 'preview',
  objects: [
    { id: 'config', kind: 'ConfigMap', name: previewName, namespace: 'customers',
      manifest: { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: previewName, namespace: 'customers' },
        data: { PLAN: 'pro', PUBLIC_URL: 'https://acme.preview.example.com' } } },
    { id: 'app', kind: 'Deployment', name: previewName, namespace: 'customers', dependIds: ['config'],
      manifest: { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: previewName, namespace: 'customers' },
        spec: { selector: { matchLabels: { app: previewName } }, template: {
          metadata: { labels: { app: previewName } },
          spec: { containers: [{ name: 'app', image: 'nginx:1.27', ports: [{ containerPort: 80 }],
            envFrom: [{ configMapRef: { name: previewName } }] }] },
        } } } },
    { id: 'svc', kind: 'Service', name: previewName, namespace: 'customers', dependIds: ['app'],
      manifest: { apiVersion: 'v1', kind: 'Service', metadata: { name: previewName, namespace: 'customers' },
        spec: { selector: { app: previewName }, ports: [{ port: 80 }] } } },
    { id: 'ingress', kind: 'Ingress', name: previewName, namespace: 'customers', dependIds: ['svc'],
      manifest: { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', metadata: { name: previewName, namespace: 'customers' } } },
  ],
}];

function PreviewWithPlannedIngress() {
  const live = useCustomerCluster(true, {
    nodes: previewNodes, renderedForm: 'metadata: {name: preview}', reconciled: true, environmentId: 0,
  });
  const row = { customer: 'acme', name: previewName, active: true, renderOnly: false, status: live.observed.apps[previewName] };
  return <CustomerWorkloads supported={live.supported} starting={live.starting} observed={live.observed}
    renderedNodes={previewNodes} row={row} rows={[row]} hubName="customers" formName="preview" linkedTable="customers"
    open={async (name, receipt) => {
      if (!live.cluster) throw new Error('The browser cluster has not started.');
      return live.cluster.open(name, receipt);
    }} />;
}

export const PreviewWithConfigMapAndIngress = { render: () => <PreviewWithPlannedIngress /> };

export const RenderedStoragePreset = {
  render: () => (
    <CustomerWorkloads supported={false} observed={emptyWorkloads} hubName="customers" formName="db" linkedTable="customers"
      renderedNodes={[{
        name: 'acme-db', namespace: 'customers', uid: 'acme', form: 'db',
        objects: [{
          id: 'database', kind: 'StatefulSet', name: 'acme-db', namespace: 'customers',
          manifest: { spec: { volumeClaimTemplates: [{ metadata: { name: 'data' }, spec: { resources: { requests: { storage: '50Gi' } } } }] } },
        }],
      }]}
      open={async () => { throw new Error('This preset is rendered only.'); }} />
  ),
};
