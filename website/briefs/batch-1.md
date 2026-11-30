# Content briefs — batch 1

Step 1 of "How content ships" (CONTENT.md). Each brief is approved, changed or dropped before a
page is written. Approved pages are drafted with `draft: true` and reviewed in the preview build.

Shared rules for every page below:

- Real output only: commands run by `scripts/capture/capture.sh` on kind, shown with
  `<Captured>`; files shown with `<RepoFile>` from `examples/`.
- Each page ends with the standard CTA (Playground for compare pages, Quick Start for tutorials).
- No counts, dates or scale numbers. "Hundreds of rows" is fine; "500" is not, until a benchmark
  exists.

## Blockers found while writing these briefs

1. **`targetNamespace` is not rendered as a template.** `internal/render.ResolveResource` renders
   `nameTemplate`, `labelsTemplate` and `annotationsTemplate`, but `Object` uses
   `resource.TargetNamespace` as written. `targetNamespace: "{{ .uid }}"` creates objects in a
   namespace literally named `{{ .uid }}`, which the API server rejects. Brief T1 depends on the
   fix. The docs already show the broken form: `docs/operate/security.mdx` (11 places),
   `docs/concepts/lifecycle.mdx`, `examples/custom-domains.mdx`. Fix: render it in
   `ResolveResource` next to `nameTemplate`, add a golden case, CHANGELOG `Fixed` entry.
2. **T3 is on hold.** On 1.1.23, a broken image under a RollingUpdate Deployment never fails the
   rollout: `internal/readiness` counts the node Ready while the old pod still serves, the hub's
   own check does not, so the rollout stays `InProgress` with its slots held and no alert. The
   draft is parked in `briefs/drafts/rollout-lynqform-change.mdx` until the fix is released and
   the rollout part of the capture is re-run on that version.
3. Brief T6 makes claims about how Argo CD and Flux treat resources Lynq creates. They are
   verified on kind before the page is written; if they do not hold, the page says what does.

## Recommended order

| # | Page | Why this slot |
|---|---|---|
| C1 | Lynq vs Helm | The question every evaluator asks first; no blockers |
| T5 | Debug a LynqNode stuck in Degraded | Highest search intent from existing users; the conditions table is generated from code |
| T3 | Roll out a LynqForm change gradually | Shows the newest, best-tested behavior (1.1.22–1.1.23) |
| C2 | Lynq vs Argo CD ApplicationSet | Second most common alternative; pairs with T6 |
| T1 | Namespace per customer from MySQL | After blocker 1 is fixed |
| T2, T4, T6, T7, C3–C5 | the rest | Next batch |

---

## Tutorials (blog, `kind: tutorial`)

### T1 — Provision a namespace per customer from a MySQL table without writing a controller

- **Reader:** platform engineer who runs one namespace per customer today with a script.
- **Search intent:** "kubernetes namespace per tenant automation", "create namespace from database".
- **Answer in the first sentence:** a LynqForm with a Namespace plus resources whose
  `targetNamespace` is templated from the row; Lynq creates the namespace when the row is active
  and deletes it when the row goes away.
- **Outline:** What do you need? · How do I describe one customer's namespace? (LynqForm with
  `namespaces`, ResourceQuota via `manifests`, NetworkPolicy, Deployment) · What does Lynq create?
  (`kubectl get ns,deploy -l lynq.sh/node`) · What happens when two rows produce the same
  namespace? (Stuck conflict, real event) · How do I keep the namespace when a customer leaves?
  (`deletionPolicy: Retain`, link T7) · What does this not cover? (cluster-scoped RBAC is not
  per-row; no hierarchical namespaces; polling interval) · FAQ.
- **Needs:** `examples/namespace-per-customer/`, capture steps, blocker 1 fixed.
- **Limits stated:** polling not CDC; cross-namespace resources tracked by labels, not
  ownerReferences, so `kubectl delete lynqnode` relies on the finalizer.

### T2 — Create preview environments from database rows without a CI job per branch

