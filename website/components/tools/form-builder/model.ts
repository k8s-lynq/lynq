import { Document, parse } from 'yaml';
import { RESOURCE_KINDS, isRecord, type ResourceField } from '../resource-kinds';

/* Enums and defaults mirror TResource in api/v1/common_types.go. */
export const CREATION_POLICIES = ['WhenNeeded', 'Once'] as const;
export const DELETION_POLICIES = ['Delete', 'Retain'] as const;
export const CONFLICT_POLICIES = ['Stuck', 'Force'] as const;
export const PATCH_STRATEGIES = ['apply', 'merge', 'replace'] as const;

export type CreationPolicy = (typeof CREATION_POLICIES)[number];
export type DeletionPolicy = (typeof DELETION_POLICIES)[number];
export type ConflictPolicy = (typeof CONFLICT_POLICIES)[number];
export type PatchStrategy = (typeof PATCH_STRATEGIES)[number];

export const DEFAULT_TIMEOUT = 300; // +kubebuilder:default=300
export const MIN_TIMEOUT = 1; // +kubebuilder:validation:Minimum=1
export const MAX_TIMEOUT = 3600; // +kubebuilder:validation:Maximum=3600

export type FormResource = {
  type: ResourceField;
  id: string;
  nameTemplate: string;
  dependIds: string[];
  creationPolicy: CreationPolicy;
  deletionPolicy: DeletionPolicy;
  conflictPolicy: ConflictPolicy;
  patchStrategy: PatchStrategy;
  waitForReady: boolean;
  skipOnDependencyFailure: boolean;
  timeoutSeconds: number;
};

export type Draft = Omit<FormResource, 'type'> & { type: ResourceField | '' };

export const DEFAULT_HUB_ID = 'my-hub';
export const FORM_NAME = 'my-form';
const SPEC_PLACEHOLDER = '# Add metadata (labels, annotations) and the resource spec here';
const MANIFEST_PLACEHOLDER = '# Add the whole object: apiVersion, kind, metadata and spec';

export function emptyDraft(): Draft {
  return {
    type: '',
    id: '',
    nameTemplate: '',
    dependIds: [],
    creationPolicy: 'WhenNeeded',
    deletionPolicy: 'Delete',
    conflictPolicy: 'Stuck',
    patchStrategy: 'apply',
    waitForReady: true,
    skipOnDependencyFailure: true,
    timeoutSeconds: DEFAULT_TIMEOUT,
  };
}

/** Returns the reasons a draft cannot be saved; empty when it can. */
export function validateDraft(draft: Draft, others: readonly FormResource[]): string[] {
  const errors: string[] = [];
  if (!draft.type) errors.push('Choose a resource type.');
  const id = draft.id.trim();
  if (!id) errors.push('Enter a resource ID.');
  else if (others.some((r) => r.id === id)) errors.push(`Resource ID "${id}" is already used. IDs must be unique.`);
  // nameTemplate is optional in TResource: a raw manifest can carry metadata.name in its spec.
  // Every other kind gets an empty spec from this builder, so its name must come from here.
  if (!draft.nameTemplate.trim() && draft.type !== 'manifests') {
    errors.push('Enter a name template.');
  }
  if (!Number.isInteger(draft.timeoutSeconds) || draft.timeoutSeconds < MIN_TIMEOUT || draft.timeoutSeconds > MAX_TIMEOUT) {
    errors.push(`Timeout must be a whole number from ${MIN_TIMEOUT} to ${MAX_TIMEOUT}.`);
  }
  return errors;
}

