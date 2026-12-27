# Architecture (/docs/concepts/how-it-works)

Lynq is three controllers, one for each of its CRDs, and an apply engine that writes resources with Server-Side Apply by default. The LynqHub controller turns rows into LynqNodes, and the LynqNode controller turns each LynqNode into resources.

## System Overview [#system-overview]

```mermaid
flowchart LR
    DB[(Rows)]
    Hub["LynqHub"]
    Form["LynqForm"]
    Node["LynqNode"]
    Res["Resources"]

    DB -->|every 30s| Hub
    Hub -->|one per row| Node
    Form -->|template| Node
    Node -->|applies| Res

    class Hub hub
    class Form form
    class Node node
    class Res k8s
```

<Callout type="info" title="Datasource support">
Choose a datasource and configure its table or view in the [datasource guide](/docs/guides/datasource).
</Callout>

## Components at a Glance [#components-at-a-glance]

| Component | Purpose | Example |
|-----------|---------|---------|
| **LynqHub** | Polls the datasource, creates LynqNode CRs | 3 active rows × 2 forms → 6 LynqNode CRs |
| **LynqForm** | Resource blueprint per row | Deployment + Service per active node |
| **LynqNode** | Instance for one row × one form | `acme-corp-web-app` → 5 K8s resources |

**Naming**: LynqNode CRs follow `{uid}-{form-name}`. A hub with 3 active rows (`acme`, `beta`, `corp`) and 2 forms (`web-app`, `worker`) creates 6 LynqNodes: `acme-web-app`, `acme-worker`, `beta-web-app`, `beta-worker`, `corp-web-app`, `corp-worker`. The [Glossary](/docs/concepts/glossary) defines terms used below, such as finalizer, revision and DAG.

## Reconciliation Flow [#reconciliation-flow]

Two loops run independently. The LynqHub controller reconciles LynqNodes using active rows and the LynqForms that reference the hub.

```mermaid
sequenceDiagram
    participant DB as Datasource
    participant Hub as LynqHub Controller
    participant API as Kubernetes API

    loop Every syncInterval (default 30s)
        Hub->>DB: SELECT the mapped columns
        DB-->>Hub: Rows
        Hub->>Hub: Keep the active rows
        Hub->>API: Create or update LynqNodes
        Hub->>API: Delete LynqNodes no longer wanted
        Hub->>API: Update LynqHub status
    end
```

The LynqNode controller brings each LynqNode's resources to their desired state. A resource that is not Ready yet does not block the controller: its dependents are checked again on the next reconcile.

```mermaid
sequenceDiagram
    participant Node as LynqNode Controller
    participant API as Kubernetes API

    Node->>API: Read the LynqNode
    opt New revision
        Node->>API: Run preApply hook Jobs
    end
    Node->>Node: Order resources by dependIds
    loop Each resource whose dependencies are Ready
        Node->>Node: Render the spec
        Node->>API: Apply, if changed
        API-->>Node: Ready, or not yet
    end
    opt New revision, every resource Ready
        Node->>API: Run postApply hook Jobs
    end
    Node->>API: Update LynqNode status
```

## Three-Controller Design [#three-controller-design]

### LynqHub Controller [#lynqhub-controller]

Syncs the database on `spec.source.syncInterval` (default: 30s):

1. Queries external datasource; filters rows where `activate` is truthy
2. Builds the desired set from valid pairs of active rows and referencing LynqForms.
3. Creates or updates LynqNode CRs for valid pairs and leaves existing nodes for skipped pairs alone. It deletes nodes when the row disappears or becomes inactive, or when the form no longer references the hub. Before it deletes a LynqNode, it records why in `lynq.sh/delete-reason` (`row-deleted`, `deactivated` or `form-unlinked`), which delete hooks read as `.deleteReason`
4. Records `NodeDeleting` before requesting deletion and `NodeDeleted` when the API server accepts the request. It skips nodes that are already terminating and emits one `NodeDeletionFailed` warning per sync with failures.
5. Updates `status.{referencingTemplates, desired, ready, failed}`

