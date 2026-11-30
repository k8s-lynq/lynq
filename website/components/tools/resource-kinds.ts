/**
 * The LynqForm resource arrays, in the order LynqFormSpec declares them
 * (api/v1/lynqform_types.go). Both tools read this list, so a resource type the CRD
 * accepts is never silently dropped by one of them.
 */
export const RESOURCE_KINDS = [
  { field: 'serviceAccounts', kind: 'ServiceAccount', short: 'ServiceAccount' , apiVersion: 'v1' },
  { field: 'deployments', kind: 'Deployment', short: 'Deployment' , apiVersion: 'apps/v1' },
  { field: 'statefulSets', kind: 'StatefulSet', short: 'StatefulSet' , apiVersion: 'apps/v1' },
  { field: 'daemonSets', kind: 'DaemonSet', short: 'DaemonSet' , apiVersion: 'apps/v1' },
  { field: 'services', kind: 'Service', short: 'Service' , apiVersion: 'v1' },
  { field: 'ingresses', kind: 'Ingress', short: 'Ingress' , apiVersion: 'networking.k8s.io/v1' },
  { field: 'configMaps', kind: 'ConfigMap', short: 'ConfigMap' , apiVersion: 'v1' },
  { field: 'secrets', kind: 'Secret', short: 'Secret' , apiVersion: 'v1' },
  { field: 'persistentVolumeClaims', kind: 'PersistentVolumeClaim', short: 'PVC' , apiVersion: 'v1' },
  { field: 'jobs', kind: 'Job', short: 'Job' , apiVersion: 'batch/v1' },
  { field: 'cronJobs', kind: 'CronJob', short: 'CronJob' , apiVersion: 'batch/v1' },
  { field: 'podDisruptionBudgets', kind: 'PodDisruptionBudget', short: 'PDB' , apiVersion: 'policy/v1' },
  { field: 'networkPolicies', kind: 'NetworkPolicy', short: 'NetworkPolicy' , apiVersion: 'networking.k8s.io/v1' },
  { field: 'horizontalPodAutoscalers', kind: 'HorizontalPodAutoscaler', short: 'HPA' , apiVersion: 'autoscaling/v2' },
  { field: 'namespaces', kind: 'Namespace', short: 'Namespace' , apiVersion: 'v1' },
  { field: 'manifests', kind: 'Manifest (raw)', short: 'Manifest' , apiVersion: '' },
] as const;

export type ResourceField = (typeof RESOURCE_KINDS)[number]['field'];

const BY_FIELD = new Map<string, (typeof RESOURCE_KINDS)[number]>(RESOURCE_KINDS.map((k) => [k.field, k]));

export function kindOf(field: ResourceField): string {
  return BY_FIELD.get(field)?.kind ?? field;
}

export function shortKindOf(field: ResourceField): string {
  return BY_FIELD.get(field)?.short ?? field;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Shared control styles, so both tools look and focus the same way. */
export const ui = {
  button:
    'inline-flex items-center justify-center gap-1.5 rounded-md border border-lynq-border bg-lynq-surface px-3 py-1.5 text-sm font-medium text-lynq-fg transition-colors hover:bg-lynq-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lynq-primary disabled:cursor-not-allowed disabled:opacity-50',
  primary:
    'inline-flex items-center justify-center gap-1.5 rounded-md bg-fd-primary px-3 py-1.5 text-sm font-medium text-fd-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lynq-primary disabled:cursor-not-allowed disabled:opacity-50',
  icon: 'inline-flex size-8 items-center justify-center rounded-md text-lynq-muted transition-colors hover:bg-lynq-surface-muted hover:text-lynq-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lynq-primary',
  input:
    'w-full rounded-md border border-lynq-border bg-lynq-bg px-3 py-2 text-sm text-lynq-fg placeholder:text-lynq-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-lynq-primary',
  label: 'mb-1.5 block text-sm font-medium text-lynq-fg',
  hint: 'mt-1 block text-xs text-lynq-muted',
  panel: 'flex min-w-0 flex-col overflow-hidden rounded-lg border border-lynq-border bg-lynq-surface',
  panelHeader:
    'flex flex-wrap items-center justify-between gap-2 border-b border-lynq-border bg-lynq-surface-muted px-4 py-3',
  textarea:
    'min-h-[22rem] w-full flex-1 resize-y bg-lynq-bg p-4 font-mono text-[0.8125rem] leading-relaxed text-lynq-fg placeholder:text-lynq-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lynq-primary',
} as const;
