# Rollouts: maxSkew, progress deadline, restart

A LynqForm rollout is an update that changes a LynqNode's `lynq.sh/template-generation`, or creates
the node. A data-only update (row values changed under the same generation) is not one. Code:
`internal/controller/lynqhub_controller.go` (admission), `lynqform_controller.go` (status),
`rollout_progress.go`, `node_health.go`.

## One classification of a node

`classifyNode` is used by the LynqHub's `ready`/`failed` counts and metrics, the `maxSkew` count and
the rollout status. Do not classify nodes any other way: when these disagreed, every spot drain
raised the hub's failure alerts while the rollout called the same node updating.

The hub counts only non-terminating LynqNodes for valid LynqForm and active-row pairs.

| Class | Condition |
|---|---|
| failed | `status.failedResources > 0`, `Conflicted=True` or `Degraded=True`; wins over a stale `Ready=True` |
| ready | `Ready=True` |
| progressing | Everything else: rolling out, recovering, not reconciled yet |

Progressing has no field or metric. It is `hub_desired - hub_ready - hub_failed`, together with
nodes not created yet.

## maxSkew

- A node that is not Ready, failed or recovering included, keeps its slot, so a broken change stops
  instead of marching on.
- The count is read through `APIReader`, never the informer cache. Only the LynqNode watch
  guarantees a cache that has seen our last write; the LynqHub watch, the LynqForm watch, timed
  requeues and queued events do not. A stale list shows the node just updated at its old
  generation, so a second one is admitted past `maxSkew`. Suppressing one of those triggers does
  not help: the others do the same.
- The first admission check in a sync lists the hub's LynqNodes once via `APIReader`. Each
  LynqForm classifies its nodes from that list. A failed list denies admission for forms with a limit.
- A node whose Ready status has observed the current spec and passed the safety margin gets a
  live workload check only when its completion marker is empty or names a different generation.
  The check uses the same readiness rules as the LynqNode controller. Nodes that predate the
  marker count as completed.
- A node in that form's snapshot of slot holders can reuse its slot for a correction, including
  a database row change. `updatedInThisIteration` counts newly acquired slots. Together they
  enforce the limit for one active reconciler. Two simultaneous leaders are not fenced.
- Guard: `internal/controller/maxskew_stale_cache_test.go`, with a cache frozen behind its
  `APIReader`.

The hub and form watches drop status-only updates. The hub watch still accepts changes to
its finalizer and the start of deletion, even when generation stays the same.

## progressDeadlineSeconds

It measures one thing: the LynqForm rollout of this node never completed.

- `lynq.sh/rollout-update-start` moves only when the hub updates the node, so on a node that
  completed and regressed months later it is months old. Timing the regression against it would fail
  the rollout at once, so completion is recorded durably in `lynq.sh/rollout-completed-generation`.
- The hub sets that marker to `""` in the write that creates the node or moves it to a new template
  generation, and to the generation once a sync sees the node Ready for its current spec
  (`reachedReadyForCurrentSpec`: `Ready=True` and the generation observed).
- `stallReason` fails a rollout at once for a failed node, and times only a node whose marker is
  pending. A restart or a new leader reads the same annotations.
- A data-only update leaves the marker alone. Its failures show as a failed node, which stalls the
  rollout, marker or not.
- A node without the marker predates it and counts as completed, so an upgrade cannot fail a
  rollout; the hub does not backfill it. In the rollout status such a node, when not Ready, counts
  as recovering, even one the upgrade caught mid-rollout. After a rollback and re-upgrade, a marker
  for an older generation is pending and is timed.
- Recording it costs one uncached GET and one metadata write per node per rollout, only after that
  read confirms the same update on a node not being deleted. The hub's predicate drops the event,
  but the LynqNode controller runs one full reconcile (a live GET per child, no write) and the
  LynqForm controller can run one cached LIST, coalesced by the workqueue.
- The marker is not a template variable. Keep it out of `buildTemplateVariablesFromAnnotations` and
  `computeRenderCacheKey`, or that reconcile also renders and applies again.

Known limits: a data-only update re-stamps `rollout-update-start`, so a pending rollout that keeps
receiving them is timed from the latest. A node that turns Ready and regresses within one
`syncInterval` is never seen complete and is timed from its update.

## status.rollout

- It follows the completion marker: an updated node is ready-updated, else recovering (completed
  before), else updating. The phase is `Complete` once ready-updated plus recovering equals the
  total, so a lost pod does not reopen a finished rollout or reset `completionTime`.
- Recovering has no field: it is `updatedNodes - updatingNodes - readyUpdatedNodes`, named only in
  the message when non-zero. `lynqform_rollout_updating_nodes` leaves it out and
  `lynqform_rollout_progress` counts it as done. `maxSkew` does not follow this: a recovering node
  keeps its slot.
- The `Failed` message lists sorted, capped node names and no elapsed time, so an unchanged stall
  does not rewrite the status.
- A failed LynqNode list is an error, never zero stats: "no nodes" would flip `Failed` to `Idle` and
  back. Stats computed for one generation are not written to another (`errFormChangedDuringStatus`).
- The LynqForm controller lists nodes in its namespace through the cache index on
  `spec.templateRef`. Its node watch reacts to membership, health and rollout changes.

## restartedAt

`spec.rollout.restartedAt` is the LynqForm's `kubectl rollout restart`. `render.ResolveForm` stamps
it as `lynq.sh/restarted-at` on the pod template of every apps/v1 Deployment, StatefulSet and
DaemonSet, raw manifests included. It changes the LynqForm generation, so it is an ordinary rollout,
and the node's resources, so apply hooks run for it. The key must not be
`kubectl.kubernetes.io/restartedAt`: users' own restarts own that one, and Lynq's apply would
conflict under `conflictPolicy: Stuck`.
