# Lynq Operator: development guide

Lynq is a Kubernetes operator that provisions resources from database rows. A **LynqHub** polls a
datasource (MySQL, PostgreSQL, SQLite); for each active row and each **LynqForm** (template) that
references the hub, it creates a **LynqNode** named `{uid}-{form}`; the LynqNode controller renders
the LynqForm's resources and applies them with server-side apply (SSA).

`AGENTS.md` is a symlink to this file. Claude, Codex and other agents all read it.

## Commands

Run from the repository root. `make help` lists the rest.

| Command | Use |
|---|---|
| `make lint test` | Before every commit that touches Go: lint, code generation, vet, unit and envtest tests |
| `go test ./internal/<pkg>/ -run <Test>` | One package; run `make setup-envtest` once first for `internal/controller` |
| `make manifests generate` | After changing `api/v1` or a `+kubebuilder` marker; also syncs the chart's CRDs |
| `go test ./internal/render -update` | Refresh the render golden file after an intended rendering change |
| `make build-cli` / `make playground-wasm` | `lynq render` CLI / website playground |

## Testing

**E2E runs in CI only. Never run `make test-e2e`, `make test-e2e-focus` or `make test-e2e-all`
locally.** Write or update the E2E spec, verify with `make lint test` (its `vet` step compiles
`test/e2e`), push, and read the result from the `E2E Tests` workflow. It runs on pushes to any
branch, except those that change only Markdown, `website/` or `.claude/`.

Put a test at the lowest level that can express it:

| Level | For |
|---|---|
| Unit (`testing`) | Rendering, policies, dependency graph, webhooks, metrics |
| Fake client (`testing`) | Status, conditions, events, readiness and dependency rules (`newReadinessScenario`, `nodeSpecScenario`); hub sync on a fake datasource (`hub_harness_test.go`) |
| envtest (Ginkgo, `envtest_harness_test.go`) | What needs a real API server: SSA field managers and conflicts, patch strategies, `ignoreFields`, finalizers, orphans, cross-namespace tracking. It runs no kube-controller-manager: no garbage collection, no pods, and a namespace never finishes deleting |
| E2E (`test/e2e`, kind) | What needs a real cluster: manager wiring, webhook admission, a real database, Deployment controller timing, a controller restart |

- Prefer one table covering a behavior and its edge cases over one test per case.
- E2E CI splits the suite by top-level `Describe` name (`.github/workflows/test-e2e.yml`), 30 minutes
  per group. A branch runs every group on MySQL but only `core` on PostgreSQL and SQLite, so a test
  that depends on the datasource belongs in a `core` `Describe`. `main`, tags and a manual run use
  the full matrix.
- A new `Describe` lands in `other`. To give it a group, add its name to that group's `focus` and to
  `other`'s `skip`, and a new group also to the PostgreSQL and SQLite `exclude` entries. A new
  Kubernetes version goes last, with the older ones in `exclude`.

## Code Structure

```
api/v1/                    CRD types
internal/webhook/v1/       Defaulting and validating webhooks (LynqHub, LynqForm)
internal/controller/       LynqHub, LynqForm and LynqNode controllers
internal/render/           LynqForm + row → objects; shared by controllers, `lynq render`, playground
internal/template/         text/template + sprig + Lynq functions
internal/graph/            dependIds graph and topological order
internal/apply/            Apply engine
internal/webhookcert/      Issues the webhook certificate and injects its CA (no cert-manager)
internal/readiness/        When a resource is Ready
internal/status/           Batched LynqNode status writes
internal/datasource/       Adapters and connection pool; query/ is the driver-free SELECT and row mapping
cmd/                       main.go (manager), lynq/ (CLI), playground-wasm/
chart/, config/            Helm chart, kustomize
dashboard/                 Dashboard: Go BFF and React UI
website/                   lynq.sh; read website/AGENTS.md and website/README.md first
docs/design/               Why the controllers work the way they do
```

In the code, "registry" means LynqHub and "template" means LynqForm.

`internal/render`, `internal/template`, `internal/graph`, `internal/datasource/query` and `api/v1` are
compiled to WebAssembly for the playground. Keep controller-runtime clients, client-go, the apply
engine and database drivers out of them: one such import grew the download from 5 to 13 MB. Keep
rendering in `internal/render` and SELECT/row mapping in `internal/datasource/query`, not in a
controller or adapter; `website/scripts/check-wasm.mjs` compares the WebAssembly output with Go's.

## Invariants

1. After a successful sync, `LynqHub.status.desired` counts valid pairs of referencing LynqForms
   and active rows. `ready` and `failed` only count non-terminating LynqNodes for those pairs.
   A failed query sets `Ready=False` and keeps every LynqNode and the last counts.
2. A LynqNode is Ready only when every resource is Ready and its apply hooks, if any, succeeded. It
   is Degraded only when an operator must act: failure, conflict, failed hook, or a template,
   variable or dependency error. Not ready yet is `Ready=False` with `Degraded=False`.
3. A reconcile that changes nothing writes nothing. A write is a watch event, and that is another
   reconcile.
4. An apply is exactly one API write, with the SSA field manager `lynq-operator`
   (`apply.FieldManager`). Two writes may come before it: orphan markers off a re-adopted object, and
   the `managedFields` move after a switch to `apply`.
5. The `maxSkew` decision reads the API server (`APIReader`), never the informer cache.
6. A template or rendering error never panics. Dependency cycles are rejected.
7. Kubernetes names stay within 63 characters (`trunc63` in templates).

## Pitfalls

Read the linked document before changing code in that area; these lines are only what most often
goes wrong.

**Apply, drift, orphans, status writes** ([docs/design/apply.md](docs/design/apply.md))
- `lynq.sh/applied-hash` on the live object is the only skip signal. Add no in-memory cache, no
  patch after the apply, and no `resourceVersion` or generation check.
