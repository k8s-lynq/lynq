import {
  BaseImage, Cluster,
  type ClusterInformerResources, type ProcessContext, type CoreV1Event, type V1Deployment, type V1EndpointSlice, type V1Namespace, type V1Node, type V1Pod, type V1ReplicaSet, type V1Service,
} from '@ngrok/webernetes';
import {
  CUSTOMER_IMAGES, CUSTOMER_NAMESPACE, browserResourceKey,
  type CustomerResource, type Deployment, type Service, type RuntimeConfigMap,
  type CustomerReadiness, type CustomerResponse, type CustomerTarget, type CustomerLifecycle, type ClusterActivity, type ClusterTopology, type ObservedWorkloads,
} from './customer-workloads';

class CustomerWeb extends BaseImage {
  static readonly imageName = 'nginx';
  static readonly imageVersion: string = CUSTOMER_IMAGES[0].split(':')[1];
  readonly defaultCommand = ['serve-customer'];

  override async exec(ctx: ProcessContext, argv: readonly string[]) {
    if (argv[0] !== 'serve-customer') return super.exec(ctx, argv);
    const customer = ctx.pod.labels.get('lynq.sh/playground-customer') ?? '';
    const plan = ctx.pod.labels.get('plan') ?? ctx.env.get('PLAN') ?? '';
    const publicUrl = ctx.env.get('PUBLIC_URL');
    const image = `nginx:${(this.constructor as typeof CustomerWeb).imageVersion}`;
    // Model a short cold start inside the workload; the Service probe still determines readiness.
    await ctx.sleep(520);
    ctx.listenHttp(80, async (_context, request) => {
      if (request.url.pathname !== '/' && request.url.pathname !== '/readyz') return { status: 404, body: 'Not found' };
      return {
        status: 200,
        header: { 'content-type': ['application/json'] },
        body: JSON.stringify({ customer, plan, image, pod: ctx.pod.name, ...(publicUrl ? { publicUrl } : {}) }),
      };
    });
    return ctx.waitUntilKilled();
  }
}

class CustomerWebNext extends CustomerWeb {
  static override readonly imageVersion = CUSTOMER_IMAGES[1].split(':')[1];
}

const namespace = CUSTOMER_NAMESPACE;
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
const isReady = (pod: V1Pod) => !pod.metadata?.deletionTimestamp && pod.status?.conditions?.some((c) => c.type === 'Ready' && c.status === 'True');
const resourceKey = (ns: string, name: string) => `${ns}/${name}`;
const objectIdentity = (metadata: V1Pod['metadata']) => ({
  uid: metadata?.uid,
  owner: metadata?.ownerReferences?.find((ref) => ref.controller)?.uid,
  createdAt: timestamp(metadata?.creationTimestamp),
});
const timestamp = (d?: Date) => d === undefined ? undefined : +new Date(d);

type Probe = {
  receipt: string;
  attempts: number;
  state: 'checking' | 'passed' | 'failed';
  error?: string;
  timer?: number;
};

type AppliedResource = { resource: CustomerResource; signature?: string; generation?: number };

type Operation = {
  target: CustomerTarget;
  lifecycle: CustomerLifecycle;
  cancel: AbortController;
};

// Give each real browser-sync milestone a chance to paint. This is presentation
// pacing; observations, dependency gates and HTTP authorization use cluster state.
const stageDwellMs = 360;
const observationDeadlineMs = 12_000;

export class CustomerCluster {
  private readonly cluster = new Cluster({ nodes: 1, seed: 19 });
  private readonly pods = new Map<string, V1Pod>();
  private readonly deployments = new Map<string, V1Deployment>();
  private readonly services = new Map<string, V1Service>();
  private readonly replicasets = new Map<string, V1ReplicaSet>();
  private readonly namespaces = new Map<string, V1Namespace>();
  private readonly nodes = new Map<string, V1Node>();
  private readonly slices = new Map<string, V1EndpointSlice>();
  private readonly events = new Map<string, ClusterActivity>();
  private observationSequence = 0;
  private readonly phases = new Map<string, CustomerReadiness['phase']>();
  private readonly applied = new Map<string, Map<string, AppliedResource>>();
  private readonly owners = new Map<string, string>();
  private readonly configMaps = new Map<string, RuntimeConfigMap>();
  private readonly operations = new Map<string, Operation>();
  private readonly workers = new Set<string>();
  private readonly waiters = new Set<() => void>();
  private readonly probes = new Map<string, Probe>();
  private readonly errors = new Map<string, string>();
  private readonly stops: (() => Promise<void>)[] = [];
  private desired = new Map<string, CustomerTarget>();
  private closed = false;
  private stopping?: Promise<void>;
  private revisionQueued = false;
  private failure?: string;

