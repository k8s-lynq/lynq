# Lifecycle Hooks (/docs/concepts/lifecycle-hooks)

Since Lynq 1.2.1, a lifecycle hook is a Job that a LynqForm runs at one point of each LynqNode's life: before a
change is applied (`preApply`), after it is Ready (`postApply`), and around the node's deletion
(`preDelete`, `postDelete`). Use hooks for the work a Kubernetes resource cannot express: a schema
migration before a new image rolls out, a smoke test that gates a rollout, or removing a database
branch, a DNS record or an account when the row goes away.

<Illustration id="lifecycle-hooks" />

## When does each hook run? [#when-does-each-hook-run]

| Hook | Runs | Blocks until it succeeds | Typical use |
|---|---|---|---|
| `preApply` | Before a new revision of the node is applied | The revision is not applied, not even partly | Schema migration, creating an external dependency |
| `postApply` | Once every resource of the revision is Ready | The node is not `Ready` | Smoke test, registering the node somewhere |
| `preDelete` | When the LynqNode is deleted, before its resources are cleaned up | The cleanup | Backup, data export |
| `postDelete` | After the resources are cleaned up | The LynqNode's finalizer | Removing state outside the cluster |

A **revision** is the node's desired state: its resources, its apply hooks and its row values. A
LynqForm change and a row change are both new revisions, and so is a restart with
`spec.rollout.restartedAt`, so `preApply` runs before the pods restart and `postApply` after. The periodic re-apply that corrects
drift (every 10 minutes) and a resource that loses its pods are not, so they never run a hook.

```mermaid
stateDiagram-v2
  [*] --> PreApply: new revision
  PreApply --> Applying: preApply hooks succeeded
  Applying --> PostApply: every resource Ready
  PostApply --> Synced: postApply hooks succeeded
  Synced --> PreApply: next revision
  PreApply --> Failed
  PostApply --> Failed
  Failed --> PreApply: next revision, or a retry request
```

`kubectl get lynqnodes` shows the phase in the `HOOK` column, and `status.hooks` records the Job
the node is on.

## How do I add hooks to a LynqForm? [#how-do-i-add-hooks-to-a-lynqform]

Add a `hooks` section. Each hook is a `batch/v1` Job, written as a template like the form's
resources:

<RepoFile path="examples/lifecycle-hooks/lynqform.yaml" />

| Field | Default | Meaning |
|---|---|---|
| `id` | required | Unique across every hook and resource of the form |
| `spec` | required | A `batch/v1` Job. Lynq names it, puts it in the LynqNode's namespace and labels it |
| `timeoutSeconds` | `600` | Becomes the Job's `activeDeadlineSeconds`, unless the Job sets one |
| `failurePolicy` | `Fail` | `Fail` blocks (see below); `Ignore` records the failure and continues |

Hooks of one stage run one at a time, in the order you list them. Inside a hook, the node's
variables are available, plus:

| Variable | Value |
|---|---|
| `.hook.stage` | `PreApply`, `PostApply`, `PreDelete` or `PostDelete` |
| `.hook.id` | The hook's `id` |
| `.hook.revision` | The revision the hook runs for (apply hooks), or the LynqNode's UID (delete hooks) |
| `.deleteReason` | Why the node is deleted: `row-deleted`, `deactivated`, `form-unlinked`, or `manual` when the LynqHub did not record one (a `kubectl delete`, or the LynqHub itself was deleted). Empty in apply hooks |