- **Reader:** application developer / platform engineer running per-PR previews.
- **Search intent:** "preview environments kubernetes per pull request cleanup".
- **Answer:** CI inserts a row on PR open and deletes it on close; the LynqForm turns the row into
  Deployment + Service + Ingress; deleting the row is the teardown.
- **Outline:** What do you need? · How does CI add a preview? (one `INSERT`, GitHub Actions step) ·
  What does Lynq create? (uses `examples/customer-web/forms/preview.yaml` or its own example) ·
  What happens when CI never deletes the row? (TTL via a MySQL view with `activate` computed from
  `created_at`) · How is a preview updated on a new commit? (`UPDATE image_tag`) · What does this
  not cover? (no build step, no database per preview unless templated, sync interval latency) ·
  FAQ.
- **Needs:** `examples/preview-environments/` with the view; capture.
- Replaces the overlapping parts of `/examples/preview-environments` (that page links here).

### T3 — Roll out a LynqForm change to hundreds of rows one batch at a time

- **Reader:** platform engineer afraid of a template change restarting every customer at once.
- **Search intent:** "gradual rollout kubernetes many deployments", "canary template change
  multi-tenant".
- **Answer:** `spec.rollout.maxSkew` caps how many LynqNodes update at once;
  `progressDeadlineSeconds` stops and reports a rollout that stalls.
- **Outline:** What do you need? · What happens without maxSkew? (captured: all nodes updating) ·
  How do I set a rollout budget? · How do I watch it? (`status.rollout`, `kubectl get lynqform`
  columns, `lynqform_rollout_progress`) · What happens when an update never becomes Ready? (bad
  image → Phase=Failed, `RolloutFailed` event, `LynqFormRolloutFailed` alert) · How do I recover?
  (fix the form; the stalled node keeps its slot) · What does this not cover? (no automatic
  rollback, no per-row canary selection, data-only updates are not timed) · FAQ.
- **Needs:** e.g. 12 rows on kind, `maxSkew: 2`, a broken image; captures of the status mid-rollout.

### T4 — Adopt existing Kubernetes resources into Lynq without recreating them

- **Reader:** team with hand-made per-customer Deployments who wants Lynq to take them over.
- **Search intent:** "adopt existing resources operator", "take ownership kubernetes server side
  apply".
- **Answer:** name the LynqForm's resources like the existing ones and set
  `conflictPolicy: Force`; Lynq takes the fields over with Server-Side Apply.
- **Outline:** What do you need? · What happens with the default policy? (`Stuck`, captured
  conflict) · How do I take them over? (`Force`) · Do the pods restart? (captured: same spec → no
  new ReplicaSet; changed spec → rollout. Verify before writing.) · How do I check nothing else
  still writes those fields? (`managedFields`, field-ignore) · What does this not cover? (`Force`
  does nothing with `patchStrategy: replace`; another controller that keeps writing will fight) ·
  FAQ.
- **Needs:** capture based on Killercoda `lynq-existing-resources`; IA's planned
  `/docs/guides/adopt-existing-resources` becomes a short guide that links here.

### T5 — Debug a LynqNode stuck in Degraded: every reason and what to do

- **Reader:** anyone on call for Lynq.
- **Search intent:** "lynqnode degraded", error strings people paste (`ResourceConflict`,
  `TemplateRenderError`, `ReadinessTimeout`).
- **Answer:** `kubectl describe lynqnode` → the Degraded reason → the table below.
- **Outline:** How do I see why a node is Degraded? · What does each reason mean? (generated
  table: reason → cause → action, from the condition reasons in the controllers plus a
  hand-written action sidecar) · What does a template error look like? (captured
  `TemplateRenderError`) · …a conflict? · …a readiness timeout? · Why is my node not Ready but not
  Degraded? (rollout, regression: `NotAllResourcesReady`) · What does this not cover? · FAQ.
- **Needs:** also creates IA's planned `/docs/reference/conditions` (generated, with a sidecar of
  actions) — the tutorial links to it rather than duplicating the table. Captures of 3 failures.

### T6 — Use Lynq with Argo CD or Flux without fighting over ownership

- **Reader:** team that already runs GitOps.
- **Search intent:** "lynq argocd", "operator created resources argocd out of sync".
- **Answer:** Git owns the LynqHub and LynqForm; Lynq owns what it creates from rows. Keep Argo CD
  or Flux from tracking the generated objects.