  constructor(private readonly publish: (snapshot: ObservedWorkloads, error?: string) => void) {}

  async start() {
    try {
      // Keep the exact tags rendered by Lynq. Neither image is pulled or executed.
      this.cluster.registerImage(CustomerWeb);
      this.cluster.registerImage(CustomerWebNext);
      await this.cluster.init();
      if (this.closed) return;
      await this.cluster.apply([{ apiVersion: 'v1', kind: 'Namespace', metadata: { name: namespace } }]);
      if (this.closed) return;
      this.watch('deployments', this.deployments);
      this.watch('services', this.services);
      this.watch('pods', this.pods);
      this.watch('endpointslices', this.slices);
      this.watch('replicasets', this.replicasets);
      this.watch('namespaces', this.namespaces);
      this.watch('nodes', this.nodes);
      const events = this.cluster.informer('events', (change, event) => {
        if (!this.closed && change !== 'delete') this.recordEvent(event);
      }, { onError: (error) => {
        if (!this.closed) this.record({ key: 'events-watch', source: 'Observer', at: +this.cluster.clock.now(),
          reason: 'Event watch unavailable', message: errorMessage(error), warning: true });
      } });
      this.stops.push(() => events.stop());
      this.refresh();
    } catch (error) {
      if (!this.closed) throw error;
    }
  }

  private record(event: ClusterActivity) {
    this.events.delete(event.key);
    this.events.set(event.key, event);
    if (this.events.size > 48) this.events.delete(this.events.keys().next().value!);
    this.refresh();
  }

  private recordEvent(event: CoreV1Event) {
    const id = event.metadata.uid ?? event.metadata.name;
    if (!id) return;
    const { involvedObject } = event;
    const at = event.series?.lastObservedTime ?? event.lastTimestamp ?? event.eventTime ??
      event.firstTimestamp ?? event.metadata.creationTimestamp;
    this.record({
      key: `k8s/${event.metadata.namespace ?? ''}/${id}`, source: 'Kubernetes', at: timestamp(at),
      namespace: involvedObject.namespace ?? event.metadata.namespace,
      object: involvedObject.name && `${involvedObject.kind ?? 'Object'}/${involvedObject.name}`,
      reason: event.reason ?? 'Event', message: event.message, warning: event.type === 'Warning',
      count: event.series?.count ?? event.count,
    });
  }

  private watch<T extends Exclude<keyof ClusterInformerResources, 'events'>>(
    kind: T,
    cache: Map<string, ClusterInformerResources[T]>,
  ) {
    const informer = this.cluster.informer(kind, (event, object) => {
      const name = object.metadata?.name;
      if (!name || this.closed) return;
      const key = resourceKey(object.metadata?.namespace ?? '', name);
      const before = cache.get(key);
      if (event === 'delete') {
        cache.delete(key);
        if (before && kind === 'endpointslices' && object.metadata?.namespace === namespace) {
          const service = object.metadata.labels?.['kubernetes.io/service-name'];
          if (service && this.hasManagedService(service)) this.observe(`Service/${service}`, 'EndpointSlice removed');
        }
      } else {
        cache.set(key, object);
        if (object.metadata?.namespace === namespace) {
          if (kind === 'pods') this.observePod(object as V1Pod, before as V1Pod | undefined);
          if (kind === 'endpointslices') this.observeEndpoints(object as V1EndpointSlice, before as V1EndpointSlice | undefined);
        }
      }
      for (const wake of this.waiters) wake();
      this.refresh();
    }, { onError: (error) => {
      if (this.closed) return;
      this.failure = `Cluster watch failed: ${errorMessage(error)}`;
      for (const wake of this.waiters) wake();
      this.refresh();
    } });
    this.stops.push(() => informer.stop());
  }

