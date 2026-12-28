# Policy Operations (/docs/guides/change-policies)

A policy change on running resources needs its steps in a set order. The runbooks below protect resources from cascade deletion, resolve conflicts, and migrate policy settings on existing resources.

For the reference (what each policy does), see [Policies](/docs/concepts/policies).

## Protecting Resources from Cascade Deletion [#protecting-resources-from-cascade-deletion]

Deleting a LynqHub or LynqForm cascades to all LynqNode CRs, which triggers cleanup for every managed resource. To delete or recreate a Hub or Form and keep the resources underneath, set `deletionPolicy: Retain` before you make the change.

Deleting the nodes also runs the form's delete hooks. Deleting a LynqHub deletes its LynqNodes through their ownerReference, so their [lifecycle hooks](/docs/concepts/lifecycle-hooks) see `.deleteReason` = `manual`. Deleting a LynqForm makes the hub delete its nodes with `.deleteReason` = `form-unlinked`. `Retain` keeps the Kubernetes resources, but a `preDelete` or `postDelete` hook still runs its cleanup outside the cluster.

<Callout type="warn" title="DeletionPolicy is evaluated at creation time">
`ownerReference` is set (or not) when a resource is first created. To keep the resources under a Hub or Form you are about to delete, update the policy and wait until every LynqNode has applied it. Delete after that.
</Callout>

### Setting Up Retain Before Deletion [#setting-up-retain-before-deletion]

**Step 1: Update the LynqForm to use Retain for all resources you want to keep**

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: my-form
spec:
  hubId: my-hub
  deployments:
    - id: app
      deletionPolicy: Retain
      nameTemplate: "{{ .uid }}-app"
      spec: ...
  persistentVolumeClaims:
    - id: data
      deletionPolicy: Retain
      nameTemplate: "{{ .uid }}-data"
      spec: ...
```

**Step 2: Apply the updated form and wait for the LynqNodes to pick it up**

A LynqForm change enqueues its LynqHub. The hub writes the new form into each LynqNode and records the form's generation in the `lynq.sh/template-generation` annotation. That update starts the LynqNode's reconcile, which re-applies the changed resources. A `rollout.maxSkew` on the form limits how many LynqNodes are updated at once.

```bash
kubectl apply -f updated-lynqform.yaml

# The form's current generation
kubectl get lynqform my-form -n lynq-system -o jsonpath='{.metadata.generation}'

# Each LynqNode of this form and the form generation it has picked up
# (LynqNode has no lynq.sh/form label; filter by spec.templateRef instead.)
kubectl get lynqnodes -n lynq-system -o json | \
  jq -r '.items[] | select(.spec.templateRef == "my-form")
    | "\(.metadata.name) \(.metadata.annotations["lynq.sh/template-generation"])"'
```

**Step 3: Verify resources are no longer using ownerReferences**

```bash
# ownerReferences should be empty for Retain resources
kubectl get deployment acme-app -o jsonpath='{.metadata.ownerReferences}'
```

**Step 4: If the form has `preDelete` or `postDelete` hooks, skip them**

The hub labels its LynqNodes with `lynq.sh/hub`. Annotate them so their deletion skips the delete hooks:

```bash
kubectl annotate lynqnodes -n <namespace> -l lynq.sh/hub=my-hub lynq.sh/skip-hooks=true
```

**Step 5: Delete the Hub or Form**

```bash
kubectl delete lynqhub my-hub
# LynqNode CRs are deleted; resources remain in cluster
```

**Step 6: Find retained resources**

```bash
# Name each kind your LynqForm declares
kubectl get deployment,service,ingress,configmap,secret,pvc -A -l lynq.sh/orphaned=true
```

### Instead of Delete: Update In Place [#instead-of-delete-update-in-place]

Prefer updating over deleting when possible:

```bash
# ❌ Avoid: triggers cascade deletion
kubectl delete lynqhub my-hub
kubectl apply -f updated-hub.yaml

