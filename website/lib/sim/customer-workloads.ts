import type { RenderTarget } from './render-diagnostics';
import type { ClusterApplyResource } from '@ngrok/webernetes';
import type { RenderedNode } from '@/lib/lynq-engine';
import { parse } from 'yaml';

export const CUSTOMER_NAMESPACE = 'customers';
export const CUSTOMER_IMAGES = ['nginx:1.27', 'nginx:1.28'] as const;
export type CustomerImage = (typeof CUSTOMER_IMAGES)[number];

export type Deployment = Extract<ClusterApplyResource, { kind: 'Deployment' }>;
export type Service = Extract<ClusterApplyResource, { kind: 'Service' }>;
export type BrowserConfigMap = {
  apiVersion: 'v1';
  kind: 'ConfigMap';
  metadata: { name: string; namespace: string; annotations?: Record<string, string> };
  data?: Record<string, string>;
};

export type CustomerTarget = {
  customer: string;
  name: string;
  node: RenderedNode;
  resources: CustomerResource[];
  plannedOnly: Readonly<Record<string, UnprovisionedPlan>>;
  signature: string;
};

export type CustomerResource = {
  id: string;
  dependsOn: readonly string[];
  manifest: Deployment | Service | BrowserConfigMap;
  signature: string;
};

export const browserResourceKey = ({ kind, metadata }: CustomerResource['manifest']) =>
  `${kind}/${metadata?.namespace}/${metadata?.name}`;

export type CustomerLifecycle = {
  node: RenderedNode;
  action: 'create' | 'update' | 'delete';
  stage: 'planning' | 'waiting' | 'applying' | 'deleting' | 'observing' | 'failed';
  resource?: CustomerResource['manifest']['kind'];
};

export type CustomerReadiness = {
  phase: 'pending' | 'ready' | 'failed';
  signature?: string;
  plannedOnly?: number;
  service?: string;
  endpoint?: string;
  receipt?: string;
  error?: string;
};

type Resource = { name: string; createdAt?: number };
type RuntimeObject = Resource & { namespace: string; uid?: string; owner?: string; lynqNode?: string };
export type RuntimePod = RuntimeObject & {
  app: string; node?: string; phase: string; ready: number; total: number; restarts: number;
};
export type RuntimeDeployment = RuntimeObject & {
  replicas: number; ready: number; updated: number; available: number; labels: Record<string, string>;
};
export type RuntimeService = RuntimeObject & {
  ip: string; type: string; ports: string; readyEndpoints: number; selector: Record<string, string>;
  endpoints: { uid?: string; name?: string; addresses: string[] }[];
};
export type RuntimeConfigMap = RuntimeObject & { manifest: BrowserConfigMap };
export type ClusterTopology = {
  configMaps?: RuntimeConfigMap[];
  nodes: { name: string; ready: boolean }[];
  namespaces: { name: string; phase: string }[];
  deployments: RuntimeDeployment[];
  replicasets: (RuntimeObject & { app?: string })[];
  pods: RuntimePod[];
  services: RuntimeService[];
};

export type ClusterActivity = {
  key: string;
  source: 'Kubernetes' | 'Observer' | 'Lynq WASM' | 'Browser sync' | 'SQLite';
  at?: number;
  namespace?: string;
  object?: string;
  reason: string;
  message?: string;
  warning?: boolean;
  count?: number;
  renderTargets?: RenderTarget[];
};

export type ObservedWorkloads = {
  renderOnly?: boolean;
  manifests?: Readonly<Record<string, unknown>>;
  events?: ClusterActivity[];
  topology: ClusterTopology;
  lifecycle?: Readonly<Record<string, CustomerLifecycle>>;
  apps: Readonly<Record<string, CustomerReadiness>>;
  unavailable?: string;
  pods: (Resource & { app: string; phase: string; ready: number; total: number; restarts: number })[];
  deployments: (Resource & { replicas: number; ready: number; updated: number; available: number })[];
  services: (Resource & { ip: string; type: string; ports: string; readyEndpoints: number })[];
};