  private hasManagedService(name: string) {
    return [...this.operations.values()].some(({ target }) =>
      target.resources.some(({ manifest }) => manifest.kind === 'Service' && manifest.metadata?.name === name));
  }

  private observePod(pod: V1Pod, before?: V1Pod) {
    const app = pod.metadata?.labels?.['lynq.sh/playground-node'];
    const name = pod.metadata?.name;
    if (!app || !name || !this.operations.has(app)) return;
    const node = pod.spec?.nodeName;
    if (node && node !== before?.spec?.nodeName) this.observe(`Pod/${name}`, 'Pod placement observed', node);
    if (isReady(pod) && (!before || !isReady(before))) this.observe(`Pod/${name}`, 'Pod ready observed');
  }

  private observeEndpoints(slice: V1EndpointSlice, before?: V1EndpointSlice) {
    const name = slice.metadata?.labels?.['kubernetes.io/service-name'];
    if (!name || !this.hasManagedService(name)) return;
    const endpoints = (value?: V1EndpointSlice) => value?.endpoints.filter(({ conditions }) => conditions?.ready && !conditions.terminating)
      .map(({ targetRef, addresses }) => targetRef?.uid ?? addresses.join(',')).sort() ?? [];
    const next = endpoints(slice);
    if (JSON.stringify(next) !== JSON.stringify(endpoints(before))) {
      this.observe(`Service/${name}`, 'EndpointSlice changed', `${next.length} ready in this slice`);
    }
  }

  private observe(object: string, reason: string, message?: string) {
    this.record({ key: `observed/${++this.observationSequence}`, source: 'Observer', at: Date.now(), namespace, object, reason, message });
  }

  /** `held`: LynqNodes that fail to render. Like the operator, they keep what was applied before. */
  setDesired(targets: readonly CustomerTarget[], held: readonly string[] = []) {
    if (this.closed || this.failure) return;
    const next = new Map(targets.map((target) => {
      const previous = this.desired.get(target.name);
      return [target.name, previous?.signature === target.signature ? previous : target];
    }));
    const previous = this.desired;
    for (const name of held) {
      const before = previous.get(name);
      if (before && !next.has(name)) next.set(name, before);
    }
    this.desired = next;
    for (const name of new Set([...previous.keys(), ...next.keys()])) {
      const target = next.get(name);
      const before = previous.get(name);
      if (target === before) continue;
      this.operations.get(name)?.cancel.abort();
      this.errors.delete(name);
      this.cancelProbe(name);
      const plan = target ?? before!;
      const action = target ? this.applied.get(name)?.size ? 'update' : 'create' : 'delete';
      const operation: Operation = {
        target: plan, cancel: new AbortController(),
        lifecycle: { node: plan.node, action, stage: action === 'delete' ? 'deleting' : 'planning' },
      };
      this.operations.set(name, operation);
      this.activity(name, 'LynqNode', action === 'create' ? 'LynqNode planned' : action === 'update' ? 'LynqNode update planned' : 'LynqNode terminating');
      void this.reconcile(name);
    }
  }

  private activity(name: string, kind: 'LynqNode' | CustomerResource['manifest']['kind'], reason: string, message?: string, warning = false) {
    if (!this.closed) this.record({ key: `sync/${++this.observationSequence}`, source: 'Browser sync', namespace,
      object: `${kind}/${name}`, reason, message, warning, at: Date.now() });
  }

  private change(operation: Operation, stage: CustomerLifecycle['stage'], resource?: CustomerLifecycle['resource']) {
    operation.lifecycle = { ...operation.lifecycle, stage, resource };
    this.refresh();
  }