LynqHub and LynqForm spec changes also trigger a sync. Status updates on either resource leave
the polling schedule alone.

### LynqForm Controller [#lynqform-controller]

Checks that a LynqForm can be used, and records events when it cannot:
- `spec.hubId` names an existing LynqHub (`HubNotFound`)
- Resource IDs are unique within the form (`DuplicateResourceIDs`)
- `dependIds` form no cycle (`DependencyValidationFailed`)

Go template syntax is checked earlier, by the LynqForm validating webhook, when the LynqForm is created or updated.

### LynqNode Controller [#lynqnode-controller]

The controller runs when a LynqNode is created or updated, when a watch reports a child resource change, and on a timer. Each reconcile follows these steps.

1. **Finalizer handling.** On deletion, run the `preDelete` hooks, clean up the resources, run the `postDelete` hooks, then remove the finalizer (`lynqnode.operator.lynq.sh/finalizer`). See [Lifecycle Hooks](/docs/concepts/lifecycle-hooks).
2. **Template evaluation.** Render every resource spec with the node's data.
3. **Orphan detection.** Compare `status.appliedResources` with the current desired set, and handle each orphan by its `DeletionPolicy`.
4. **Dependency resolution.** Build a DAG from `dependIds`. A cycle fails the reconcile at once.
5. **`preApply` hooks.** For a new revision, run the `preApply` hook Jobs. Nothing of the revision is applied, orphan cleanup included, until they succeed.
6. **Force-reapply gating.** If `time.Since(status.lastFullReconcileAt) >= ForceReapplyInterval` (default 10 minutes), set `forceReapply=true`, so this pass skips the per-resource skip check. A nil `lastFullReconcileAt` is stamped with the current time and the first forced pass waits one full interval. This prevents a re-apply storm on every controller restart.
7. **Resource application.** Apply in topological order. A resource is skipped when `lynq.sh/applied-hash` on the live object matches the desired hash and `forceReapply` is false, or when a dependency failed and `skipOnDependencyFailure` is true.
8. **Readiness gate.** With `waitForReady: true` (the default), wait for the resource to become Ready. The timeout (`timeoutSeconds`, default 300) is measured from the `lynq.sh/apply-start-time` annotation, which is stamped when a changed spec is applied and kept while the spec is unchanged.
9. **`postApply` hooks.** Once every resource of a new revision is Ready, run the `postApply` hook Jobs. The node is Ready only after they succeed.
10. **Status update.** Write `readyResources`, `failedResources`, `desiredResources` and `appliedResources`. After a successful force-reapply, set `lastFullReconcileAt` to now.

Apply hooks run once per revision: a LynqForm change or a row change. Delete hooks run once, when the LynqNode is deleted. The force-reapply, drift correction and readiness regressions do not change the revision and never run a hook.

## Key Design Patterns [#key-design-patterns]

### Server-Side Apply (SSA) [#server-side-apply-ssa]

By default (`patchStrategy: apply`), Lynq applies resources with SSA and `fieldManager: lynq-operator`. As a result:
- Lynq owns only the fields it sets. Other controllers (HPA, ESO, Kyverno mutating webhooks) can own other fields, and Lynq leaves them alone.
- When another manager owns a field Lynq wants to change, the apply reports a conflict.
- `ConflictPolicy: Force` applies with `force=true`. It works only with SSA, not with `patchStrategy: merge` or `replace`.
- Drift is corrected on two channels, described next.

With `patchStrategy: merge` or `replace`, Lynq changes an existing resource with a merge patch or an Update request instead of SSA. These requests do not check for field ownership conflicts.

### Drift Correction [#drift-correction]

1. **Watch-driven (immediate).** `Owns()` watches on child resources fire when `metadata.generation` or a non-`lynq.sh/*` annotation changes. If the external edit also changed or removed `lynq.sh/applied-hash`, the next reconcile sees the hash mismatch and re-applies. If the edit kept `applied-hash`, the apply is skipped and the second channel corrects it.
2. **Periodic force-reapply (about every 10 minutes, gated by `lastFullReconcileAt`).** Every `ForceReapplyInterval`, the controller re-applies every child resource without the per-resource skip check. This catches external edits that kept `applied-hash`.

