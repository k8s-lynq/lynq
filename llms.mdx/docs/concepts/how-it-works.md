# Architecture (/docs/concepts/how-it-works)

Lynq is three controllers, one for each of its CRDs, and an apply engine that writes every resource with Server-Side Apply. The LynqHub controller turns rows into LynqNodes, and the LynqNode controller turns each LynqNode into resources.

## System Overview [#system-overview]

```mermaid
flowchart TB
    subgraph External["External Datasource"]
        DB[(Datasource)]
    end

    subgraph Cluster["Kubernetes Cluster"]
        direction TB

        subgraph Controllers["Operator Controllers"]
            RC[LynqHub Controller]
            TC[LynqForm Controller]
            TNC[LynqNode Controller]
        end

        subgraph CRDs["Custom Resources"]
            TR[LynqHub]
            TT[LynqForm]
            T[LynqNode CRs]
        end

        subgraph Engine["Apply Engine"]
            SSA["SSA Apply Engine<br/>(fieldManager: lynq-operator)"]
        end

        subgraph Resources["Kubernetes Resources"]
            DEP[Deployments]
            SVC[Services]
            ING[Ingresses]
            etc[ConfigMaps, Secrets, ...]
        end

        API[(etcd / K8s API Server)]
    end

    DB -->|"syncInterval"| RC
    RC -->|"Creates/Updates/Deletes<br/>LynqNode CRs"| API
    API -->|"Stores"| TR
    API -->|"Stores"| TT
    API -->|"Stores"| T

    TC -->|"Validates Form-Hub linkage"| API
    TNC -->|"Reconciles each LynqNode"| SSA
    SSA -->|"Server-Side Apply"| API

    API -->|"Creates"| DEP
    API -->|"Creates"| SVC
    API -->|"Creates"| ING
    API -->|"Creates"| etc

    class RC,TR hub
    class TC,TT form
    class TNC,T node
    class SSA key
    class API,DEP,SVC,ING,etc k8s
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

**Naming**: LynqNode CRs follow `{uid}-{form-name}`. A hub with 3 active rows (`acme`, `beta`, `corp`) and 2 forms (`web-app`, `worker`) creates 6 LynqNodes: `acme-web-app`, `acme-worker`, `beta-web-app`, `beta-worker`, `corp-web-app`, `corp-worker`.

## Reconciliation Flow [#reconciliation-flow]

```mermaid
sequenceDiagram
    participant DB as Datasource
    participant RC as LynqHub Controller
    participant API as K8s API Server
    participant TC as LynqForm Controller
    participant TNC as LynqNode Controller
    participant SSA as SSA Engine

    Note over DB,SSA: Hub Sync Cycle (default: every 30 seconds)

    RC->>DB: SELECT uid, activate, extra columns FROM nodes
    DB-->>RC: Rows
    RC->>RC: Keep rows where activate is truthy

    RC->>API: Create/Update LynqNode CRs (desired set)
    RC->>API: Record lynq.sh/delete-reason, delete LynqNodes not in desired set

    TC->>API: Validate Form-Hub linkage

    loop For Each LynqNode
        TNC->>API: Get LynqNode spec
        TNC->>TNC: Build dependency graph (dependIds)
        TNC->>TNC: Topological sort resources
        opt New revision with preApply hooks
            TNC->>API: Run preApply hook Jobs, wait for success
        end

        loop For Each Resource (in dependency order)
            TNC->>TNC: Render template (name, namespace, spec)
            TNC->>SSA: Apply with conflict policy
            SSA->>API: Server-Side Apply (force or standard)

            alt waitForReady = true
                TNC->>API: Wait for Ready condition
                API-->>TNC: Ready (or timeout after timeoutSeconds)
            end
        end

        opt New revision with postApply hooks, every resource Ready
            TNC->>API: Run postApply hook Jobs, wait for success
        end

        TNC->>API: Update LynqNode status
    end

    RC->>API: Update Hub status (desired/ready/failed)