- **Outline:** What goes in Git and what comes from rows? · How do I set it up in Argo CD? (verify:
  does Argo show LynqNodes/children as out of sync or extraneous with label vs annotation tracking?)
  · …in Flux? (Kustomization prune behavior) · What happens when someone edits a generated
  Deployment in Git? (no-op, explain) · What does this not cover? (Lynq has no approval step; use
  Git when every change needs review) · FAQ.
- **Needs:** kind + Argo CD capture; reconciles with `/docs/integrations/argocd` and `/flux`.

### T7 — Keep a customer's data when their row is deleted

- **Reader:** platform engineer worried that `DELETE FROM customers` drops a PVC.
- **Search intent:** "kubernetes keep pvc after delete operator", "retain policy".
- **Answer:** `deletionPolicy: Retain` on the PVC (and anything else that holds data): Lynq removes
  its ownership and labels it `lynq.sh/orphaned=true` instead of deleting it.
- **Outline:** What happens to resources by default? · How do I keep the data? · How do I find
  what was kept? (`kubectl get pvc -l lynq.sh/orphaned=true`, orphan annotations) · What happens
  when the customer comes back? (re-adoption, captured) · How do I clean up for good? · What does
  this not cover? (the policy is recorded at creation time — changing it later needs a re-apply;
  Retain does not back up anything) · FAQ.
- **Needs:** `examples/retain-data/` (StatefulSet + PVC), captures of delete → orphan → re-add.

---

## Comparisons (`/compare/<slug>`)

Each: what each is for → table of the differences that matter → **when the other tool is the
better choice** → using them together → migrating from it. `{/* checked against */}` comment.

### C1 — Helm alternative for per-row Kubernetes resources: Lynq vs Helm

- **Differences table:** trigger (row change vs `helm install` run by someone/CI) · deletion (row
  gone → cleanup vs uninstall must run) · drift (re-applied vs only on upgrade) · template change
  across all releases (`maxSkew` vs a loop) · packaging/sharing (Helm wins) · dependencies inside
  one stack (`dependIds` vs hooks).
- **Helm is the better choice when:** the set of installs is small and changes by hand; you
  distribute an app to others; you need chart versioning and rollback per release.
- **Together:** install Lynq itself with Helm; a LynqForm can template a `HelmRelease` (Flux) or
  `Application` (Argo CD) per row — the gitops preset already does this.
- **Migrating:** one row per release, values → columns, adopt with `conflictPolicy: Force` (T4).

### C2 — Argo CD ApplicationSet alternative for per-row resources: Lynq vs ApplicationSet

- **Differences:** generators (Git, cluster, list, pull request, plugin) vs a SQL table · where the
  list lives · per-row values · rollout (progressive sync is alpha in ApplicationSet; state the
  feature as of the checked version) · cleanup policy.
- **ApplicationSet is the better choice when:** the list already lives in Git or is the cluster
  list; every change needs a PR.
- **Together:** a LynqForm that renders one Argo CD `Application` per row (gitops preset).

### C3 — Crossplane alternative for per-row resources: Lynq vs Crossplane

- Different layers: Crossplane composes cloud + Kubernetes resources from claims; Lynq decides
  *which* claims should exist from rows. **Crossplane is the better choice** for cloud resources
  and a typed platform API. **Together:** Lynq templates one Crossplane claim per row
  (`/docs/integrations/crossplane`).

### C4 — Should you write your own operator? Lynq vs a custom controller

- What you would write (reconcile loop, finalizers, SSA, drift, rollout throttling, metrics) vs a
  LynqForm. **A custom operator is the better choice** when the logic is not "rows → resources":
  external API calls, multi-step workflows, state that is not in a table.

### C5 — Terraform alternative for per-row Kubernetes resources: Lynq vs Terraform

- `for_each` over a data source run by CI vs a continuous reconcile; state file vs cluster as
  state; drift detection on plan vs re-apply. **Terraform is the better choice** for cloud
  infrastructure and when changes need a reviewed plan.
