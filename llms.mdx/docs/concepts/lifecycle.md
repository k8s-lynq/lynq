# Resource Lifecycle (/docs/concepts/lifecycle)

Lynq tracks managed resources with labels, annotations, owner references and finalizers. It uses them to clean up, retain and re-adopt resources, including resources in other namespaces.

<Callout type="info" title="Related">
- [API Reference](/docs/reference/api): CRD schema (fields, types, defaults)
- [Policies](/docs/concepts/policies): `deletionPolicy`, `creationPolicy`, `conflictPolicy`
</Callout>

---

## Tracking Labels and Annotations [#tracking-labels-and-annotations]

### Labels Set on LynqNode CRs [#labels-set-on-lynqnode-crs]

The hub controller sets these labels when creating LynqNode CRs:

| Label | Value | Purpose |
|-------|-------|---------|
| `lynq.sh/hub` | Hub name | Which LynqHub owns this node |
| `lynq.sh/uid` | Row UID | Which database row this node represents |

### Labels Set on Managed Resources [#labels-set-on-managed-resources]

The operator sets these on resources it creates, depending on the tracking mechanism used:

| Label | Value | When set |
|-------|-------|---------|
| `lynq.sh/node` | LynqNode name | Cross-namespace resources; Retain resources; Namespaces |
| `lynq.sh/node-namespace` | LynqNode namespace | Same as `lynq.sh/node`, always paired with it |

Same-namespace resources with `deletionPolicy: Delete` (the default) use Kubernetes `ownerReferences` instead of these labels. The Kubernetes garbage collector deletes them when their LynqNode is deleted.

### Annotations Set on Managed Resources [#annotations-set-on-managed-resources]

| Annotation | Value | Purpose |
|-----------|-------|---------|
| `lynq.sh/deletion-policy` | `"Delete"` or `"Retain"` | Stored at creation time; used during orphan cleanup |
| `lynq.sh/created-once` | `"true"` | Set when `creationPolicy: Once` resource is created; prevents re-application |
| `lynq.sh/applied-hash` | Hash of the desired spec | Written with each apply; an equal hash on the next reconcile skips the apply |
| `lynq.sh/apply-start-time` | RFC3339 timestamp | Written when a changed spec is applied; the readiness timeout is measured from it |

### Annotations Set on LynqNode CRs [#annotations-set-on-lynqnode-crs]

The LynqHub controller stamps these annotations on every LynqNode CR it creates. The LynqNode controller reads them when rendering templates.

| Annotation | Value | Purpose |
|-----------|-------|---------|
| `lynq.sh/hubId` | LynqHub name | Source hub for this node |
| `lynq.sh/activate` | `"true"`/`"false"` | Activation column value (string form) |
| `lynq.sh/hostOrUrl` | URL/host column | Deprecated `.hostOrUrl` template variable (scheduled for removal in v1.4.0) |
| `lynq.sh/extra` | JSON-encoded object | All `extraValueMappings` keys/values packed into a single annotation |
| `lynq.sh/template-generation` | int (from `LynqForm.metadata.generation`) | Used by rollout tracking to detect template changes |
| `lynq.sh/rollout-update-start` | RFC3339 timestamp | Stamped each time the hub re-renders the node spec |
| `lynq.sh/rollout-completed-generation` | Form generation, or `""` | `""` while the node's LynqForm rollout is pending; set to the generation once the hub sees the node Ready for it |
| `lynq.sh/delete-reason` | `row-deleted`, `deactivated` or `form-unlinked` | Written right before the hub deletes the node; [delete hooks](/docs/concepts/lifecycle-hooks) read it as `.deleteReason` |

You can set two annotations yourself, both for [lifecycle hooks](/docs/concepts/lifecycle-hooks):
`lynq.sh/retry-hooks` (a new value re-runs a failed hook) and `lynq.sh/skip-hooks: "true"` (a node
being deleted skips its delete hooks).

