# Lifecycle hooks

Status: implemented (`internal/controller/lynqnode_hooks.go`, `internal/render/hook.go`).

A LynqForm can run a Job before or after a LynqNode's desired state is applied, and before or after
the LynqNode's resources are cleaned up. Hooks cover the work Lynq cannot express as a Kubernetes
resource: a schema migration before a new image rolls out, a smoke test that gates a rollout, and
removing something outside the cluster (a database branch, a DNS record, a SaaS account) when the
row goes away.

## Hooks

| Hook | Runs | Typical use |
|---|---|---|
| `preApply` | Before a new desired revision is applied | Schema migration, creating an external dependency |
| `postApply` | After every resource of the revision is Ready | Smoke test, registering the node somewhere |
| `preDelete` | Before the LynqNode's resources are cleaned up | Backup, data export, draining traffic |
| `postDelete` | After the resources are cleaned up, before the finalizer is removed | Removing external resources |

Out of scope, and why:

- Per-resource ordering: `dependIds` + `waitForReady` already express it.
- Readiness, degradation, conflict and drift transitions: notifications, served by events, metrics
  and alert rules. Running a Job per transition would multiply on every flap.
- Deactivation as suspension (scale to zero instead of delete): a policy, not a hook. Hooks receive
  `.deleteReason` so they can tell a deactivation from a deleted row.
- LynqForm-level rollout hooks (once per rollout, not per node): a follow-up.

## API

```yaml
spec:
  hooks:
    preApply:   [ { id, spec: <Job>, timeoutSeconds, failurePolicy } ]
    postApply:  [ ... ]
    preDelete:  [ ... ]
    postDelete: [ ... ]
```