  private wait(operation: Operation, predicate?: () => boolean): Promise<boolean> {
    const { signal } = operation.cancel;
    if (signal.aborted || this.closed || this.failure) return Promise.resolve(false);
    if (predicate?.()) return Promise.resolve(true);
    return new Promise((resolve, reject) => {
      const complete = (error?: Error) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        this.waiters.delete(wake);
        if (error) reject(error);
        else resolve(!signal.aborted && !this.closed && !this.failure);
      };
      const abort = () => complete();
      const wake = () => {
        if (this.failure || predicate?.()) complete();
      };
      const timer = setTimeout(() => complete(predicate ? new Error('The browser cluster did not confirm the expected state.') : undefined),
        predicate ? observationDeadlineMs : stageDwellMs);
      signal.addEventListener('abort', abort, { once: true });
      if (predicate) this.waiters.add(wake);
    });
  }

  private deploymentReady(manifest: Deployment, applied?: AppliedResource) {
    const deployment = this.deployments.get(resourceKey(namespace, manifest.metadata!.name!));
    const status = deployment?.status;
    const replicas = manifest.spec?.replicas ?? 1;
    return !!deployment && (deployment.metadata?.generation ?? 0) >= (applied?.generation ?? 0) &&
      !!status && (status.observedGeneration ?? 0) >= (deployment.metadata?.generation ?? 0) &&
      status.readyReplicas === replicas && status.updatedReplicas === replicas &&
      status.availableReplicas === replicas && status.replicas === replicas;
  }

  private runtimeDeployment(manifest: Deployment, target: CustomerTarget): Deployment {
    const spec = manifest.spec!;
    const template = spec.template;
    const templateSpec = template.spec!;
    const containers = templateSpec.containers.map((container) => {
      // Webernetes does not resolve ConfigMap references. Materialize the
      // variables when a new Pod template is applied, as env is fixed at startup.
      const imported = new Map<string, string>();
      const configData = (ref: { name?: string; optional?: boolean }) => {
        const config = this.configMaps.get(resourceKey(namespace, ref.name ?? ''));
        if (!config && !ref.optional) throw new Error(`ConfigMap ${ref.name} was not applied.`);
        return config?.manifest.data ?? {};
      };
      for (const source of container.envFrom ?? []) {
        if (!source.configMapRef) continue;
        for (const [name, value] of Object.entries(configData(source.configMapRef))) {
          imported.set((source.prefix ?? '') + name, value.replaceAll('$', () => '$$'));
        }
      }
      const explicit = (container.env ?? []).flatMap((entry) => {
        const ref = entry.valueFrom?.configMapKeyRef;
        if (!ref) return [entry];
        const value = configData(ref)[ref.key];
        if (value === undefined) {
          if (ref.optional) return [];
          throw new Error(`ConfigMap ${ref.name} has no key ${ref.key}.`);
        }
        return [{ name: entry.name, value: value.replaceAll('$', () => '$$') }];
      });
      for (const { name } of explicit) imported.delete(name);
      const { envFrom: _references, ...rest } = container;
      const env = [...[...imported].map(([name, value]) => ({ name, value })), ...explicit];
      return { ...rest, ...(env.length ? { env } : {}) };
    });
    const labels = { ...template.metadata?.labels,
      'lynq.sh/playground-customer': target.customer, 'lynq.sh/playground-node': target.name };
    return { ...manifest, spec: { ...spec, template: { ...template,
      metadata: { ...template.metadata, labels }, spec: { ...templateSpec, containers },
    } } };
  }

  private async apply(name: string, operation: Operation, applied: Map<string, AppliedResource>) {
    const { target, cancel: { signal } } = operation;
    const desiredKeys = new Set(target.resources.map(({ manifest }) => browserResourceKey(manifest)));
    // A resource that fails to render, or is skipped for one that does, keeps its last applied state.
    const kept = new Set(target.node.objects.filter(({ error, skippedFor }) => error || skippedFor).map(({ id }) => id));
    const stale = [...applied].filter(([key, { resource }]) => !desiredKeys.has(key) && !kept.has(resource.id));
    if (!await this.removeResources(name, operation, applied, stale)) return;

    for (const resource of target.resources) {
      if (signal.aborted || this.closed || this.failure) return;
      const { manifest, signature } = resource;
      const { kind } = manifest;
      const key = browserResourceKey(manifest);
      if (applied.get(key)?.signature === signature) continue;
      const dependencies = target.resources.filter((dependency) =>
        resource.dependsOn.includes(dependency.id) && dependency.manifest.kind === 'Deployment');
      const dependenciesReady = () => dependencies.every(({ manifest }) =>
        manifest.kind === 'Deployment' && this.deploymentReady(manifest, applied.get(browserResourceKey(manifest))));
      if (!dependenciesReady()) {
        this.change(operation, 'waiting', kind);
        this.activity(name, kind, `${kind} waiting for Deployment`);
        if (!await this.wait(operation, dependenciesReady)) return;
      }

      this.change(operation, 'applying', kind);
      this.activity(name, kind, `Applying ${kind}`);
      if (!await this.wait(operation)) return;
      const canOwn = () => !this.owners.has(key) || this.owners.get(key) === name;
      while (!canOwn()) {
        const owner = this.owners.get(key)!;
        if (this.desired.get(owner)?.resources.some(({ manifest }) => browserResourceKey(manifest) === key)) {
          throw new Error(`${key} is already managed by LynqNode ${owner}.`);
        }
        this.change(operation, 'waiting', kind);
        this.activity(name, kind, `Waiting for LynqNode ${owner} to release ${key}`);
        if (!await this.wait(operation, canOwn)) return;
        this.change(operation, 'applying', kind);
      }

      // Retain ownership if an API write partially succeeds or is superseded.
      const entry: AppliedResource = { resource };
      this.owners.set(key, name);
      applied.set(key, entry);
      if (kind === 'ConfigMap') {
        const configKey = resourceKey(namespace, manifest.metadata.name);
        const previous = this.configMaps.get(configKey);
        this.configMaps.set(configKey, { name: manifest.metadata.name, namespace,
          createdAt: previous?.createdAt ?? Date.now(), lynqNode: name, manifest });
      } else if (kind === 'Deployment') {
        const [deployment] = await this.cluster.apply([this.runtimeDeployment(manifest, target)]);
        entry.generation = deployment.metadata?.generation;
      } else {
        await this.cluster.apply([manifest]);
      }
      entry.signature = signature;
      if (signal.aborted || this.closed || this.failure) return;
      this.activity(name, kind, `${kind} applied`);
    }
    if (!signal.aborted && !this.closed && !this.failure) this.change(operation, 'observing');
  }

  private async removeResources(owner: string, operation: Operation, applied: Map<string, AppliedResource>,
    entries: [string, AppliedResource][]) {
    const order = { Deployment: 0, Service: 1, ConfigMap: 2 };
    const governed = entries.sort(([, a], [, b]) => order[a.resource.manifest.kind] - order[b.resource.manifest.kind]);
    for (const [key, entry] of governed) {
      const { manifest } = entry.resource;
      const { kind } = manifest;
      this.change(operation, 'deleting', kind);
      this.activity(owner, kind, `Deleting ${kind}`);
      if (!await this.wait(operation)) return false;
      const name = manifest.metadata!.name!;
      const address = resourceKey(namespace, name);
      const deploymentUID = kind === 'Deployment' ? this.deployments.get(address)?.metadata?.uid : undefined;
      // A newer reconciliation must reapply this resource if it interrupts deletion.
      entry.signature = undefined;
      try {
        if (kind === 'ConfigMap') this.configMaps.delete(address);
        else if (kind === 'Service') await this.cluster.api.corev1.deleteNamespacedService({ name, namespace });
        else await this.cluster.api.appsv1.deleteNamespacedDeployment({ name, namespace, propagationPolicy: 'Background' });
      } catch (error) {
        if (!(error instanceof Error) || error.name !== 'NotFound') throw error;
      }
      const gone = () => {
        if (kind === 'ConfigMap') return !this.configMaps.has(address);
        if (kind === 'Service') return !this.services.has(address) && ![...this.slices.values()].some((slice) =>
          slice.metadata?.namespace === namespace && slice.metadata.labels?.['kubernetes.io/service-name'] === name);
        return !this.deployments.has(address) && (!deploymentUID || ![...this.replicasets.values()].some((set) =>
          set.metadata?.ownerReferences?.some((ref) => ref.uid === deploymentUID)));
      };
      if (!await this.wait(operation, gone)) return false;
      applied.delete(key);
      this.owners.delete(key);
      for (const wake of this.waiters) wake();
      this.activity(owner, kind, `${kind} removed`);
    }
    return true;
  }

  private async remove(name: string, operation: Operation, applied: Map<string, AppliedResource>) {
    const hadResources = applied.size > 0;
    if (!await this.removeResources(name, operation, applied, [...applied])) return;
    if (!await this.wait(operation, () => ![...this.pods.values()].some((pod) =>
      pod.metadata?.namespace === namespace && pod.metadata.labels?.['lynq.sh/playground-node'] === name))) return;
    this.change(operation, 'deleting');
    if (hadResources && !await this.wait(operation)) return;
    this.applied.delete(name);
    this.operations.delete(name);
    this.activity(name, 'LynqNode', hadResources ? 'LynqNode cleanup complete' : 'LynqNode plan cancelled');
  }

  private async reconcile(name: string) {
    if (this.workers.has(name)) return;
    this.workers.add(name);
    try {
      let operation: Operation | undefined;
      while (!this.closed && !this.failure) {
        const latest = this.operations.get(name);
        if (!latest || latest === operation) break;
        operation = latest;
        const applied = this.applied.get(name) ?? new Map();
        this.applied.set(name, applied);
        try {
          if (!await this.wait(operation)) continue;
          if (operation.lifecycle.action === 'delete') await this.remove(name, operation, applied);
          else await this.apply(name, operation, applied);
        } catch (error) {
          if (operation.cancel.signal.aborted || this.closed) continue;
          this.errors.set(name, errorMessage(error));
          this.change(operation, 'failed', operation.lifecycle.resource);
          this.activity(name, operation.lifecycle.resource ?? 'LynqNode', 'Browser sync failed', errorMessage(error), true);
        }
      }
    } finally {
      this.workers.delete(name);
    }
  }

  private endpoints(name: string, ns = namespace) {
    return [...this.slices.values()].filter((slice) => slice.metadata?.namespace === ns && slice.metadata.labels?.['kubernetes.io/service-name'] === name)
      .flatMap((slice) => slice.endpoints.filter((end) => end.conditions?.ready && !end.conditions?.terminating));
  }

  private status(target: CustomerTarget): CustomerReadiness {
    const plans = Object.keys(target.plannedOnly).length;
    const failed = this.errors.get(target.name);
    if (failed) return { phase: 'failed', error: failed, plannedOnly: plans };
    const applied = this.applied.get(target.name);
    const deployments = target.resources.flatMap(({ manifest }) => manifest.kind === 'Deployment' ? [manifest] : []);
    const services = target.resources.flatMap(({ manifest }) => manifest.kind === 'Service' ? [manifest] : []);
    const ready = [...this.pods.values()].filter((pod) => pod.metadata?.namespace === namespace &&
      pod.metadata.labels?.['lynq.sh/playground-node'] === target.name && isReady(pod));
    const readyUID = new Set(ready.map((pod) => pod.metadata?.uid));
    const serviceReady = (service: Service) => {
      const name = service.metadata!.name!;
      const endpoints = this.endpoints(name);
      return !!this.services.get(resourceKey(namespace, name))?.spec?.clusterIP &&
        endpoints.length > 0 && endpoints.every(({ targetRef }) => targetRef?.uid && readyUID.has(targetRef.uid));
    };
    if (!target.resources.every(({ manifest, signature }) => applied?.get(browserResourceKey(manifest))?.signature === signature) ||
        !deployments.every((deployment) => this.deploymentReady(deployment, applied?.get(browserResourceKey(deployment)))) ||
        !services.every(serviceReady)) {
      this.cancelProbe(target.name);
      const blockedPod = [...this.pods.values()].find((pod) => pod.metadata?.namespace === namespace &&
        pod.metadata.labels?.['lynq.sh/playground-node'] === target.name &&
        (pod.status?.phase === 'Failed' || pod.status?.containerStatuses?.some((c) =>
          /^(CrashLoopBackOff|ErrImagePull|ImagePullBackOff|CreateContainerConfigError)$/.test(c.state?.waiting?.reason ?? ''))));
      return blockedPod ? { phase: 'failed', error: `Pod ${blockedPod.metadata?.name} could not start.`, plannedOnly: plans } :
        { phase: 'pending', plannedOnly: plans };
    }

    const service = services[0]?.metadata?.name;
    if (!service) return { phase: 'ready', plannedOnly: plans };
    const endpoint = `http://${service}.${namespace}.svc.cluster.local`;
    const receipt = JSON.stringify([target.signature, this.services.get(resourceKey(namespace, service))?.metadata?.uid, ...[...readyUID].sort()]);
    let probe = this.probes.get(target.name);
    if (probe?.receipt !== receipt) {
      this.cancelProbe(target.name);
      probe = { receipt, attempts: 0, state: 'checking' };
      this.probes.set(target.name, probe);
      void this.probe(target, endpoint, probe);
    }
    if (probe.state === 'failed') return { phase: 'failed', error: probe.error, plannedOnly: plans };
    return probe.state === 'passed' ? { phase: 'ready', endpoint, receipt, service, plannedOnly: plans } : { phase: 'pending', plannedOnly: plans };
  }

  private async request(target: CustomerTarget, endpoint: string, path: string) {
    const response = await this.cluster.fetch(endpoint + path);
    if (response.status !== 200) throw new Error(`Service returned HTTP ${response.status}.`);
    const body = JSON.parse(response.body);
    const pod = typeof body.pod === 'string' ? this.pods.get(resourceKey(namespace, body.pod)) : undefined;
    if (body.customer !== target.customer || pod?.metadata?.labels?.['lynq.sh/playground-node'] !== target.name ||
        !pod.status?.containerStatuses?.some(({ image }) => image === body.image)) {
      throw new Error('Service did not answer for the expected customer and version.');
    }
    return response;
  }

  private async probe(target: CustomerTarget, endpoint: string, probe: Probe) {
    probe.attempts++;
    try {
      await this.request(target, endpoint, '/readyz');
      if (this.closed || this.probes.get(target.name) !== probe) return;
      probe.state = 'passed';
      this.refresh();
    } catch (error) {
      if (this.closed || this.probes.get(target.name) !== probe) return;
      // The EndpointSlice and DNS watchers can see a change before kube-proxy programs it.
      if (probe.attempts < 5) {
        probe.timer = this.cluster.clock.setTimeout(() => void this.probe(target, endpoint, probe), 180);
        return;
      }
      probe.state = 'failed';
      probe.error = `Service check failed: ${errorMessage(error)}`;
      this.refresh();
    }
  }

  async open(name: string, receipt: string): Promise<CustomerResponse> {
    const target = this.desired.get(name);
    const ready = target && this.status(target);
    if (this.closed || this.failure || !target || !ready?.endpoint || ready.receipt !== receipt) throw new Error('The Service is no longer reachable.');
    const response = await this.request(target, ready.endpoint, '/').catch((error: unknown) => {
      const probe = this.probes.get(name);
      if (!this.closed && probe?.receipt === receipt) {
        probe.state = 'failed';
        probe.error = `Service request failed: ${errorMessage(error)}`;
        this.refresh();
      }
      throw error;
    });
    if (this.closed || this.desired.get(name) !== target || this.status(target).receipt !== receipt) throw new Error('The Service changed while the request was running.');
    return { endpoint: ready.endpoint, status: response.status, body: response.body, receipt };
  }

  private cancelProbe(name: string) {
    const probe = this.probes.get(name);
    if (probe?.timer !== undefined) this.cluster.clock.clearTimeout(probe.timer);
    this.probes.delete(name);
  }

  private refresh() {
    if (this.closed || this.revisionQueued) return;
    this.revisionQueued = true;
    queueMicrotask(() => {
      this.revisionQueued = false;
      if (this.closed) return;
      const apps = this.failure ? {} : Object.fromEntries([...this.desired.values()].map((target) =>
        [target.name, { ...this.status(target), signature: target.signature }],
      ));
      for (const name of this.phases.keys()) if (!this.desired.has(name)) this.phases.delete(name);
      for (const [name, { phase, error }] of Object.entries(apps)) {
        const previous = this.phases.get(name);
        this.phases.set(name, phase);
        if (previous === phase || phase === 'pending') continue;
        this.record({
          key: `probe/${name}/${++this.observationSequence}`, source: 'Observer', namespace, object: `Service/${name}`, at: +this.cluster.clock.now(),
          reason: phase === 'ready' ? 'HTTP probe passed' : 'Workload failed', message: error, warning: phase === 'failed',
        });
      }
      const topology: ClusterTopology = {
        configMaps: [...this.configMaps.values()],
        nodes: [...this.nodes.values()].flatMap(({ metadata, status }) => metadata?.name ? [{
          name: metadata.name, ready: status?.conditions?.some((condition) => condition.type === 'Ready' && condition.status === 'True') ?? false,
        }] : []),
        namespaces: [...this.namespaces.values()].flatMap(({ metadata, status }) => metadata?.name ? [{
          name: metadata.name, phase: status?.phase ?? '',
        }] : []),
        replicasets: [...this.replicasets.values()].flatMap(({ metadata }) => metadata?.name && metadata.namespace ? [{
          name: metadata.name, namespace: metadata.namespace, app: metadata.labels?.app, ...objectIdentity(metadata),
        }] : []),
        pods: [...this.pods.values()].flatMap((pod) => {
          const metadata = pod.metadata;
          if (!metadata?.name || !metadata.namespace) return [];
          const containers = pod.status?.containerStatuses ?? [];
          return [{
            name: metadata.name, namespace: metadata.namespace, ...objectIdentity(metadata),
            app: metadata.labels?.app ?? '', node: pod.spec?.nodeName,
            phase: metadata.deletionTimestamp ? 'Terminating' : pod.status?.phase ?? 'Pending',
            ready: containers.filter((c) => c.ready).length, total: pod.spec?.containers.length ?? 0,
            restarts: containers.reduce((n, c) => n + c.restartCount, 0),
          }];
        }),
        deployments: [...this.deployments.values()].flatMap(({ metadata, spec, status }) => metadata?.name && metadata.namespace ? [{
          name: metadata.name, namespace: metadata.namespace, ...objectIdentity(metadata),
          replicas: spec?.replicas ?? 0, ready: status?.readyReplicas ?? 0, updated: status?.updatedReplicas ?? 0, available: status?.availableReplicas ?? 0,
          labels: spec?.template.metadata?.labels ?? {},
          lynqNode: this.owners.get(`Deployment/${metadata.namespace}/${metadata.name}`),
        }] : []),
        services: [...this.services.values()].flatMap(({ metadata, spec }) => {
          if (!metadata?.name || !metadata.namespace) return [];
          const endpoints = this.endpoints(metadata.name, metadata.namespace);
          return [{
            name: metadata.name, namespace: metadata.namespace, ...objectIdentity(metadata),
            lynqNode: this.owners.get(`Service/${metadata.namespace}/${metadata.name}`),
            ip: spec?.clusterIP ?? '<none>', type: spec?.type ?? 'ClusterIP',
            ports: spec?.ports?.map((port) => `${port.port}/${port.protocol ?? 'TCP'}`).join(',') ?? '<none>',
            selector: spec?.selector ?? {}, readyEndpoints: endpoints.length,
            endpoints: endpoints.map(({ targetRef, addresses }) => ({ uid: targetRef?.uid, name: targetRef?.name, addresses })),
          }];
        }),
      };
      const manifestEntries = (kind: string, apiVersion: string,
        cache: ReadonlyMap<string, { metadata?: { namespace?: string } }>) =>
        [...cache].filter(([, resource]) => resource.metadata?.namespace === namespace)
          .map(([key, resource]) => [`${kind}/${key}`, { ...resource, kind, apiVersion }] as const);
      this.publish({
        apps, topology,
        manifests: Object.fromEntries([
          ...manifestEntries('Deployment', 'apps/v1', this.deployments),
          ...manifestEntries('ReplicaSet', 'apps/v1', this.replicasets),
          ...manifestEntries('Service', 'v1', this.services),
          ...manifestEntries('Pod', 'v1', this.pods),
          ...manifestEntries('EndpointSlice', 'discovery.k8s.io/v1', this.slices),
          ...[...this.configMaps].map(([key, config]) => [`ConfigMap/${key}`, config.manifest] as const),
        ]), events: [...this.events.values()],
        lifecycle: Object.fromEntries([...this.operations].map(([name, { lifecycle }]) => [name, lifecycle])),
        // These arrays back the existing namespace-scoped kubectl commands and row inspector.
        pods: topology.pods.filter((pod) => pod.namespace === namespace),
        deployments: topology.deployments.filter((deployment) => deployment.namespace === namespace),
        services: topology.services.filter((service) => service.namespace === namespace),
      }, this.failure);
    });
  }

  close() {
    if (this.stopping) return this.stopping;
    this.closed = true;
    for (const operation of this.operations.values()) operation.cancel.abort();
    for (const name of this.probes.keys()) this.cancelProbe(name);
    this.stopping = Promise.allSettled(this.stops.map((stop) => stop())).then(() => this.cluster.close());
    return this.stopping;
  }
}
