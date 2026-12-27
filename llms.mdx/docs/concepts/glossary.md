# Glossary (/docs/concepts/glossary)

Definitions of the terms these docs use. Most link to the page that explains them in full.

## Index [#index]

[A](#a) · [C](#c) · [D](#d) · [E](#e) · [F](#f) · [H](#h) · [I](#i) · [L](#l) · [M](#m) · [N](#n) · [O](#o) · [P](#p) · [R](#r) · [S](#s) · [T](#t) · [V](#v) · [W](#w)

---

## A [#a]

**activate**: the column that decides whether a row provisions resources. Accepted truthy values: `1`, `true`, `TRUE`, `True`, `yes`, `YES`, `Yes`. Everything else (including `NULL`) is inactive. → [Datasource Configuration](/docs/guides/datasource)

**appliedResources**: a LynqNode `status` field that lists every managed resource as `apiVersion|kind/namespace/name@id`. Lynq uses it to find orphans: resources in `appliedResources` but not in the current template become orphans.

---

## C [#c]

**cascade deletion**: deleting a parent deletes its children. Deleting a LynqHub removes all its LynqNode CRs. Each LynqNode's finalizer then cleans up its resources according to their `deletionPolicy`. → [Policy Operations](/docs/guides/change-policies)

**cert-manager**: an optional Kubernetes add-on (v1.13.0+) that can issue the TLS certificate of Lynq's admission webhooks. Without it, the operator issues its own. → [Installation](/docs/install)

**ConflictPolicy**: the per-resource policy for a field owner conflict during SSA. `Stuck` (default) leaves the conflicting resource unapplied, skips its dependents and marks the node Degraded; `Force` takes ownership with `force=true`. → [Policies](/docs/concepts/policies)

**CreationPolicy**: the per-resource policy for updates. `WhenNeeded` (default) re-applies only when the rendered spec changes (and during periodic drift-correction); `Once` creates the resource once and never updates it again. → [Policies](/docs/concepts/policies)

**CRD (Custom Resource Definition)**: a Kubernetes extension that adds a resource type. Lynq installs three: `lynqhubs.operator.lynq.sh`, `lynqforms.operator.lynq.sh`, `lynqnodes.operator.lynq.sh`.

---

## D [#d]

**DAG (Directed Acyclic Graph)**: the dependency graph built from each resource's `dependIds`. The admission webhook rejects cycles. A topological sort of the graph gives the apply order.

**dependIds**: an array field on `TResource`. Lists IDs of resources that must be applied (and ready, if `waitForReady: true`) before this resource is processed. → [Dependencies](/docs/concepts/dependencies)

**DeletionPolicy**: the per-resource policy for LynqNode deletion. `Delete` (default) sets an `ownerReference`, so Kubernetes garbage collection removes the resource. `Retain` uses label-based tracking and leaves the resource in the cluster. The policy is evaluated at creation time, not at deletion time. → [Policies](/docs/concepts/policies)

**drift detection**: finding and correcting manual changes to managed resources. Lynq reacts to child-resource watch events and re-applies resources every 10 minutes.

---

## E [#e]

**extraValueMappings**: an optional LynqHub field that maps more database columns to template variables. `extraValueMappings: planId: subscription_plan` makes `.planId` available in all templates. → [Datasource Configuration](/docs/guides/datasource)

---

## F [#f]

**fieldManager**: the SSA identifier that records which client owns which fields. Lynq's field manager is `lynq-operator`. Other controllers keep ownership of their own fields.

**finalizer**: a Kubernetes mechanism that blocks deletion until cleanup completes. Lynq adds `lynqnode.operator.lynq.sh/finalizer` to every LynqNode CR, so its resources are cleaned up, and its delete hooks finish, before the CR is removed.

---

## H [#h]

**hook (lifecycle hook)**: a Job a LynqForm runs at one point of each LynqNode's life: `preApply` before a new revision is applied, `postApply` after it is Ready, `preDelete` and `postDelete` around the node's deletion. Apply hooks run once per revision, and delete hooks once per deletion. See [Lifecycle Hooks](/docs/concepts/lifecycle-hooks).

**hub**: short for LynqHub. See [LynqHub](/docs/reference/lynqhub).

---

## I [#i]

**Infrastructure as Data (IaD)**: using database rows as the source of truth for infrastructure. Inserting, updating or deleting a row creates, changes or removes its Kubernetes resources. → [Introduction](/docs/why)

---

## L [#l]

**LynqForm**: the CRD that defines the resources to create for each active row. Each form references a LynqHub and lists its resources (Deployments, Services and so on) as Go templates. → [API Reference](/docs/reference/lynqform)

**LynqHub**: the CRD that defines the datasource connection, sync interval and column mappings. The hub queries the database and creates or deletes LynqNode CRs to match the active rows. → [API Reference](/docs/reference/lynqhub)

**LynqNode**: the CRD for one active row combined with one LynqForm. The LynqHub controller creates it. The LynqNode controller reconciles its resources and records their status on it. → [API Reference](/docs/reference/lynqnode)

**`lynq.sh/node`**: a label on cross-namespace resources, Namespace resources and resources with `deletionPolicy: Retain`. Its value is the LynqNode CR name. Lynq tracks these resources with it instead of an `ownerReference`.

**`lynq.sh/node-namespace`**: a label set together with `lynq.sh/node`. Its value is the LynqNode namespace.

**`lynq.sh/orphaned`**: a label set to `"true"` on a retained resource after its LynqNode is deleted or it is removed from the template. To find orphans, query each kind your LynqForms declare, for example `kubectl get pvc -A -l lynq.sh/orphaned=true`.

---

## M [#m]

**multi-form**: one LynqHub referenced by several LynqForms. Each pair of active row and form is one LynqNode. A hub with 5 active rows and 3 forms creates 15 LynqNodes.

---

## N [#n]

**nameTemplate**: the Go template that generates a resource's `metadata.name`. The result must be a valid Kubernetes name (lowercase, alphanumeric, `-`) of at most 63 characters. Use `trunc63` to enforce the limit.

---

## O [#o]

**orphan**: a resource Lynq managed before that is no longer in the template, or whose LynqNode was deleted. A resource with `DeletionPolicy: Retain` becomes an orphan instead of being deleted.

**orphan markers**: the labels and annotations added to retained resources:
- `lynq.sh/orphaned: "true"`
- `lynq.sh/orphaned-at: (RFC3339 timestamp)`
- `lynq.sh/orphaned-reason: "RemovedFromTemplate"` or `"LynqNodeDeleted"`

**ownerReference**: Kubernetes metadata that makes a resource a garbage-collection child of another. Resources with `DeletionPolicy: Delete` have an `ownerReference` pointing to their LynqNode. Resources with `DeletionPolicy: Retain` do not.

---

## P [#p]

**PatchStrategy**: the per-resource policy for how updates are applied. `apply` (default, SSA), `merge` (JSON merge patch), `replace` (full replacement). → [Policies](/docs/concepts/policies)

**Playground**: a page on this site that renders a LynqForm against sample rows with Lynq's own engine, in the browser. → [Playground](/playground)

---

## R [#r]

**RecordOps**: Lynq's term for changing infrastructure through database record operations (INSERT, UPDATE, DELETE). See [Infrastructure as Data](#i).

**reconciliation**: the control loop that compares desired state (templates and database rows) with cluster state and applies the difference. Database syncs, changes to custom resources or their children, and scheduled checks can trigger it.

**revision**: a LynqNode's desired state: its resources, its apply hooks and its row values. A LynqForm change or a row change makes a new revision. The periodic force-reapply and drift correction do not. Apply hooks run once per revision. See [Lifecycle Hooks](/docs/concepts/lifecycle-hooks).

---

## S [#s]

**Server-Side Apply (SSA)**: the Kubernetes API mechanism for declarative updates that tracks a field manager per field. SSA is Lynq's default apply method. Each controller owns only the fields it sets.

**skipOnDependencyFailure**: a boolean field on `TResource` (default `true`). When `true`, the resource is skipped if any of its dependencies failed. With `skipOnDependencyFailure: false`, a resource waits for dependencies that are still progressing, even when another dependency has failed.

**syncInterval**: the LynqHub field that sets how often the database is polled. Use a positive integer without leading zeros followed by `s`, `m` or `h`. Default: `30s`. → [Datasource Configuration](/docs/guides/datasource)

---

## T [#t]

**`toHost`**: a custom template function. `{{ .nodeUrl | toHost }}` extracts the hostname from a URL string.

**topological sort**: the algorithm that turns the dependency graph into an apply order. Resources with no dependencies are applied first, then their dependents.

**TResource**: the structure of every resource entry in a LynqForm. Holds `id`, `spec`, `nameTemplate`, `dependIds`, the four policies, and readiness settings. → [API Reference](/docs/reference/lynqform)

**`trunc63`**: a custom template function. Truncates a string to 63 characters (the Kubernetes name length limit). Use in `nameTemplate` when UIDs may be long.

---

## V [#v]

**valueMappings**: the required LynqHub field that maps database columns to the two required template variables: `uid` and `activate`. → [Datasource Configuration](/docs/guides/datasource)

---

## W [#w]

**waitForReady**: a boolean field on `TResource` (default `true`). When `true`, Lynq waits for the resource to be ready before it applies dependent resources. → [Dependencies](/docs/concepts/dependencies)

---

## See Also [#see-also]

- [Introduction](/docs/why): what Lynq is and when to use it
- [Architecture](/docs/concepts/how-it-works): the three-controller design
- [Policies](/docs/concepts/policies): CreationPolicy, DeletionPolicy, ConflictPolicy, PatchStrategy
- [Templates](/docs/guides/templates): template syntax and available functions