export const emptyWorkloads: ObservedWorkloads = {
  apps: {}, pods: [], deployments: [], services: [],
  topology: { nodes: [], namespaces: [], deployments: [], replicasets: [], pods: [], services: [] },
};

export type CustomerResponse = { endpoint: string; status: number; body: string; receipt: string };

export type UnprovisionedPlan = { reason: string; image?: string; blocked?: boolean };

type CustomerPlan = { target: CustomerTarget; blocked?: never } | { target?: never; blocked: UnprovisionedPlan };

const unsupported = (reason: string): CustomerPlan => ({ blocked: { reason } });
const sandboxLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function extraField(value: unknown, keys: readonly string[]) {
  return Object.keys(record(value)).find((key) => !keys.includes(key));
}

export type BrowserPlanLimits = { form?: string; resources?: ReadonlyMap<string, string> };

export function configuredBrowserLimit(form: string): BrowserPlanLimits | undefined {
  // WASM returns concrete manifests; apply policies remain in the LynqForm.
  let source: unknown;
  try {
    source = parse(form);
  } catch {
    return { form: 'The browser cannot validate the LynqForm’s provisioning policies.' };
  }
  const spec = record(record(source).spec);
  if (spec.rollout !== undefined) return { form: 'LynqForm rollout policies are rendered only in the browser.' };
  const resources = new Map<string, string>();
  for (const items of Object.values(spec)) {
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const resource = record(item);
      if (typeof resource.id !== 'string') continue;
      if (Array.isArray(resource.ignoreFields) && resource.ignoreFields.length) {
        resources.set(resource.id, 'The browser simulator does not provision resources with ignoreFields.');
        continue;
      }
      const overridden = Object.entries({
        creationPolicy: 'WhenNeeded', deletionPolicy: 'Delete', conflictPolicy: 'Stuck',
        patchStrategy: 'apply', waitForReady: true, skipOnDependencyFailure: true, timeoutSeconds: 300,
      }).find(([field, value]) => resource[field] !== undefined && resource[field] !== value);
      if (overridden) {
        const [field] = overridden;
        resources.set(resource.id, `The browser simulator does not provision resources with ${field}: ${String(resource[field])}.`);
      }
    }
  }
  if (resources.size) return { resources };
}

function stableManifest(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableManifest);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => [key, stableManifest(item)]));
}

export function configMapReferences(manifest: Deployment) {
  const containers = manifest.spec?.template.spec?.containers ?? [];
  return containers.flatMap((container) => [
    ...(container.envFrom ?? []).flatMap((source) => source.configMapRef ? [source.configMapRef] : []),
    ...(container.env ?? []).flatMap((entry) => entry.valueFrom?.configMapKeyRef ? [entry.valueFrom.configMapKeyRef] : []),
  ]);
}

