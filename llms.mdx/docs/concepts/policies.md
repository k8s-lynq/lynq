# Policies (/docs/concepts/policies)

Four policy types control how Lynq creates, updates and deletes managed resources. Each is set per resource in the LynqForm spec.

## Overview [#overview]

| Policy | Controls | Default | Options |
|--------|----------|---------|---------|
| `creationPolicy` | When resources are created/re-applied | `WhenNeeded` | `Once`, `WhenNeeded` |
| `deletionPolicy` | What happens when LynqNode is deleted | `Delete` | `Delete`, `Retain` |
| `conflictPolicy` | Ownership conflict handling | `Stuck` | `Stuck`, `Force` |
| `patchStrategy` | How resources are updated | `apply` | `apply`, `merge`, `replace` |

All four default to the safest option. Set only the policies that need to differ from the default.

<Callout type="info" title="Field-level control">
To ignore specific fields during reconciliation (for example, HPA-managed `replicas`) while still using `WhenNeeded`, see [Field-Level Ignore Control](/docs/guides/field-ignore).
</Callout>

## CreationPolicy [#creationpolicy]

Controls when a resource is created or re-applied.

<Illustration id="creation-policy" />

### `WhenNeeded` (Default) [#whenneeded-default]

The resource is created on the first reconcile and updated whenever the spec changes.

```yaml
deployments:
  - id: app
    creationPolicy: WhenNeeded  # default
    nameTemplate: "{{ .uid }}-app"
    spec: ...
```

Use it for resources that should stay in sync with the template. This is the usual choice for Deployments, Services and ConfigMaps.

### `Once` [#once]

The resource is created once and Lynq never updates it, even if the template changes. If someone deletes it, Lynq creates it again.

```yaml
jobs:
  - id: init-job
    creationPolicy: Once
    nameTemplate: "{{ .uid }}-init"
    spec: ...
```

Lynq adds the annotation `lynq.sh/created-once: "true"` to track creation. Use `Once` for anything that must run exactly once per node, such as init Jobs and bootstrap scripts. A migration that must run before every change of the node belongs in a [`preApply` hook](/docs/concepts/lifecycle-hooks), and cleanup outside the cluster when the row goes away in a `postDelete` hook.

An existing resource with the `created-once` annotation is never reapplied. With `waitForReady: true`, Lynq still checks its readiness.

## DeletionPolicy [#deletionpolicy]

Controls what happens to resources when the LynqNode CR is deleted.

<Illustration id="deletion-policy" />

### `Delete` (Default) [#delete-default]

The resource is removed when the LynqNode is deleted. Lynq sets an `ownerReference`, and Kubernetes garbage collection deletes the resource with its LynqNode.

```yaml
deployments:
  - id: app
    deletionPolicy: Delete  # default
```

Use it for stateless resources (Deployments, Services, ConfigMaps) that have no value after the node is gone.

### `Retain` [#retain]

The resource stays in the cluster when the LynqNode is deleted. Lynq tracks it with labels instead of an `ownerReference`, so Kubernetes garbage collection does not delete it.

```yaml
persistentVolumeClaims:
  - id: data-pvc
    deletionPolicy: Retain
    nameTemplate: "{{ .uid }}-data"
    spec: ...
```

On deletion, Lynq adds orphan markers:
```yaml
metadata:
  labels:
    lynq.sh/orphaned: "true"
  annotations:
    lynq.sh/orphaned-at: "2025-01-15T10:30:00Z"
    lynq.sh/orphaned-reason: "LynqNodeDeleted"   # or "RemovedFromTemplate"
```