# ✅ Prefer: in-place update, no cascade
kubectl apply -f updated-hub.yaml
```

## Conflict Resolution [#conflict-resolution]

### Step-by-Step: Resolving a Stuck Conflict [#step-by-step-resolving-a-stuck-conflict]

The example is the conflict scenario in `examples/troubleshooting/lynqform-conflict.yaml`: someone created the ConfigMap `acme-settings` with `kubectl create` before the LynqForm that renders it was applied.

**Symptom:** the LynqNode's `CONFLICTED` column is `True`

<Captured name="ts-03-get-nodes" />

**Step 1: Identify the conflicted resource**

The `Degraded` condition only counts conflicts (`LynqNode has 1 conflicted resources`). The `ResourceConflict` event names the resource, and its error names the field manager that owns the conflicting field:

<CapturedEvents name="ts-05-events-conflict" />

**Step 2: Find who owns the resource**

The event above already names the manager (`kubectl-create`, field `.data.plan`). To see every manager and the fields it owns:

```bash
kubectl get configmap acme-settings -n troubleshoot -o yaml --show-managed-fields
```

**Step 3: Choose a resolution strategy**

| Strategy | When to use | Action |
|----------|-------------|--------|
| Delete and let Lynq recreate | Resource should be Lynq-managed | `kubectl delete configmap acme-settings -n troubleshoot` |
| Switch to `Force` policy | Lynq should take ownership | Update LynqForm `conflictPolicy: Force` |
| Rename the resource | Lynq did not create the existing object, and both should exist | Change `nameTemplate` to a unique name |
| Remove from LynqForm | Lynq did not create the existing object, and it should stay as it is | Remove the resource block from the form |

A conflict can also occur on an object Lynq created, when another field manager changes a field. Lynq tracks its own objects with an `ownerReference` to the LynqNode or a `lynq.sh/node` label. This command prints the LynqNode's name for a tracked object and an empty line for any other:

```bash
kubectl get configmap acme-settings -n troubleshoot \
  -o jsonpath='{.metadata.ownerReferences[?(@.kind=="LynqNode")].name}{.metadata.labels.lynq\.sh/node}{"\n"}'
```

Renaming or removing a tracked object deletes it by default. See [Rename or Remove a Managed Resource](#rename-or-remove-a-managed-resource) first.

**Step 4: Verify**

A LynqNode with a conflict is reconciled again every 30 seconds, and each reconcile retries the conflicted resource. A form change reaches the LynqNode through the hub, as in the cascade-deletion steps above.

```bash
kubectl get lynqnode acme-settings -n troubleshoot
# CONFLICTED should now be False
```

### Bulk Conflict Check [#bulk-conflict-check]

```bash
# Find all degraded nodes
kubectl get lynqnodes -A -o json | \
  jq -r '.items[] | select(.status.conditions[]?.type=="Degraded" and .status.conditions[]?.status=="True") | .metadata.name'

# Watch for conflict events
kubectl get events -A --field-selector reason=ResourceConflict
```

## Rename or Remove a Managed Resource [#rename-or-remove-a-managed-resource]

Lynq identifies an object by API group, kind, namespace and name. When a LynqForm no longer renders an object that Lynq tracks, Lynq reads the `lynq.sh/deletion-policy` annotation on the live object. `Delete` (the default) deletes the object. `Retain` keeps it and adds [orphan markers](/docs/concepts/lifecycle#orphan-markers).

A changed `nameTemplate` renders a different object. With `Delete`, Lynq requests the deletion of the old object first, then creates the new one. It does not wait for the new object to become Ready. Changing only the `id` keeps the object.

### Replace a Resource Under a New Name [#replace-a-resource-under-a-new-name]

To keep the old object running until the new one takes over, declare both for a while:

1. Add a second resource with a different `id` and a different `nameTemplate`. Leave the old entry unchanged. Two Deployments also need different selector labels.
2. Wait until every LynqNode of the form is Ready with the new generation, then move traffic, for example by changing a Service's selector.
3. Remove the old entry. If another resource lists the old `id` in `dependIds`, change it to the new `id` in the same update. The webhook rejects a form that depends on a missing `id`.

Lynq does not copy data between the two objects. Copy the contents of a PersistentVolumeClaim yourself before you remove its entry.

### Keep the Object and Stop Managing It [#keep-the-object-and-stop-managing-it]

`Retain` must reach the live object before its entry is removed. If one update does both, Lynq still finds `Delete` on the object and deletes it.

**Step 1: Set `deletionPolicy: Retain` on the resource and apply the form**

**Step 2: Check the live objects**

The policy must be `Retain` on the object of every LynqNode:

```bash
kubectl get deployment -A -o custom-columns='NAMESPACE:.metadata.namespace,NAME:.metadata.name,POLICY:.metadata.annotations.lynq\.sh/deletion-policy'
```

In two cases the annotation stays `Delete`, because Lynq does not apply the object:

- With `conflictPolicy: Stuck` and `patchStrategy: apply`, an unresolved conflict rejects the whole apply.
- An object that `creationPolicy: Once` already created is not applied again.

In both cases, keep `Retain` in the form and set the annotation on each object that still has `Delete`:

```bash
kubectl annotate deployment acme-app -n <namespace> lynq.sh/deletion-policy=Retain --overwrite
```

**Step 3: Remove the entry in a separate update**

The object stays, with the label `lynq.sh/orphaned=true`.

## Policy Migration Runbooks [#policy-migration-runbooks]

<Callout type="warn">
A policy change affects future behavior only. It does not change existing resources by itself. Follow these steps to move existing managed resources to the new policy.
</Callout>

### Delete → Retain [#delete--retain]

**Goal:** Keep resources that would otherwise be deleted with their LynqNode.

**Step 1: Update the LynqForm**

```yaml
deployments:
  - id: app
    deletionPolicy: Retain  # was: Delete