Resources with `creationPolicy: Once` are the exception: while the resource exists with its `lynq.sh/created-once` annotation, neither channel re-applies it.

Lynq writes `lynq.sh/applied-hash` and `lynq.sh/apply-start-time` in the same request as the resource, with no follow-up request. By default, that request is an SSA patch. For an existing resource it is a merge patch with `patchStrategy: merge` and an Update with `replace`. With either of those two strategies, a new resource is written with a Create. That single write is what keeps the annotation-only skip check free of races.

### Resource Tracking [#resource-tracking]

Lynq picks one of two mechanisms from the resource's namespace and deletion policy:

| Scenario | Mechanism | Why |
|----------|-----------|-----|
| Same-namespace, `DeletionPolicy: Delete` | OwnerReference | The Kubernetes garbage collector deletes the resource with its LynqNode |
| Cross-namespace, Namespace resources, `DeletionPolicy: Retain` | Labels `lynq.sh/node` + `lynq.sh/node-namespace` | OwnerReferences can't cross namespaces; an ownerReference would let the garbage collector delete a Retain resource |

### Dependency Management [#dependency-management]

```yaml
deployments:
  - id: app
    # ...
services:
  - id: svc
    dependIds: ["app"]   # applies only after app is ready
    waitForReady: true
```

Lynq builds a DAG from `dependIds`, rejects cycles, sorts the resources topologically and applies them in that order. A resource whose dependency is not Ready yet waits, with no event. A resource whose dependency failed follows `skipOnDependencyFailure`. With `skipOnDependencyFailure: false`, a resource waits for dependencies that are still progressing, even when another dependency has failed.

### Orphan Resource Management [#orphan-resource-management]

When a resource is removed from a LynqForm, Lynq finds it by comparing `status.appliedResources` (what it applied last time) with the current desired set. The `lynq.sh/deletion-policy` annotation stored on the resource decides what happens:

- **`DeletionPolicy: Delete`**: the resource is deleted.
- **`DeletionPolicy: Retain`**: the resource stays and gets orphan markers:
  - Label: `lynq.sh/orphaned: "true"`
  - Annotation: `lynq.sh/orphaned-at: "<RFC3339>"`
  - Annotation: `lynq.sh/orphaned-reason: "RemovedFromTemplate"`

Re-adding a resource to the template removes all orphan markers and re-adopts it.

```bash
# Find orphaned resources cluster-wide: name each kind your LynqForms declare
kubectl get deployment,service,ingress,configmap,secret,pvc -A -l lynq.sh/orphaned=true
```

## Performance [#performance]

### Controller Concurrency [#controller-concurrency]

```bash
--hub-concurrency=3    # default
--form-concurrency=5   # default
--node-concurrency=10  # default
```

### Watch Predicates [#watch-predicates]

Lynq watches 14 resource types via `Owns()` for same-namespace resources. It watches the same types, plus Namespaces, via label-based `Watches()` for cross-namespace resources. The shared predicate fires on generation changes, on non-`lynq.sh/*` annotation changes, and on the status fields that decide readiness (replica and condition counts on Deployments, StatefulSets and DaemonSets, Job success and failure counts, Ingress load-balancer status, HPA current and desired replicas), so a readiness change reaches the LynqNode without waiting for the requeue. Other status-only updates and rewrites of Lynq's own `lynq.sh/*` annotations are filtered out.

### Requeue Strategy [#requeue-strategy]

A healthy LynqNode uses the 10-minute force-reapply cycle for periodic checks. A node that is waiting for readiness or retrying a resource uses a 30-second interval. Hooks can request an earlier check. Child-resource watch events also trigger a reconcile.

## See Also [#see-also]

- [Introduction](/docs/why): what Lynq is and when to use it
- [API Reference](/docs/reference/api): CRD schemas for LynqHub, LynqForm and LynqNode
- [Policies](/docs/concepts/policies): creation, deletion and conflict policies
- [Dependencies](/docs/concepts/dependencies): the dependency graph, ordering and failure handling