```

## Three-Controller Design [#three-controller-design]

### LynqHub Controller [#lynqhub-controller]

Syncs the database on `spec.source.syncInterval` (default: 30s):

1. Queries external datasource; filters rows where `activate` is truthy
2. Calculates desired LynqNode set: `referencingForms × activeRows`
3. Creates missing LynqNode CRs, updates existing ones, deletes excess. Before it deletes a LynqNode, it records why in `lynq.sh/delete-reason` (`row-deleted`, `deactivated` or `form-unlinked`), which delete hooks read as `.deleteReason`
4. Records events on the LynqHub: `NodeDeleting`, `NodeDeleted`, `NodeDeletionFailed`
5. Updates `status.{referencingTemplates, desired, ready, failed}`

### LynqForm Controller [#lynqform-controller]

Checks that a LynqForm can be used, and records events when it cannot:
- `spec.hubId` names an existing LynqHub (`HubNotFound`)
- Resource IDs are unique within the form (`DuplicateResourceIDs`)
- `dependIds` form no cycle (`DependencyValidationFailed`)

Go template syntax is checked earlier, by the LynqForm validating webhook, when the LynqForm is created or updated.

### LynqNode Controller [#lynqnode-controller]

This controller creates and updates the resources. It runs when a LynqNode is created or updated, when a child resource changes (`Owns()` watches), and every 30 seconds:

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

Hooks run once per revision: a LynqForm change or a row change. The force-reapply, drift correction and readiness regressions do not change the revision and never run a hook.

## Key Design Patterns [#key-design-patterns]

### Server-Side Apply (SSA) [#server-side-apply-ssa]

Every resource is applied with SSA and `fieldManager: lynq-operator`. As a result:
- Lynq owns only the fields it sets. Other controllers (HPA, ESO, Kyverno mutating webhooks) can own other fields, and Lynq leaves them alone.
- When another manager owns a field Lynq wants to change, the apply reports a conflict.
- `ConflictPolicy: Force` applies with `force=true`. It works only with SSA, not with `patchStrategy: merge` or `replace`.
- Drift is corrected on two channels, described next.

### Drift Correction [#drift-correction]

1. **Watch-driven (immediate).** `Owns()` watches on child resources fire when `metadata.generation` or a non-`lynq.sh/*` annotation changes. If the external edit also changed or removed `lynq.sh/applied-hash`, the next reconcile sees the hash mismatch and re-applies. If the edit kept `applied-hash`, the apply is skipped and the second channel corrects it.
2. **Periodic force-reapply (about every 10 minutes, gated by `lastFullReconcileAt`).** Every `ForceReapplyInterval`, the controller re-applies every child resource without the per-resource skip check. This catches external edits that kept `applied-hash`.

`lynq.sh/applied-hash` and `lynq.sh/apply-start-time` are written in the same SSA or Update request as the resource, with no follow-up MergePatch. That single write is what keeps the annotation-only skip check free of races.

### Resource Tracking [#resource-tracking]

Lynq picks one of two mechanisms from the resource's namespace and deletion policy:

| Scenario | Mechanism | Why |
|----------|-----------|-----|
| Same-namespace, `DeletionPolicy: Delete` | OwnerReference | The Kubernetes garbage collector deletes the resource with its LynqNode |
| Cross-namespace, Namespace resources, `DeletionPolicy: Retain` | Labels `lynq.sh/node` + `lynq.sh/node-namespace` | OwnerReferences can't cross namespaces; Retain requires manual lifecycle |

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

Lynq builds a DAG from `dependIds`, rejects cycles, sorts the resources topologically and applies them in that order. A resource whose dependency is not Ready yet waits, with no event. A resource whose dependency failed follows `skipOnDependencyFailure`.

### Orphan Resource Management [#orphan-resource-management]

When a resource is removed from a LynqForm, Lynq finds it by comparing `status.appliedResources` (what it applied last time) with the current desired set. The `lynq.sh/deletion-policy` annotation stored on the resource decides what happens:

- **`DeletionPolicy: Delete`**: the resource is deleted.
- **`DeletionPolicy: Retain`**: the resource stays and gets orphan markers:
  - Label: `lynq.sh/orphaned: "true"`
  - Annotation: `lynq.sh/orphaned-at: "<RFC3339>"`
  - Annotation: `lynq.sh/orphaned-reason: "RemovedFromTemplate"`

Re-adding a resource to the template removes all orphan markers and re-adopts it.

```bash
# Find all orphaned resources cluster-wide
kubectl get all -A -l lynq.sh/orphaned=true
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

Each LynqNode is also requeued every 30 seconds (`RequeueAfter: 30s`), so a child status change that no watch event reported (a Deployment becoming Ready) reaches the LynqNode status within 30 seconds.

## See Also [#see-also]

- [Introduction](/docs/why): what Lynq is and when to use it
- [API Reference](/docs/reference/api): CRD schemas for LynqHub, LynqForm and LynqNode
- [Policies](/docs/concepts/policies): creation, deletion and conflict policies
- [Dependencies](/docs/concepts/dependencies): the dependency graph, ordering and failure handling