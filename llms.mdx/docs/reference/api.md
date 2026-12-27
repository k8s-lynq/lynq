# API Reference (/docs/reference/api)

Lynq adds three Custom Resource Definitions to your cluster.

| CRD | API Group | Purpose |
|-----|-----------|---------|
| [LynqHub](/docs/reference/lynqhub) | `operator.lynq.sh/v1` | Database connection + sync configuration |
| [LynqForm](/docs/reference/lynqform) | `operator.lynq.sh/v1` | Resource blueprint (what to create per active row) |
| [LynqNode](/docs/reference/lynqnode) | `operator.lynq.sh/v1` | Instance for one row × one form; tracks reconciliation status |

**Naming convention:** LynqNode CRs follow `{uid}-{form-name}`. A hub with 3 active rows and 2 forms creates 6 LynqNodes: `acme-web-app`, `acme-worker`, `beta-web-app`, `beta-worker`, `corp-web-app`, `corp-worker`.

## Common Types [#common-types]

### Duration [#duration]

String with unit suffix. Pattern: `^[1-9][0-9]*(s|m|h)$`.

Examples: `30s`, `1m`, `2h`

### CreationPolicy [#creationpolicy]

| Value | Behavior |
|-------|----------|
| `WhenNeeded` (default) | Create, then re-apply only when the rendered spec changes (annotation-based skip) or during periodic drift-correction |
| `Once` | Create once; never update even if spec changes |

### DeletionPolicy [#deletionpolicy]

| Value | Behavior |
|-------|----------|
| `Delete` (default) | Set `ownerReference` → Kubernetes GC removes resource when LynqNode is deleted |
| `Retain` | Label-based tracking only (no `ownerReference`) → resource stays after LynqNode deletion |

DeletionPolicy is evaluated at **creation time**. The tracking mechanism (ownerReference vs labels) is set when the resource is first created.

### ConflictPolicy [#conflictpolicy]

| Value | Behavior |
|-------|----------|
| `Stuck` (default) | Stop reconciliation on SSA field-manager conflict; mark LynqNode Degraded |
| `Force` | Apply with `force=true`; take ownership from other field managers |

### PatchStrategy [#patchstrategy]

| Value | Behavior |
|-------|----------|
| `apply` (default) | Server-Side Apply (SSA) — field-manager-aware, preserves other controllers' fields |
| `merge` | JSON merge patch — preserves unspecified fields |
| `replace` | Full replacement — removes fields not in the template |

## Labels Reference [#labels-reference]

### On LynqNode CRs (set by hub controller) [#on-lynqnode-crs-set-by-hub-controller]

| Label | Value |
|-------|-------|
| `lynq.sh/hub` | Hub name |
| `lynq.sh/uid` | Row UID |

### Annotations on LynqNode CRs [#annotations-on-lynqnode-crs]

The row values and rollout annotations the hub writes are listed in [Resource Lifecycle](/docs/concepts/lifecycle). These control [lifecycle hooks](/docs/concepts/lifecycle-hooks):

| Annotation | Set by | Value |
|-----------|--------|-------|
| `lynq.sh/delete-reason` | LynqHub controller, right before it deletes the node | `row-deleted`, `deactivated` or `form-unlinked`; hooks read it as `.deleteReason` |
| `lynq.sh/retry-hooks` | You | Any new value re-runs a failed apply hook |
| `lynq.sh/skip-hooks` | You | `"true"` skips the delete hooks of a node being deleted |

### On hook Jobs (set by LynqNode controller) [#on-hook-jobs-set-by-lynqnode-controller]

| Label | Value |
|-------|-------|
| `lynq.sh/node` | LynqNode name |
| `lynq.sh/node-namespace` | LynqNode namespace |
| `lynq.sh/hook-stage` | `preapply`, `postapply`, `predelete` or `postdelete` |
| `lynq.sh/hook-id` | The hook's `id` |
| `lynq.sh/hook-revision` | First 8 characters of the revision |

