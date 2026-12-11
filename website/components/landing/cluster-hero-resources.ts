import type { RenderedNode, RenderedObject } from '@/lib/lynq-engine';

/** The kinds the demo's LynqForm (examples/customer-web) renders: one box each, so none stays empty. */
export const RESOURCE_KINDS = ['Deployment', 'Service'] as const;
type ResourceKind = (typeof RESOURCE_KINDS)[number];
export type ResourceAction = 'create' | 'update' | 'delete';

function resources(nodes: RenderedNode[]) {
  const objects = new Map<string, RenderedObject>();
  for (const node of nodes) {
    if (node.error) continue;
    for (const object of node.objects) {
      if (object.manifest && !object.error && !object.skippedFor) {
        objects.set(JSON.stringify([object.kind, object.namespace, object.name]), object);
      }
    }
  }
  return objects;
}

export function resourceCounts(nodes: RenderedNode[]) {
  const counts: Record<ResourceKind, number> = { Deployment: 0, Service: 0 };
  for (const object of resources(nodes).values()) {
    const kind = RESOURCE_KINDS.find((kind) => kind === object.kind);
    if (kind) counts[kind]++;
  }
  return counts;
}

export function resourceChanges(before: RenderedNode[], after: RenderedNode[]) {
  const previous = resources(before);
  const current = resources(after);
  const changes = new Map<ResourceAction, Set<string>>();
  const add = (action: ResourceAction, kind: string) => {
    if (!RESOURCE_KINDS.some((resource) => resource === kind)) return;
    const kinds = changes.get(action);
    if (kinds) kinds.add(kind);
    else changes.set(action, new Set([kind]));
  };
  for (const [key, object] of current) {
    const old = previous.get(key);
    if (!old) add('create', object.kind);
    // The engine emits canonical JSON manifests. Row fields outside the rendered object are irrelevant.
    else if (JSON.stringify(old.manifest) !== JSON.stringify(object.manifest)) add('update', object.kind);
  }
  for (const [key, object] of previous) {
    if (!current.has(key)) add('delete', object.kind);
  }
  return changes;
}