(The `.uid` template variable comes from the LynqNode's `spec.uid`, not an annotation.)

---

## Orphan Markers [#orphan-markers]

When a resource with `deletionPolicy: Retain` is removed from a LynqForm, the operator does two things:

1. Removes the tracking labels (`lynq.sh/node`, `lynq.sh/node-namespace`).
2. Adds orphan markers.

| Field | Key | Value |
|-------|-----|-------|
| Label | `lynq.sh/orphaned` | `"true"`, for label selector queries |
| Annotation | `lynq.sh/orphaned-at` | RFC3339 timestamp |
| Annotation | `lynq.sh/orphaned-reason` | `"RemovedFromTemplate"` or `"LynqNodeDeleted"` |

Kubernetes label values must be short and RFC 1123 compliant, so the label carries only `"true"` for selectors. The annotations hold the timestamp and the reason.

### Finding Orphaned Resources [#finding-orphaned-resources]

Name each kind your LynqForms declare in the query. `kubectl get all` does not include PVCs, ConfigMaps, Secrets or Ingresses.

```bash
# Orphaned resources of these kinds across all namespaces
kubectl get deployment,service,ingress,configmap,secret,pvc -A -l lynq.sh/orphaned=true

# Filter by reason
kubectl get deployment,service,ingress,configmap,secret,pvc -A -l lynq.sh/orphaned=true \
  -o jsonpath='{range .items[?(@.metadata.annotations.lynq\.sh/orphaned-reason=="RemovedFromTemplate")]}{.kind}/{.metadata.name}{"\n"}{end}'
```

### Orphan Marker Lifecycle [#orphan-marker-lifecycle]

<Illustration id="orphan-lifecycle" />

1. A resource is removed from the LynqForm: orphan markers are added.
2. The resource is added back to the LynqForm: the LynqNode controller removes the orphan markers on the next reconcile.
3. The LynqNode is deleted (with `deletionPolicy: Retain`): orphan markers are added with reason `LynqNodeDeleted`.

**Before (orphaned):**

```yaml
metadata:
  labels:
    lynq.sh/orphaned: "true"
  annotations:
    lynq.sh/orphaned-at: "2025-01-15T10:30:00Z"
    lynq.sh/orphaned-reason: "RemovedFromTemplate"
    lynq.sh/deletion-policy: "Retain"
  # No ownerReferences — never set for Retain resources
```

**After re-adoption:**

```yaml
metadata:
  labels:
    lynq.sh/node: "acme-customer-web-app"
    lynq.sh/node-namespace: "lynq-system"
    # lynq.sh/orphaned removed
  annotations:
    lynq.sh/deletion-policy: "Retain"
    # lynq.sh/orphaned-at removed
    # lynq.sh/orphaned-reason removed
```

```bash
# Verify re-adoption
kubectl get deployment acme-worker \
  -o jsonpath='{.metadata.labels.lynq\.sh/orphaned}'
# (empty output = re-adopted)
```

---

## Finalizers [#finalizers]

Lynq uses finalizers so that cleanup finishes before Kubernetes deletes an object.

| Resource | Finalizer |
|----------|-----------|
| LynqNode | `lynqnode.operator.lynq.sh/finalizer` |
| LynqHub | `lynq.sh/hub-finalizer` |

The LynqNode finalizer runs in this order:

1. A user or the operator deletes the LynqNode CR.
2. Kubernetes sets `deletionTimestamp` but does not delete the CR while the finalizer is present.
3. If the LynqForm has `preDelete` [hooks](/docs/concepts/lifecycle-hooks), the LynqNode controller runs them and waits for them.
4. The LynqNode controller cleans up resources it controls or tracks by label, using each resource’s `deletionPolicy` in the node spec:
   - `Delete`: removes the resource from the cluster.
   - `Retain`: removes the tracking labels, adds orphan markers and leaves the resource in place.
5. If the LynqForm has `postDelete` hooks, the controller runs them and waits for them.
6. The controller removes the finalizer.
7. Kubernetes deletes the LynqNode CR.

Lynq also retries pending cleanup for resources removed from the spec that are still listed in `status.appliedResources`. It reads their deletion policy from the `lynq.sh/deletion-policy` annotation on the live resource.

Lynq keeps the finalizer and retries if it cannot delete a tracked resource without an owner reference, such as a resource in another namespace.

The LynqHub finalizer runs in this order:

1. The hub is deleted. The finalizer holds it until cleanup finishes.
2. The hub controller runs `cleanupRetainResources()`: for each of its LynqNodes, it removes the `ownerReferences` from resources with `deletionPolicy: Retain`.
3. The hub controller removes the finalizer.
4. Each LynqNode has the hub as its controller owner, so Kubernetes garbage collection deletes the LynqNode CRs. Each LynqNode then runs its own finalizer (above), delete hooks included. The hub records no `lynq.sh/delete-reason` on these nodes, so their hooks see `.deleteReason` as `manual`.

---

## Cross-Namespace Resources [#cross-namespace-resources]

Normally, resources are created in the same namespace as their LynqNode CR. Setting `targetNamespace` on a TResource places it in a different namespace.

```yaml
# In LynqForm
deployments:
  - id: app
    targetNamespace: "{{ .uid }}-ns"   # different namespace
    nameTemplate: "{{ .uid }}-app"
    spec:
      # ...
```

Kubernetes `ownerReferences` work only within one namespace. For cross-namespace resources, and for Namespace resources (which are cluster-scoped), the operator tracks with the labels `lynq.sh/node` and `lynq.sh/node-namespace` instead.

The operator watches labeled resources in all namespaces. A change to a resource with `lynq.sh/node` that passes the watch predicate (see [Watch Predicates](#watch-predicates)) reconciles the LynqNode it names.

When a LynqNode is deleted, the operator finds the resources with `lynq.sh/node=<name>` in all namespaces. It deletes or retains each one according to its `lynq.sh/deletion-policy` annotation.

---

## Watch Predicates [#watch-predicates]

The LynqNode controller uses two watch mechanisms:

| Mechanism | Scope | Trigger condition |
|-----------|-------|-------------------|
| `Owns()` | Same namespace | Any generation or annotation change |
| `Watches()` (label selector) | All namespaces | Generation or annotation change on labeled resources |

Both watches use one predicate. It passes an update when one of these changes:

- `metadata.generation`.
- An annotation outside the `lynq.sh/*` prefix.
- A status field that readiness depends on:
  - Deployment: `readyReplicas`, `availableReplicas`, conditions.
  - StatefulSet: `readyReplicas`, `currentReplicas`, conditions.
  - DaemonSet: `numberReady`, `desiredNumberScheduled`, conditions.
  - Job: `succeeded`, `failed`, conditions.
  - Ingress: load-balancer status.
  - HPA: `currentReplicas`, `desiredReplicas`, conditions.

Other updates are dropped: a `resourceVersion` change alone, a rewrite of a `lynq.sh/*` annotation, or a status change on any other kind.

A healthy LynqNode uses the 10-minute force-reapply cycle for periodic checks. A node that is waiting for readiness or retrying a resource uses a 30-second interval. Hooks can request an earlier check. Child-resource watch events also trigger a reconcile.

Lynq counts a Job as Ready only when it reports `Complete=True` without `Failed=True`.

Lynq retries failed LynqNode status writes up to three times without waiting for the next reconcile. Lynq preserves a condition’s `lastTransitionTime` when only its `reason` or `message` changes.

---

## appliedResources Format [#appliedresources-format]

`LynqNode.status.appliedResources` tracks all successfully applied resources for orphan detection.

Format per entry: `kind/namespace/name@id`

Examples:
```
Deployment/default/acme-app@deploy-main
Service/default/acme-svc@svc-main
Namespace/default/acme-ns@ns-main
```

The API group, kind, namespace and name identify the object. Changing the ID or the version within the same group preserves it. An entry starts with `apiVersion|` when the resource has no `nameTemplate` or when its kind does not tell Lynq the API version. If Lynq cannot read the recorded deletion policy of a removed resource, it retries cleanup.

## Template Evolution [#template-evolution]

When a LynqForm changes, the LynqNode controller adds, updates or removes resources on the next reconcile of each LynqNode.

### Adding Resources [#adding-resources]

A resource added to the template is created for every existing LynqNode that uses it:

```yaml
# Add a new service — created for all existing nodes on next sync
services:
  - id: api-service
    nameTemplate: "{{ .uid }}-api"
    spec:
      apiVersion: v1
      kind: Service
      # ...
```

### Modifying Resources [#modifying-resources]

Resources are updated according to their `patchStrategy`. The default is SSA, which changes only the fields Lynq manages.

A changed `nameTemplate` renders a different object, so the old one is handled as removed. To run both during the change, see [Rename or Remove a Managed Resource](/docs/guides/change-policies#rename-or-remove-a-managed-resource).

### Removing Resources [#removing-resources]

When a resource is removed from the template, Lynq checks its `deletionPolicy`:

- `Delete` (default): the resource is deleted from the cluster.
- `Retain`: the resource is kept, and orphan markers are added.

Lynq reads the policy from the live resource, so set `Retain` in an earlier update than the removal. See [Keep the Object and Stop Managing It](/docs/guides/change-policies#keep-the-object-and-stop-managing-it).

```yaml
# Before: worker and cache exist alongside web
deployments:
  - id: web
    deletionPolicy: Delete
  - id: worker
    deletionPolicy: Retain
  - id: cache
    deletionPolicy: Delete

# After: only web in template
deployments:
  - id: web
    deletionPolicy: Delete
```

After the change:

- `worker` is retained with orphan markers.
- `cache` is deleted from the cluster.
- `web` is managed as before.

### Re-adopting Orphaned Resources [#re-adopting-orphaned-resources]

When you add a removed resource back to the template, Lynq removes its orphan markers on the next apply and manages it again:

```bash
# Confirm re-adoption
kubectl get deployment acme-worker -o jsonpath='{.metadata.labels.lynq\.sh/orphaned}'
# (empty output = successfully re-adopted)
```

### Best Practices for Template Changes [#best-practices-for-template-changes]

- Test in non-production first to validate resource cleanup behavior.
- Use `deletionPolicy: Retain` for stateful resources (PVCs, databases) before removing them from templates.
- Use `creationPolicy: Once` for init resources (one-time Jobs, seed ConfigMaps).

```bash
# Check current tracked resources before changing a template
kubectl get lynqnode <name> -o jsonpath='{.status.appliedResources}' | jq .
```

## See Also [#see-also]

- [API Reference](/docs/reference/api): CRD schema, field types, validation rules
- [Policies](/docs/concepts/policies): `deletionPolicy`, `creationPolicy`, `conflictPolicy`
- [Templates](/docs/guides/templates): using labels and annotations in templates
- [Template Debugging & Migration](/docs/guides/debug-templates): debug template errors and rendering issues