function inspectDeployment(deployment: Deployment): UnprovisionedPlan | undefined {
  const template = deployment.spec?.template;
  const containers = template?.spec?.containers;
  const container = Array.isArray(containers) && containers.length === 1 ? containers[0] : undefined;
  if ((deployment.spec?.replicas ?? 1) !== 1) {
    return { reason: `Deployment requests replicas: ${deployment.spec?.replicas}. The browser simulator supports one replica.` };
  }
  if (!container) return { reason: 'The Deployment must have exactly one container for browser provisioning.' };
  const labels = Object.entries(deployment.spec?.selector.matchLabels ?? {});
  if (!labels.length || !labels.every(([key, value]) => template?.metadata?.labels?.[key] === value)) {
    return { reason: 'The Deployment selector must match the Pod template labels.' };
  }
  const fields = [
    ['Deployment', extraField(deployment, ['apiVersion', 'kind', 'metadata', 'spec'])],
    ['Deployment metadata', extraField(deployment.metadata, ['name', 'namespace', 'labels', 'annotations'])],
    ['Deployment spec', extraField(deployment.spec, ['replicas', 'selector', 'template'])],
    ['Deployment selector', extraField(deployment.spec?.selector, ['matchLabels'])],
    ['Pod template', extraField(template, ['metadata', 'spec'])],
    ['Pod metadata', extraField(template?.metadata, ['labels', 'annotations'])],
    ['Pod spec', extraField(template?.spec, ['containers'])],
    ['container', extraField(container, ['name', 'image', 'ports', 'env', 'envFrom'])],
  ];
  const field = fields.find(([, key]) => key);
  if (field) return { reason: `Browser provisioning does not support ${field[0]} field ${field[1]}.` };
  if (container.envFrom && (!Array.isArray(container.envFrom) || container.envFrom.some((source) => !source?.configMapRef || source.secretRef)) ||
      container.env && (!Array.isArray(container.env) || container.env.some((entry) => !entry?.name ||
        entry.valueFrom && !entry.valueFrom.configMapKeyRef && !entry.valueFrom.fieldRef))) {
    return { reason: 'Browser provisioning supports literal environment values, field references and ConfigMap references.' };
  }
  const port = Array.isArray(container.ports) && container.ports.length === 1 ? container.ports[0] : undefined;
  if (!port || port.containerPort !== 80 || (port.protocol ?? 'TCP') !== 'TCP' || extraField(port, ['containerPort', 'protocol', 'name'])) {
    return { reason: 'The browser workload requires a ClusterIP Service and web container on TCP port 80.' };
  }
  const image = container.image;
  if (typeof image !== 'string' || !image.trim()) return { reason: 'The web container needs a supported browser image.' };
  if (image !== CUSTOMER_IMAGES[0] && image !== CUSTOMER_IMAGES[1]) {
    return { image, reason: `Image unavailable in the browser simulator: ${image}` };
  }
}

function inspectService(service: Service): UnprovisionedPlan | undefined {
  const fields = [
    ['Service', extraField(service, ['apiVersion', 'kind', 'metadata', 'spec'])],
    ['Service metadata', extraField(service.metadata, ['name', 'namespace', 'labels', 'annotations'])],
    ['Service spec', extraField(service.spec, ['selector', 'ports', 'type'])],
  ];
  const field = fields.find(([, key]) => key);
  if (field) return { reason: `Browser provisioning does not support ${field[0]} field ${field[1]}.` };
  const port = Array.isArray(service.spec?.ports) && service.spec.ports.length === 1 ? service.spec.ports[0] : undefined;
  if (!port || port.port !== 80 || (port.targetPort ?? 80) !== 80 || (port.protocol ?? 'TCP') !== 'TCP' ||
      (service.spec?.type ?? 'ClusterIP') !== 'ClusterIP' || extraField(port, ['port', 'targetPort', 'protocol', 'name'])) {
    return { reason: 'The browser workload requires a ClusterIP Service and web container on TCP port 80.' };
  }
}

function manifestSignature(manifest: CustomerResource['manifest']) {
  let normalized = manifest;
  if (manifest.kind === 'Deployment' && manifest.spec?.template.spec) {
    const template = manifest.spec.template;
    normalized = { ...manifest, spec: { ...manifest.spec, replicas: 1, template: { ...template, spec: {
      ...template.spec!, containers: template.spec!.containers.map((container) => ({
        ...container, ports: container.ports?.map((port) => ({ ...port, protocol: 'TCP' })),
      })),
    } } } };
  } else if (manifest.kind === 'Service') {
    normalized = { ...manifest, spec: { ...manifest.spec, type: 'ClusterIP',
      ports: manifest.spec?.ports?.map((port) => ({ ...port, targetPort: 80, protocol: 'TCP' })) } };
  }
  return JSON.stringify(stableManifest(normalized));
}