To find retained PVCs, run this command (for other kinds, see [Finding Orphaned Resources](/docs/concepts/lifecycle#finding-orphaned-resources)):
```bash
kubectl get pvc -A -l lynq.sh/orphaned=true
```

Use it for resources whose data must survive node deletion, such as PVCs, audit logs and database instances.

<Callout type="warn" title="DeletionPolicy is evaluated at creation time">
`ownerReference` is set (or not set) when the resource is first created. If you later change a resource from `Delete` to `Retain`, trigger a reconcile to re-track it using labels. See [Policy Operations](/docs/guides/change-policies) for migration steps.
</Callout>

### Orphan Re-adoption [#orphan-re-adoption]

If a retained resource is added back to the LynqForm template, or its LynqNode comes back, Lynq removes its orphan markers during the apply and manages it again. You do not need to clean it up by hand.

## ConflictPolicy [#conflictpolicy]

Controls what happens when a resource already exists with a different SSA field manager.

<Illustration id="conflict-policy" />

### `Stuck` (Default) [#stuck-default]

Lynq does not apply the conflicting resource and skips its dependents. The LynqNode is marked `Degraded`, and a `ResourceConflict` event is emitted. Other resources in the LynqNode are still applied.

```yaml
services:
  - id: svc
    conflictPolicy: Stuck  # default
```

Use it when safety matters more than availability, or when other controllers might manage the resource.

### `Force` [#force]

Lynq takes ownership with an SSA apply that sets `force=true`. It takes only the fields the template sets; the others stay with their manager. A successful takeover records no event. `apply_attempts_total{conflict_policy="Force"}` counts these applies.

```yaml
deployments:
  - id: app
    conflictPolicy: Force
```

Use it when Lynq should be the only source of truth, or when you migrate from another management system. It can overwrite fields that other controllers own.

## PatchStrategy [#patchstrategy]

Controls how resources are updated.

### `apply` (Default, Server-Side Apply) [#apply-default-server-side-apply]

SSA records which field manager owns each field. Lynq's `fieldManager` is `lynq-operator`, and Lynq writes only the fields its template declares. Fields that other managers own (HPA `replicas`, ESO `data`, fields set by Kyverno mutate webhooks) are left as they are. Use `apply` for any resource that another controller also manages.

```yaml
deployments:
  - id: app
    patchStrategy: apply  # default; fieldManager: "lynq-operator"
```

`ConflictPolicy: Force` (SSA only) overrides another manager's ownership of a conflicting field. Use it sparingly: it overwrites the other manager's value without an event.

If you switch an existing resource from `merge` or `replace` to `apply` on Lynq 1.3.1 or earlier, set `conflictPolicy: Force` on it too and keep that setting. With `Stuck`, any later change to the rendered resource reports a `ResourceConflict`, and the resource is not updated. Even with `Force`, a field or list entry that Lynq wrote before the switch can stay on the resource after you remove it from the template. Check the resource and remove what is left by hand. Later versions need neither step: they take over the fields Lynq wrote before the switch.

### `merge` (JSON Merge Patch) [#merge-json-merge-patch]

Lynq merges its changes into the existing resource with a JSON merge patch (RFC 7386). Fields the template does not set are kept, including labels and annotations that other controllers added. A merge patch can overwrite values that another controller has written to the same map because it bypasses SSA ownership checks. The `merge` and `replace` strategies record writes with `lynq-operator` as the field manager.

A list in the template replaces the whole list on the resource. This includes `containers` and `env`. In the template, list every entry you want to keep, or use the default `apply`, which merges `containers` and `env` by name. `apply` still replaces some lists whole, such as `command`, `args` and `tolerations`.

Use `merge` for partial updates or for compatibility with older systems. `ConflictPolicy: Force` has no effect on `merge`.

### `replace` (Full Replacement) [#replace-full-replacement]

Lynq replaces the whole resource with `client.Update()`. Any field not in the template is removed.

Use it only when you need the exact resource state and no other controller manages the resource. Each apply removes labels, annotations and spec fields added from outside. Controllers such as ESO, Kyverno mutate webhooks or admission injectors then add them back, and the two keep overwriting each other. `ConflictPolicy: Force` has no effect on `replace`.

The `replace` path copies the live `resourceVersion` into the submitted object. A `resourceVersion` change from a status write or a finalizer therefore does not cause a 409 conflict and retry.

## Defaults [#defaults]

```yaml
resources:
  - id: example
    creationPolicy: WhenNeeded  # default
    deletionPolicy: Delete      # default
    conflictPolicy: Stuck       # default
    patchStrategy: apply        # default
```

## Recommended Combinations [#recommended-combinations]

| Resource Type | creationPolicy | deletionPolicy | conflictPolicy | patchStrategy |
|---------------|----------------|----------------|----------------|---------------|
| Deployment | WhenNeeded | Delete | Stuck | apply |
| Service | WhenNeeded | Delete | Stuck | apply |
| ConfigMap | WhenNeeded | Delete | Stuck | apply |
| Ingress | WhenNeeded | Delete | Stuck | apply |
| Secret | WhenNeeded | Delete | Force | apply |
| PVC | Once | Retain | Stuck | apply |
| Init Job | Once | Delete | Force | replace |
| Namespace | WhenNeeded | Retain | Force | apply |

The reasons for the less common choices:

- **PVC**: `Once` because the PVC spec is immutable, and `Retain` because the storage holds data.
- **Init Job**: `Once` so it runs exactly once, and `replace` because Job specs are immutable.
- **Namespace**: `Retain` because deleting a namespace deletes everything in it.
- **Secret**: `Force` because secrets are often pre-created by external systems (Vault, External Secrets Operator).

## Events [#events]

```bash
# Watch policy-related events
kubectl describe lynqnode <name> -n lynq-system
```

The policy-related events:

- `ResourceConflict`: a conflict under the `Stuck` policy.
- `DependencySkipped`: a resource skipped because a dependency failed.
- `NodeDeleting` (on the LynqHub) precedes the deletion request. `NodeDeleted` (on the LynqHub) means the API server accepted it. `LynqNodeDeleted` (on the LynqNode) reports that cleanup finished.
- `HookStarted`, `HookSucceeded` and `HookFailed`: a [lifecycle hook](/docs/concepts/lifecycle-hooks) Job ran.

Every reason is listed in [Monitoring → Events](/docs/operate/monitoring#events).

## Metrics [#metrics]

```promql
# Apply attempts by policy
apply_attempts_total{kind="Deployment", conflict_policy="Stuck"}

# Conflicts counted so far (a counter)
lynqnode_conflicts_total{lynqnode="acme-web", conflict_policy="Stuck"}

# Degraded nodes
lynqnode_degraded_status{reason="ResourceConflicts"}
```

See [Monitoring](/docs/operate/monitoring) for the full metrics reference.

## See Also [#see-also]

- [Policy Operations](/docs/guides/change-policies): conflict resolution, cascade deletion protection, and policy migration runbooks
- [Policy Examples](/docs/guides/policy-recipes): worked examples with diagrams
- [Field-Level Ignore](/docs/guides/field-ignore): ignore specific fields during reconciliation
- [Dependencies](/docs/concepts/dependencies): `skipOnDependencyFailure` and dependency failure behavior
- [5 Kubernetes Lifecycle Mistakes](/blog/managing-resource-lifecycle): five problems, and the Lynq policy that prevents each one