```

**Step 2: Apply the form**

```bash
kubectl apply -f updated-lynqform.yaml
# The hub writes the change into each LynqNode; check lynq.sh/template-generation as above
```

**Step 3: Verify ownerReference is removed**

```bash
kubectl get deployment <resource-name> -o jsonpath='{.metadata.ownerReferences}'
# Should be empty
```

### Retain → Delete [#retain--delete]

**Goal:** Delete previously retained resources together with their LynqNode.

<Callout type="warn">
After this change, deleting the LynqNode also deletes these resources.
</Callout>

**Step 1: Audit what will be affected**

The LynqNode's status lists the resources it declares, of every kind and in every namespace:

```bash
kubectl get lynqnode <name> -n <namespace> -o jsonpath='{range .status.appliedResources[*]}{@}{"\n"}{end}'
```

The list includes resources of both deletion policies. It exists only while the LynqNode exists.

**Step 2: Update the LynqForm**

```yaml
deployments:
  - id: app
    deletionPolicy: Delete  # was: Retain
```

**Step 3: Apply the form**

```bash
kubectl apply -f updated-lynqform.yaml
# The hub writes the change into each LynqNode; check lynq.sh/template-generation as above
```

**Step 4: Verify ownerReference is restored**

```bash
kubectl get deployment <resource-name> -o jsonpath='{.metadata.ownerReferences[0].name}'
# Should show the LynqNode name
```

Cross-namespace resources and Namespaces have no `ownerReference`. For those, check that the `lynq.sh/deletion-policy` annotation is `Delete`.

### Stuck → Force [#stuck--force]

**Goal:** Allow Lynq to take ownership of conflicted resources.

**Step 1: Identify currently conflicted resources**

```bash
kubectl get lynqnode <node-name> -n lynq-system \
  -o jsonpath='{.status.conditions[?(@.type=="Degraded")].message}'
```

**Step 2: Update the LynqForm**

```yaml
deployments:
  - id: app
    conflictPolicy: Force  # was: Stuck
```

**Step 3: Apply and watch the conflict clear**

Lynq emits no event for a forced apply. The LynqNode's `Conflicted` condition turns `False` once the apply succeeds:

```bash
kubectl apply -f updated-lynqform.yaml
kubectl get lynqnode <node-name> -n lynq-system -w
```

**Step 4: Verify ownership transferred**

```bash
kubectl get deployment <resource-name> -o yaml --show-managed-fields | grep -B2 -A3 "manager: lynq-operator"
# lynq-operator should now own the fields it applies
```

### Once → WhenNeeded [#once--whenneeded]

**Goal:** Allow updates to resources that were created with `Once`.

**Step 1: Remove the Once annotation from existing resources**

```bash
kubectl patch deployment <resource-name> --type=json \
  -p='[{"op":"remove","path":"/metadata/annotations/lynq.sh~1created-once"}]'
```

**Step 2: Update the LynqForm**

```yaml
deployments:
  - id: app
    creationPolicy: WhenNeeded  # was: Once
```

**Step 3: Apply and verify updates are applied**

```bash
kubectl apply -f updated-lynqform.yaml
# Make a template change and confirm the resource is updated
```

### Pre-Migration Checklist [#pre-migration-checklist]

Before any policy migration:

- [ ] Back up current resource state: `kubectl get <resource> -o yaml > backup.yaml`
- [ ] Identify all affected LynqNodes: `kubectl get lynqnodes -l lynq.sh/hub=<hub-name>`
- [ ] Plan for downtime if needed (especially Delete policy changes)
- [ ] Test in a non-production environment first
- [ ] Monitor operator logs during migration: `kubectl logs -n lynq-system -l control-plane=controller-manager -f`

## See Also [#see-also]

- [Policies](/docs/concepts/policies): policy reference (what each policy does)
- [Policy Examples](/docs/guides/policy-recipes): worked examples with diagrams
- [Field-Level Ignore](/docs/guides/field-ignore): ignore specific fields during reconciliation