/** Builds the LynqForm YAML. Only fields that differ from the CRD defaults are written. */
export function generateYaml(hubId: string, resources: readonly FormResource[]): string {
  if (!hubId.trim()) return '# Set the Hub ID to start building your form\n';

  const spec: Record<string, unknown> = { hubId: hubId.trim() };
  for (const { field, kind, apiVersion } of RESOURCE_KINDS) {
    const items = resources.filter((r) => r.type === field);
    if (items.length === 0) continue;
    spec[field] = items.map((r) => {
      const out: Record<string, unknown> = { id: r.id };
      if (r.nameTemplate) out.nameTemplate = r.nameTemplate;
      if (r.dependIds.length > 0) out.dependIds = [...r.dependIds];
      if (r.creationPolicy !== 'WhenNeeded') out.creationPolicy = r.creationPolicy;
      if (r.deletionPolicy !== 'Delete') out.deletionPolicy = r.deletionPolicy;
      if (r.conflictPolicy !== 'Stuck') out.conflictPolicy = r.conflictPolicy;
      if (r.patchStrategy !== 'apply') out.patchStrategy = r.patchStrategy;
      if (!r.waitForReady) out.waitForReady = false;
      if (!r.skipOnDependencyFailure) out.skipOnDependencyFailure = false;
      if (r.timeoutSeconds !== DEFAULT_TIMEOUT) out.timeoutSeconds = r.timeoutSeconds;
      // TResource.spec is the whole object (apiVersion, kind, metadata, spec), not only its .spec.
      out.spec = apiVersion ? { apiVersion, kind } : {};
      return out;
    });
  }

  const doc = new Document({
    apiVersion: 'operator.lynq.sh/v1',
    kind: 'LynqForm',
    metadata: { name: FORM_NAME },
    spec,
  });
  // Mark where the user fills in the object. The LynqForm's own `spec:` is followed by hubId, so it never matches.
  return doc
    .toString({ indent: 2, lineWidth: 0 })
    .replace(/^(\s+)spec: \{\}$/gm, (_m, indent: string) => `${indent}${MANIFEST_PLACEHOLDER}\n${indent}spec: {}`)
    .replace(
      /^(\s+)spec:\n(\s+)apiVersion: (.+)\n\2kind: (.+)$/gm,
      (m, _i: string, inner: string) => `${m}\n${inner}${SPEC_PLACEHOLDER}`,
    );
}

export type ImportResult =
  | { ok: true; hubId: string | null; resources: FormResource[]; skipped: number }
  | { ok: false; error: string };

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Reads a LynqForm YAML back into builder state. */
export function importYaml(text: string): ImportResult {
  let parsed: unknown;
  try {
    parsed = parse(text);
  } catch (error) {
    return { ok: false, error: `YAML parsing error: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!isRecord(parsed) || !isRecord(parsed.spec)) {
    return { ok: false, error: 'Invalid LynqForm: missing spec field' };
  }
  const spec = parsed.spec;

  const resources: FormResource[] = [];
  let skipped = 0;
  for (const { field } of RESOURCE_KINDS) {
    const list = spec[field];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!isRecord(item) || typeof item.id !== 'string' || !item.id) {
        skipped++;
        continue;
      }
      const timeout = typeof item.timeoutSeconds === 'number' ? item.timeoutSeconds : DEFAULT_TIMEOUT;
      resources.push({
        type: field,
        id: item.id,
        nameTemplate: typeof item.nameTemplate === 'string' ? item.nameTemplate : '',
        dependIds: Array.isArray(item.dependIds) ? item.dependIds.filter((d): d is string => typeof d === 'string') : [],
        creationPolicy: pick(item.creationPolicy, CREATION_POLICIES, 'WhenNeeded'),
        deletionPolicy: pick(item.deletionPolicy, DELETION_POLICIES, 'Delete'),
        conflictPolicy: pick(item.conflictPolicy, CONFLICT_POLICIES, 'Stuck'),
        patchStrategy: pick(item.patchStrategy, PATCH_STRATEGIES, 'apply'),
        waitForReady: item.waitForReady !== false,
        skipOnDependencyFailure: item.skipOnDependencyFailure !== false,
        timeoutSeconds: timeout,
      });
    }
  }

  if (resources.length === 0) {
    return { ok: false, error: 'No resources with an "id" field found in the form' };
  }
  return {
    ok: true,
    hubId: typeof spec.hubId === 'string' && spec.hubId ? spec.hubId : null,
    resources,
    skipped,
  };
}
