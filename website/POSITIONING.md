# Lynq positioning

What we say Lynq is, who it is for, what it proves, and what it does not do. The landing page,
the README, `/docs/why`, comparison pages and blog intros all draw from this file. When a claim
here changes, change it here first.

## The sentence

> **Your database already knows what should run. Lynq turns each row into a complete set of
> Kubernetes resources, keeps it in sync as the row changes, and cleans it up when the row goes
> away. You do not write a controller.**

It names the reader's existing asset (a database that describes what should exist), the input (a
row), the output (a resource set), the ongoing payoff (sync and cleanup), and the cost avoided (a
controller of your own).

- **Tagline** (kept): *Infrastructure as Data.*
- **Headline** (landing page and README): "Provision Kubernetes resources from database rows." It names
  what goes in and what comes out. Customers appear in the demo below it; other kinds of row
  (preview branches, sandboxes, devices) are shown in the examples. The landing page's `<title>` is
  the headline after "Lynq: ", without the full stop.
- **Subheadline** (landing page and README): "Lynq is a Kubernetes operator. It creates a stack from your template for each active row, applies changes as rows and templates change, and removes the stack when the row is deactivated or deleted."
- **Section and card titles** (landing page): what the reader can do with Lynq, in one plain sentence
  without a full stop. No slogans. A failure appears only as an example in the text under a title.
- **One-line definition** (README, `<meta description>`, llms.txt): "Lynq is a Kubernetes operator
  that provisions and reconciles a set of Kubernetes resources for every active row in your
  database."

Retired: "Your Database. Your Infrastructure." It says what Lynq touches, not what it does.

## The problem, in the reader's words

You run one stack per customer, device, project or preview branch. The list of what should exist
is already in a database table. Getting the cluster to match it takes a script, a CI job per
change, or a custom operator. Each one drifts, leaks resources when rows are deleted, and updates
every stack at once when the template changes.

## Who reads this, and the question each one brings

| Reader | Arrives asking | First path | Proof they need |
|---|---|---|---|
| **Platform engineer** (evaluates and runs it) | "Is it safe at hundreds of stacks? How does it fail, and how will I know?" | Why → Try in browser → Architecture → Policies → Operate | Failure modes and their signals; rollout throttling; metrics and runbooks |
| **Application developer** (writes the templates) | "How do I describe my stack, and how do I debug a bad template?" | Quick Start → Templates → Examples → Playground | A template that works first time; real rendered output; error messages they will see |
| **Tech lead / decision maker** | "Why not Helm, ApplicationSets, Crossplane, or our own operator?" | Why → Compare → Use cases → Limits | Honest comparison including when the alternative wins |
| **Coding agent** (on a user's behalf) | "What is the exact schema and the fix for this condition?" | llms.txt → `/ai` → API reference | Machine-readable reference, copyable prompts, condition → action tables |

## Proof points

Every proof point links to the thing that proves it. Counts are not proof points: the landing page
shows none. A number in the docs must be listed in `.claude/skills/lynq-docs-drift/docs-map.json`
so a release cannot make it stale.

| Claim | Proof (source of truth) | Shown as |
|---|---|---|
| A row becomes a resource set within the sync interval (default 30s) | `api/v1/lynqhub_types.go` default; e2e suite | Real terminal capture: INSERT → `kubectl get` |
| 16 resource types per template: 15 built-in kinds plus raw `manifests` | `api/v1/lynqform_types.go` TResource arrays | LynqForm reference (not a landing number) |
| Deleting or deactivating a row cleans up, respecting `deletionPolicy` | finalizer + orphan cleanup in `lynqnode_controller.go` | Captured events `LynqNodeDeleting/Deleted` |
| Template changes roll out gradually (`maxSkew`) and report stalls (`progressDeadlineSeconds`) | `rollout_progress.go`, e2e "Rollout Progress Deadline" | Captured `status.rollout` before/after |
| External edits are corrected | watch + periodic force-reapply | Captured drift → revert sequence |
| 15 metrics, 15 alert rules, each with a runbook | `internal/metrics/metrics.go`, `config/prometheus/alerts.yaml` | Monitoring docs and runbooks (not a landing number) |
| Tested on Kubernetes v1.32–v1.34 | `.github/workflows/test-e2e.yml` matrix | README, installation (checked by docs-drift) |

Not claimed until a reproducible benchmark exists in the repo: scale numbers ("10,000 nodes"),
latency figures, CPU or memory footprints, "production-proven at X".

## What Lynq does not do

Stated on `/docs/why`, in comparison pages, and in every tutorial's limits section.

- **Datasource polling**: a hub reads rows from a configured table or view.
- **Polling, not change capture.** Rows are read every `syncInterval`; a change appears within
  that interval, not instantly.
- **Kubernetes resources only.** Cloud resources (databases, buckets, DNS zones) go through a
  Kubernetes API such as Crossplane or ExternalDNS, which Lynq can template.
- **No approval step per change.** A row change is applied. If every change needs a human sign-off,
  a Git-based workflow fits better.
- **Not a replacement for GitOps.** Cluster-level configuration (operators, CRDs, policies) still
  belongs in Git. Lynq manages the per-row layer.
- **One active controller.** Leader election provides it; two simultaneously active leaders are
  not fenced.

## Words we use

| Use | Avoid | Why |
|---|---|---|
| row, active row | tenant (as a Lynq term) | Rows are customers, devices, branches… "tenant" is one use case. Exception: "per tenant" in the title of an example or a blog post, because people search for it |
| LynqHub, LynqForm, LynqNode | registry, template CR, tenant CR | The CRD names since the rename |
| resource set | stack, app (in reference docs) | Precise; "stack" is fine in tutorials |
| reconcile, sync | magic, automatically handles | Says what happens |
| "is applied within the sync interval" | "instantly", "real-time" | Polling is not real-time |
| no adjectives of strength | battle-tested, production-ready, blazing | Unprovable; show the proof instead |