### On managed resources (set by LynqNode controller) [#on-managed-resources-set-by-lynqnode-controller]

| Label | Set when | Value |
|-------|----------|-------|
| `lynq.sh/node` | Cross-namespace, Retain policy, or Namespace resources | LynqNode name |
| `lynq.sh/node-namespace` | Paired with `lynq.sh/node` | LynqNode namespace |
| `lynq.sh/orphaned` | Resource removed from template or LynqNode deleted (Retain) | `"true"` |

### Annotations on managed resources [#annotations-on-managed-resources]

| Annotation | Value | Purpose |
|-----------|-------|---------|
| `lynq.sh/deletion-policy` | `"Delete"` or `"Retain"` | Stored at creation; used during orphan cleanup |
| `lynq.sh/created-once` | `"true"` | Marks resources created with `creationPolicy: Once` |
| `lynq.sh/applied-hash` | Hash of the desired spec | Written with each apply; an equal hash on the next reconcile skips the apply |
| `lynq.sh/apply-start-time` | RFC3339 timestamp | Written when a changed spec is applied; the readiness timeout is measured from it |
| `lynq.sh/orphaned-at` | RFC3339 timestamp | When orphaned |
| `lynq.sh/orphaned-reason` | `"RemovedFromTemplate"` or `"LynqNodeDeleted"` | Why orphaned |

## kubectl Quick Reference [#kubectl-quick-reference]

### Listing resources [#listing-resources]

```bash
kubectl get lynqhubs -n lynq-system
kubectl get lynqforms -n lynq-system
kubectl get lynqnodes -n lynq-system

# All namespaces
kubectl get lynqnodes -A

# Wide output (shows more columns)
kubectl get lynqnodes -A -o wide
```

### Checking status [#checking-status]

```bash
# Hub sync status
kubectl get lynqhub <name> -o jsonpath='{.status}'

# Node readiness
kubectl get lynqnode <name> -o jsonpath='{.status.readyResources}/{.status.desiredResources}'

# Node conditions
kubectl get lynqnode <name> -o jsonpath='{range .status.conditions[*]}{.type}: {.status} ({.reason}){"\n"}{end}'

# Resources declared by a node, of every kind and in every namespace
kubectl get lynqnode <name> -n <namespace> -o jsonpath='{range .status.appliedResources[*]}{@}{"\n"}{end}'
```

### Querying by labels [#querying-by-labels]

```bash
# Orphaned resources cluster-wide: name each kind your LynqForms declare
kubectl get deployment,service,ingress,configmap,secret,pvc -A -l lynq.sh/orphaned=true

# Nodes from a specific hub
kubectl get lynqnodes -l lynq.sh/hub=<hub-name>
```

### Operations [#operations]

```bash
# Trigger a reconcile. No code reads this annotation: any annotation change
# fires the LynqNode watch
kubectl annotate lynqnode <name> lynq.sh/force-reconcile=$(date +%s) --overwrite

# Describe (shows events)
kubectl describe lynqnode <name>

# Custom columns output
kubectl get lynqnodes -o custom-columns='NAME:.metadata.name,READY:.status.readyResources,DESIRED:.status.desiredResources,FAILED:.status.failedResources'

# JSON for scripting
kubectl get lynqnodes -o json | jq '.items[] | {name: .metadata.name, ready: .status.readyResources}'
```

## See Also [#see-also]

- [LynqHub API](/docs/reference/lynqhub) — full hub spec and status reference
- [LynqForm API](/docs/reference/lynqform) — full form spec, TResource structure, rollout
- [LynqNode API](/docs/reference/lynqnode) — full node status, conditions, lifecycle
- [Resource Lifecycle](/docs/concepts/lifecycle) — orphan markers, finalizers, cross-namespace tracking
- [Policies](/docs/concepts/policies) — policy behavior in detail
- [Templates](/docs/guides/templates) — template syntax and available variables