To see the events and Jobs of the form above on a cluster, read the [lifecycle hooks walkthrough](/blog/introducing-lifecycle-hooks#what-does-it-look-like-on-a-cluster).

## What happens when a hook fails? [#what-happens-when-a-hook-fails]

| Hook | `failurePolicy: Fail` | `failurePolicy: Ignore` |
|---|---|---|
| `preApply` | The node is `Degraded` (`HookFailed`) and the revision is never applied. Lynq does not run the hook again by itself | Recorded; the revision is applied |
| `postApply` | The node stays `Ready=False` (`HookFailed`) and `Degraded`. A LynqForm rollout with `maxSkew` keeps the node's slot and stalls | Recorded; the node becomes Ready |
| `preDelete`, `postDelete` | The finalizer stays. Lynq runs the hook again after a backoff (30 seconds, doubling to 5 minutes) | Recorded; the deletion continues |

A hook whose template cannot be rendered (for example, it names a column the hub does not map) fails the
same way, without creating a Job: its `HookFailed` event says it could not be rendered.

To run a failed apply hook again, push a fix (a new revision), or annotate the node with a new
value:

```bash
kubectl annotate lynqnode <name> lynq.sh/retry-hooks="$(date +%s)" --overwrite
```

Lynq exposes the state for a retry pipeline instead of retrying on its own: a migration that ran
twice by itself can do more damage than one that waits for you. `lynqnode_hook_failed` is 1 while a
hook is failed, and the `LynqHookFailed` alert fires on it ([runbook](/docs/operate/runbooks#lynqhookfailed)).

<Callout type="warning" title="Write hooks that can run twice">
A delete hook can run after what it removes is already gone, and any hook can run again if the
controller restarted before it recorded the result. Make each hook succeed when there is nothing
left to do.
</Callout>

## When are delete hooks skipped? [#when-are-delete-hooks-skipped]

The node is still cleaned up, and Lynq records a `HookSkipped` event and
`lynqnode_hook_skipped_total`, when:

- the node never applied anything, so there is nothing outside the cluster to remove;
- the node has the annotation `lynq.sh/skip-hooks: "true"` (use it to let a deletion stuck on a
  broken hook finish);
- the node's namespace is being deleted: a Job cannot be created there, and waiting would hold
  the namespace's deletion forever.

## Where do hook Jobs live? [#where-do-hook-jobs-live]

In the LynqNode's namespace, named `{node}-{stage}-{id}-{revision}`: the stage lower-cased and the
first 8 characters of the revision, with a `-2`, `-3`… suffix for later attempts. A name longer than
63 characters is cut and ends with a hash of the full name.

- Apply hook Jobs are owned by the LynqNode. Lynq keeps the latest Job of each hook and deletes the
  older ones, so you can read the last run's logs.
- Delete hook Jobs have no owner: with foreground deletion the garbage collector would delete them
  together with the node, mid-run. They are removed by `ttlSecondsAfterFinished`, one hour after
  they finish unless the Job sets its own.

Lynq marks an apply hook as failed if its Job disappears after Lynq records the start but before it records the outcome. The hook follows its `failurePolicy`.

## How do I watch hooks? [#how-do-i-watch-hooks]

| Signal | Use |
|---|---|
| `lynqnode_hook_failed`, `lynqnode_hook_running` | Current state per node and hook |
| `lynqnode_hook_started_timestamp_seconds`, `lynqnode_hook_attempt` | How long a run has taken, which attempt it is |
| `lynqnode_hook_runs_total`, `lynqnode_hook_duration_seconds` | Results and durations over time |
| `lynqnode_hook_skipped_total` | Hooks that did not run or whose failure was ignored |
| Events `HookStarted`, `HookSucceeded`, `HookFailed`, `HookTimedOut`, `HookSkipped`, `HookRetryRequested` | `kubectl describe lynqnode <name>` |

The [alert rules](/docs/operate/monitoring#alerting) include `LynqHookFailed`,
`LynqDeletionBlockedByHook`, `LynqHookRunningLong` and `LynqHookSkipped`.

## Limits [#limits]

- **Hooks run per LynqNode.** A migration of a database every node shares runs once per node. Make
  it idempotent, or run it outside Lynq.
- **A hook only sees Secrets that already exist.** For a first `preApply`, a Secret that is one of
  the node's own resources has not been created yet.
- **A hook under `failurePolicy: Fail` blocks** the revision (apply hooks) or the deletion (delete
  hooks) until it succeeds, is retried or skipped, or is set to `Ignore`.
- **A running apply hook gates the next revision.** Lynq waits for the Job to finish before
  starting the next revision, even if that revision removes every apply hook.
  Lynq records the Job name in `status.hooks` before creating the Job.
- **`postApply` can start while the old pod is still terminating.** Ready means the new pods are
  Ready, not that every Service has stopped routing to the old ones. A smoke test needs its own
  timeout (`wget -T 5`); without one, a request to the dying pod can use up the hook's
  `timeoutSeconds`. The Job's `backoffLimit` then retries it.
- **There is no LynqForm-level hook.** Nothing runs once per rollout across all nodes.