- `spec` is a `batch/v1` Job. Its fields are templates, rendered with the node's variables plus
  `.hook.stage`, `.hook.revision` and `.deleteReason`. Lynq sets the name, namespace (the
  LynqNode's) and tracking labels.
- `timeoutSeconds` (default 600) becomes the Job's `activeDeadlineSeconds` unless the Job sets one.
- `failurePolicy`: `Fail` (default) or `Ignore`. `Fail` blocks: for apply hooks the node is failed
  until a new revision or a retry request; for delete hooks the finalizer stays and Lynq retries
  with backoff. `Ignore` records the failure (event, metric) and continues.
- Hooks of one stage run one at a time, in declaration order.
- IDs are unique across every hook and resource of the form.

## Desired revision

Row values are stored in annotations, so a data-only update does not move `metadata.generation`.
The unit of "a change was made" is therefore the **desired revision**: a hash of the resources, the
apply hooks and the template variables (`hostOrUrl`, `activate`, `extra`, `hubId`).

- Delete hooks are not part of it: editing a `postDelete` Job must not re-run a migration.
- The periodic force-reapply, drift correction and readiness regressions do not change it, so they
  never run hooks.

## Apply state machine

Active while a node has `preApply` or `postApply` hooks or is waiting for a previously started apply
Job. A node that never had apply hooks writes no apply hook status.

```mermaid
stateDiagram-v2
  [*] --> PreApply: revision R differs from completedRevision
  PreApply --> Applying: every preApply hook succeeded (or none)
  PreApply --> Failed: a Job failed or timed out, or could not be rendered (failurePolicy Fail)
  Applying --> PostApply: every resource of R is Ready
  PostApply --> Synced: every postApply hook succeeded → completedRevision = R
  PostApply --> Failed
  Synced --> PreApply: new revision
  Failed --> PreApply: new revision, or a retry request
```

- **Nothing is applied during PreApply**, not even drift correction: only the new revision can be
  rendered, and rolling it out before the migration defeats the hook.
- **A running apply hook gates the next revision.** Lynq records the Job name in
  `status.hooks.current.job` before creating the Job on the next reconcile. It looks up that Job
  before starting a newer revision, even if the new revision removes every apply hook.
  Once the Job finishes, or if it never started, Lynq starts the latest revision from PreApply
  or applies it directly if it has no apply hooks.
- **A failed apply hook stays failed for that revision.** Lynq does not re-create the Job. A new
  revision, or a retry request, runs it again (see Observability).
- **A hook that cannot be rendered is a failed run**, recorded with result `render-error` and no
  Job. Returning the error to the workqueue instead would retry it forever with the node stuck in
  `HookRunning`, since rendering the same template again fails the same way.
- **postApply runs once per revision**, the first time every resource is Ready. A node that times
  out and recovers later runs it then; a regression after Synced does not run it again.
- **Ready** requires the current revision to be Synced. A running hook is `Progressing`
  (`HookRunning`); a failed one is `Degraded` (`HookFailed`). `classifyNode`, maxSkew, the rollout
  progress deadline and the hub's rollout-completion marker all read those conditions, so a failed
  `postApply` stalls a rollout with no extra code.

## Delete state machine

```mermaid
stateDiagram-v2
  [*] --> PreDelete: deletionTimestamp set
  PreDelete --> Cleanup: success, Ignore, or no hooks
  PreDelete --> PreDelete: failure → new attempt after backoff (Fail)
  Cleanup --> PostDelete: resources handled per DeletionPolicy
  PostDelete --> Done: success, Ignore, or no hooks
  PostDelete --> PostDelete: failure → new attempt after backoff (Fail)
  Done --> [*]: finalizer removed
```

- Backoff between attempts: 30s doubling to 5m.
- Delete hooks are skipped (with a `HookSkipped` event and metric) when:
  - the node never started applying anything (no applied resources and no hook status),
  - the `lynq.sh/skip-hooks: "true"` annotation is set,
  - the LynqNode's namespace is terminating: a Job cannot be created there, so retrying would
    block the namespace's deletion forever.
- Delete hook Jobs carry no ownerReference. With foreground deletion the garbage collector deletes
  an owner's dependents first, which would kill the running hook. They are tracked by label and
  removed by `ttlSecondsAfterFinished` (default 3600 unless the Job sets one).
- Apply hook Jobs are owned by the LynqNode. Starting a hook's Job for a new revision deletes that
  hook's older Jobs, so one Job per hook is kept for debugging.
- Hooks must be idempotent: a delete hook may run after its target is already gone, and any hook
  may run again after a controller restart if it had not been recorded as finished.

### Delete reason

The LynqHub records why it deletes a node in `lynq.sh/delete-reason` (`row-deleted`,
`deactivated`, `form-unlinked`) before deleting it; hooks read it as `.deleteReason`, `manual`
when absent. A Delete request cannot carry an object change, so this is one patch followed by a
Delete preconditioned on the resourceVersion it returned, on the deletion path only. If the patch
fails the node is not deleted in this sync. The datasource reports inactive row UIDs next to the
active rows so the hub can tell `deactivated` from `row-deleted`.

## State

```yaml
status:
  hooks:
    revision: "9f3a…"          # desired revision being worked on
    completedRevision: "71bc…" # last revision whose apply hooks all succeeded
    phase: PostApply           # PreApply | Applying | PostApply | Synced | Failed | PreDelete | Cleanup | PostDelete
    current: { stage, id, job, attempt, startedAt, finishedAt }
    retryToken: ""
    message: ""
```

- Written on transitions only, patched directly rather than through the batched `StatusManager`: the
  next reconcile must act on it, and an unchanged phase writes nothing.
- An apply run initially has a Job name and no `startedAt`. If creation succeeded but the
  start time was lost, Lynq adopts the existing Job by name.
- Job names are deterministic (`{node}-{stage}-{id}-{revision}[-{attempt}]`, shortened with a hash
  past 63 characters). If a Job appears between lookup and creation, `AlreadyExists` lets the
  controller pick up that Job. A stale status can still find a finished Job and record its outcome.
- If the cache cannot find a Job, the controller checks the API server before acting. A Job that
  disappears after the start was recorded counts as a failed run with result `missing` if the
  revision is still current. The hook's failure policy controls whether it can run a new attempt.
- No hook state in memory: a restart must not run a migration twice. Only the outcome of a finished
  Job (event, `lynqnode_hook_runs_total`, duration) is remembered in memory (`recordedHookJobs`),
  so a reconcile on a stale cache does not count it twice.

## Observability

Failures of apply hooks are not retried automatically. Lynq exposes the state; operators build the
retry pipeline: alert on `lynqnode_hook_failed`, then request a retry with

```bash
kubectl annotate lynqnode <name> lynq.sh/retry-hooks="$(date +%s)" --overwrite
```

A value different from `status.hooks.retryToken` re-runs the failed stage with a new attempt.

| Metric | Type | Labels |
|---|---|---|
| `lynqnode_hook_failed` | gauge 0/1 | lynqnode, namespace, stage, hook |
| `lynqnode_hook_running` | gauge 0/1 | lynqnode, namespace, stage, hook |
| `lynqnode_hook_started_timestamp_seconds` | gauge | lynqnode, namespace, stage, hook |
| `lynqnode_hook_attempt` | gauge | lynqnode, namespace, stage, hook |
| `lynqnode_hook_runs_total` | counter | namespace, stage, hook, result (succeeded, failed, timeout, missing, render-error) |
| `lynqnode_hook_duration_seconds` | histogram | stage, result |
| `lynqnode_hook_skipped_total` | counter | namespace, stage, reason (namespace-terminating, skip-annotation, never-applied, ignore-policy) |

The revision is never a label: it would grow a series per update.

Events: `HookStarted`, `HookSucceeded`, `HookFailed`, `HookTimedOut`, `HookSkipped`,
`HookRetryRequested`. `kubectl get lynqnodes` shows the hook phase. Alert rules:
`LynqHookFailed`, `LynqDeletionBlockedByHook`, `LynqHookRunningLong`, `LynqHookSkipped`.

## Limits

- Hooks are Jobs in the LynqNode's namespace. A Secret they need must exist before the hook runs;
  a Secret that is itself one of the node's resources is not there yet for a first `preApply`.
- A hook that keeps failing under `failurePolicy: Fail` blocks: the rollout (apply hooks) or the
  node's deletion (delete hooks) until it is fixed, retried, skipped or set to `Ignore`.
- Hooks run per LynqNode. A migration shared by every node runs once per node.