export function inspectCustomerPlan(node: RenderedNode, configurationLimit?: BrowserPlanLimits): CustomerPlan {
  if (node.error) return { blocked: { reason: node.error } };
  if (configurationLimit?.form) return unsupported(configurationLimit.form);
  if (node.namespace !== CUSTOMER_NAMESPACE) return unsupported('Browser workloads must be in the customers namespace.');
  const pending = new Map<string, CustomerResource>();
  const excluded = new Map<string, UnprovisionedPlan>();
  for (const object of node.objects) {
    const manifest = object.manifest as CustomerResource['manifest'] | undefined;
    let issue: UnprovisionedPlan | undefined;
    const policy = configurationLimit?.resources?.get(object.id);
    if (object.error || object.skippedFor || !manifest) {
      issue = { reason: object.error ?? `Dependency ${object.skippedFor ?? object.id} did not render.` };
    } else if (policy) {
      issue = { reason: policy };
    } else if (manifest.metadata?.namespace !== node.namespace) {
      issue = { reason: 'Browser workloads must be in the customers namespace.' };
    } else if (!sandboxLabel.test(manifest.metadata?.name ?? '')) {
      issue = { reason: 'Browser resources require a valid Kubernetes name.' };
    } else if (manifest.metadata.annotations?.['lynq.sh/deletion-policy'] === 'Retain') {
      issue = { reason: 'The browser simulator does not provision resources with deletionPolicy: Retain.' };
    } else if (manifest.kind === 'Deployment' && manifest.apiVersion === 'apps/v1') {
      issue = inspectDeployment(manifest);
    } else if (manifest.kind === 'Service' && manifest.apiVersion === 'v1') {
      issue = inspectService(manifest);
    } else if (manifest.kind === 'ConfigMap' && manifest.apiVersion === 'v1') {
      if (extraField(manifest, ['kind', 'apiVersion', 'metadata', 'data']) ||
          Object.values(record(manifest.data)).some((value) => typeof value !== 'string')) {
        issue = { reason: 'The browser simulator supports ConfigMaps with string data.' };
      }
    } else {
      issue = { reason: `${object.kind} has no runtime in this browser cluster.` };
    }
    if (issue) excluded.set(object.id, issue);
    else if (manifest) pending.set(object.id, { id: object.id, manifest, dependsOn: object.dependIds ?? [], signature: manifestSignature(manifest) });
  }

  const resources: CustomerResource[] = [];
  // Resolve ConfigMap inputs before materializing container environments.
  // A Service selector alone is not a provisioning dependency in Kubernetes.
  for (const resource of pending.values()) {
    const manifest = resource.manifest;
    const dependencies = new Set(resource.dependsOn);
    if (manifest.kind === 'Deployment') {
      for (const ref of configMapReferences(manifest)) {
        const config = [...pending.values()].find(({ manifest }) => manifest.kind === 'ConfigMap' && manifest.metadata.name === ref.name);
        if (config) dependencies.add(config.id);
        else if (!ref.optional) excluded.set(resource.id, { blocked: true, reason: `ConfigMap ${ref.name} is required by Deployment ${manifest.metadata?.name}.` });
      }
    }
    resource.dependsOn = [...dependencies];
  }
  const ordered = new Set<string>();
  while (pending.size) {
    let advanced = false;
    for (const [id, resource] of pending) {
      const blockedBy = resource.dependsOn.find((dependency) => excluded.has(dependency) ||
        !pending.has(dependency) && !ordered.has(dependency));
      if (blockedBy && !excluded.has(id)) excluded.set(id, { blocked: true, reason: `Dependency ${blockedBy} cannot be provisioned in the browser.` });
      if (excluded.has(id) || resource.dependsOn.every((dependency) => ordered.has(dependency))) {
        if (!excluded.has(id)) {
          resources.push(resource);
          ordered.add(id);
        }
        pending.delete(id);
        advanced = true;
      }
    }
    if (!advanced) {
      for (const id of pending.keys()) excluded.set(id, { blocked: true, reason: 'The browser could not order these resource dependencies.' });
      break;
    }
  }
  if (!resources.length) return { blocked: excluded.values().next().value ?? { reason: 'This LynqNode has no resources the browser can provision.' } };
  const plannedOnly = Object.fromEntries(excluded);
  return { target: { customer: node.uid, name: node.name, resources, node, plannedOnly,
    signature: JSON.stringify([resources.map(({ id, dependsOn, signature }) => [id, dependsOn, signature]), plannedOnly]) } };
}
