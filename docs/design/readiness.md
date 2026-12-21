# Readiness, timeouts and dependencies

How Lynq decides that a child resource is Ready, failed, or neither. Code: `internal/readiness`,
`assessReadiness` in `internal/controller/lynqnode_controller.go`, and
`internal/controller/readiness_tracker.go`.

## Verdicts

Readiness uses the live object returned by apply. When the hash matches, this is the object
from the pre-apply GET. When Lynq writes, it uses the API server's response. A resource already
created by `creationPolicy: Once` uses the object read for that policy check. There is no separate
readiness GET and nothing waits inside a reconcile. `waitForReady: false`
counts the resource as Ready once it is applied. A Job with `Complete=True` is Ready unless it
also has `Failed=True`.

The controller checks a Ready node on watch events and at the 10-minute force-reapply deadline.
A node waiting for readiness or recovering gets a 30-second requeue for checks between events.

| Verdict | Meaning | Its dependents |
|---|---|---|
| Ready | `Checker.IsReady` says so | Applied |
| Not ready | Never Ready since Lynq last started a rollout of it, within `timeoutSeconds` | Held back silently: no event, not skipped |
| Regressed | Was Ready since that rollout, is not now (lost pod, drain, external `kubectl rollout restart`) | Applied |
| Failed | Apply or render error, conflict, `ReadinessTimeout`, or a regressed Deployment's `ProgressDeadlineExceeded` | `skipOnDependencyFailure` decides: skipped (`DependencySkipped`) or applied once any dependencies still progressing are Ready (`DependencyFailedButProceeding`) |

- A skipped resource counts as failed for its own dependents and is listed in
  `status.skippedResourceIds`. The rule is `render.FailedDependency`, shared with `lynq render` and
  the playground.
- A regressed resource does not hold back dependents: it already satisfied their order, and
  holding them would freeze their updates and drift correction while it recovers.
- Not ready alone is `Ready=False` with `Degraded=False`. Only failures and conflicts degrade.

## Deployment readiness is shared

`readiness.DeploymentRolledOut` serves both the LynqNode controller and the LynqHub's `maxSkew`
check. It requires the generation observed, updated, ready and available equal to `spec.replicas`,
and no pod of an older ReplicaSet (`status.replicas <= updatedReplicas`). Without the last part, a
rolling update whose new pods crash looks Ready on the old pods; when the two controllers
disagreed, the node was Ready but held its rollout slot forever.

## Ready Timeout

`timeoutSeconds` measures one thing: a change Lynq made never became Ready.

- The clock starts at `lynq.sh/apply-start-time`, never `creationTimestamp`. An old object updated
  now would otherwise fail at once, which once deadlocked `maxSkew`.
- The annotation moves only when Lynq applies a changed desired object, so on a long-running
  resource it is months old. Timing a later blip against it would fail the resource the moment it
  is seen not ready. `readinessTracker` therefore remembers what this process observed, by LynqNode
  UID and resource ID:
  - Observed Ready since Lynq last started a rollout: a regression. It never times out; only the
    workload controller's own `ProgressDeadlineExceeded` fails it.
  - No such history (fresh apply, or a controller restart): the clock starts at the later of
    apply-start-time and the first not-ready observation. A restart can delay a failure by one
    `timeoutSeconds`, never fake one.
- The tracker stays in memory. Persisting it needs a write per readiness transition, against
  "a reconcile that changes nothing writes nothing". It is dropped when the LynqNode is cleaned up,
  found NotFound, or replaced by one of the same name with a new UID.

## What counts as a rollout Lynq started

`ApplyResult.StartedRollout` compares `.spec` before and after the write. A true value ends the
Ready history and restarts the clock (`startRollout`).

- A force-reapply that reverts drift changes `.spec`, so it is a rollout although the desired hash
  and apply-start-time did not move.
- A metadata-only change is not one, although it re-stamps apply-start-time and, on a Deployment,
  moves `metadata.generation` (annotations are copied onto the ReplicaSet). Neither the generation
  nor the stamp may end a Ready history: both re-timed an external restart in progress into a false
  `ReadinessTimeout`.
- A generation that moved by two or more is taken as a rollout: one write moves it by at most one,
  so the pre-apply read missed a write. The rule may only err toward re-timing; missing a real
  rollout would exempt it from `timeoutSeconds` for good. The manager's client reads unstructured
  objects live (controller-runtime's default), so this guards against a cached client rather than
  something seen today. Likewise a Ready read older than the generation the rollout left is
  ignored.
- Kinds without `.spec` compare the generation. Kinds with neither (ConfigMap, Secret) give no
  signal (`apply.TracksRollouts`), so a changed apply stamp ends their history.