- Sort every slice published into status, and write only when a value changed. Unsorted slices once
  kept an idle production cluster reconciling non-stop.
- An external edit that keeps the hash is corrected by the 10-minute force-reapply, not at once, and
  a field another manager owns only under `conflictPolicy: Force`.
- Choose ownerReference or tracking labels when the object is created; changing it at deletion loses
  to the garbage collector. Merge labels and annotations, never replace the user's.

**Readiness and dependencies** ([docs/design/readiness.md](docs/design/readiness.md))
- Ready Timeout: `timeoutSeconds` times only a change Lynq made, from `lynq.sh/apply-start-time`,
  never `creationTimestamp`. A resource that was Ready and lost a pod is *regressed*: not timed out,
  and its dependents are not held back.
- `metadata.generation` is not a rollout signal: annotations move it on a Deployment.
- The LynqNode controller and the hub's `maxSkew` check share `readiness.DeploymentRolledOut`.

**Rollouts** ([docs/design/rollout.md](docs/design/rollout.md))
- Classify nodes only through `classifyNode`. A node that is rolling out or recovering is neither
  ready nor failed.
- `progressDeadlineSeconds` times only a LynqForm rollout that never completed
  (`lynq.sh/rollout-completed-generation`). A recovering node keeps its `maxSkew` slot, but does not
  reopen a finished rollout.

**Lifecycle hooks** ([docs/design/lifecycle-hooks.md](docs/design/lifecycle-hooks.md))
- A hook runs once per desired revision (`render.Revision`), not per generation: row values do not
  move the generation. Its state lives in `status.hooks`, never in memory, or a restart runs a
  migration twice.
- A hook that cannot be rendered is a failed run, not a reconcile error, which would retry forever.

**Datasource** (comments in `internal/datasource/pool.go`, `queryTimeoutFor`, `cmd/main.go`)
- `datasource.Pool` keeps one datasource per hub. Callers must not close it, and every connection
  setting must be in its fingerprint, or a rotated password is ignored.
- `queryTimeoutFor` is the only bound on noticing an unreachable database. Keep a deadline. `lib/pq`
  ignores it while it reads, so `postgresDialer` ends the read.
- The pool is not a `manager.Runnable`: it would close under in-flight reconciles.

**Webhook certificate** (`internal/webhookcert`)
- It runs on every replica, not only the leader, and replaces a certificate in use only after its CA
  is in both webhook configurations. Keep every unexpired certificate already in `caBundle`, CA or
  not: cert-manager's is a non-CA leaf, and dropping it breaks the migration.
- `test/e2e/webhook-migration.sh` (CI) installs without cert-manager, then moves a Helm release and a
  Kustomize install between cert-manager and the operator.

**Templates**
- Two renders: the hub renders names, labels and annotations (an error keeps the node from being
  created or updated); the LynqNode controller renders `spec` (an error fails that one resource). An undefined variable is an error (`missingkey=error`); hook variables (`.hook`,
  `.deleteReason`) exist only in hook Jobs.
- Values are strings. Lynq's `int`, `float` and `bool` replace sprig's and mark a value to be typed
  after rendering. Integers inside an unstructured object must be `int64`, or DeepCopy panics.
- `hostOrUrl`/`.host` are deprecated; use `extraValueMappings` and `toHost`.

## Changes that touch several places

- **New typed resource kind**: search case-insensitively for `horizontalpodautoscaler` and extend
  every hit: types, render, webhook, form controller, hub, watches, `getAPIVersionForKind`,
  readiness, RBAC.
- **RBAC or webhook markers**: `make manifests` updates `config/` only. Edit `chart/templates/rbac.yaml`
  and `chart/templates/webhook/` by hand.
- **Metric, alert, event or condition reason**: alerts are in `config/prometheus/alerts.yaml`,
  dashboards in `config/monitoring/`. The website generates its reference from the code
  (`website/lib/reference.ts`); a new Degraded reason also needs `website/lib/condition-actions.ts`,
  or the site build fails.
- **Anything a user would notice**: one bullet under `## [Unreleased]` in `CHANGELOG.md`, and the
  pages under `website/content/docs/`.

## Conventions

- Repository content is in English (`docs/research/` is Korean). Commits and PR titles use
  conventional commits; PRs use `.github/pull_request_template.md`.
- Policies, defaults and field meanings are defined in `api/v1/` (`kubectl explain`) and documented
  in `website/content/docs/`; use those rather than memory.
- The site and README are in 8 languages, English first. A change to English text needs its
  translations in the same PR (`lynq-translate` skill, `website/i18n/README.md`), or the Website
  Check fails.
- Skills in `.claude/skills/`: `writing-test-code` (Go tests), `lynq-writing-style` (README, CHANGELOG
  and site text), `lynq-docs-drift` (docs at a release), `lynq-visuals` (concept videos).

## Maintaining this file

Every session loads this file, so keep it short enough to read whole (about 200 lines) and true.

- **When**: in the same change that makes a line wrong, or that taught you something the code does
  not show: a rule from the owner, a bug that came back, a tool that misleads.
- **What belongs**: what most sessions need and cannot learn quickly from the code: commands,
  invariants, pitfalls with their reason, where things live. Leave out what one look at a file,
  `make help` or the CRD tells, and anything about one branch, task or date.
- **Where detail goes**: a comment for one function, `docs/design/<area>.md` for how an area works and
  why, a skill for a procedure. Leave one line here that says when to read it, and update that
  document in the same change too.
- **How**: edit or replace the line that covers the topic, and delete what is no longer true. Append
  no changelog, and state each rule once. Check a claim against the code before writing it.
