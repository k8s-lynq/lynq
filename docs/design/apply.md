# Apply, drift and cleanup

How the LynqNode controller writes child objects, why it usually skips the write, and how it
removes what a LynqForm no longer names. Code: `internal/apply/ssa.go`, `reconcileSpec` and
`applyResources` in `internal/controller/lynqnode_controller.go`.

## One write per apply

- Every successful apply issues exactly one API write. `lynq.sh/applied-hash` and
  `lynq.sh/apply-start-time` travel inside it. A follow-up patch races the status subresource,
  finalizers, admission webhooks and the watch: a reconcile in between sees the new spec with the
  old hash and applies again. This class of bug came back several times.
  `TestRegression_ExactlyOneApiWritePerReconcile` guards it. The two exceptions come before the
  apply: removing orphan markers from a re-adopted object, and the ownership move after a switch to
  `apply` (below).
- For the same reason the live `metadata.generation` is not recorded in an annotation: it is only
  known after the write. A drift window of about 10 minutes costs less than a second write.

## When the apply is skipped

- `shouldSkipApply` compares the live object's `lynq.sh/applied-hash` with the desired hash. That is
  the only skip path. There is no in-memory copy, so a restarted controller decides the same way.
- Do not treat a `resourceVersion` or `generation` change as drift. Under `patchStrategy: replace`
  each Update drops API-server defaults (`strategy`, `imagePullPolicy`, …) and bumps the
  Deployment's generation, so the watch would fire, the next reconcile would update again, and the
  node would never become Ready.
- A resource whose last apply failed is applied again instead of skipped. `readinessTracker` keeps
  the failure (`recordApply`, `lastApplyFailure`). A skip learns nothing, so otherwise a conflict
  found by the force-reapply would read as healthy 30 seconds later. Retrying clears a transient
  error on the next reconcile and keeps a standing conflict visible (one event and one
  `lynqnode_conflicts_total` per attempt). Do not replay the recorded verdict on a skipped apply
  instead: that holds an already resolved error until the next force-reapply. A restart forgets
  the failure until the next attempt.
- A resource held back by a not-ready dependency is not retried in that pass. It counts as
  conflicted only if its recorded conflict is from the current LynqNode generation.
- Every reconcile of a live node is a full spec reconcile: row changes arrive as annotations, which
  do not move the generation.

## Drift

| Channel | Corrects | When |
|---|---|---|
| Watch on child objects | An edit that moves the generation and also removes or changes `applied-hash` | On the watch event |
| Force-reapply (`ForceReapplyInterval`, 10 min) | An edit that keeps `applied-hash` (most `kubectl edit`s) | Next cycle, from `status.lastFullReconcileAt` |

- The watches cover every typed resource kind, by ownerReference (`Owns`) and by tracking label
  (`Watches`). They fire on generation changes, on annotation changes outside `lynq.sh/`, and on
  readiness-relevant status of Deployments, StatefulSets, DaemonSets, Jobs, Ingresses and HPAs.
  Hook Jobs rely on the Job case. These six kinds are watched as full objects for their status.
  Namespace, ServiceAccount, Service, ConfigMap, Secret, PersistentVolumeClaim, CronJob,
  PodDisruptionBudget and NetworkPolicy use metadata-only watches.
- The force-reapply is an SSA apply. Under `conflictPolicy: Stuck` it takes back only fields no
  other manager owns. `kubectl scale` records no field manager on the Deployment and is reverted;
  `kubectl patch` and `kubectl edit` record their own, so the re-apply conflicts and the edit stays
  until `conflictPolicy: Force` or someone gives the field back. Observed on kind with v1.1.23.
- A nil `lastFullReconcileAt` means "stamp now, force one interval later". It is nil on a new node
  or one that predates the field, so forcing at once would re-apply every node after that upgrade.
- A Ready node with synced hooks and no pending errors requeues at the next force-reapply
  deadline. Watch events can still start a reconcile. Nodes waiting for a resource or retrying
  an apply error requeue in 30 seconds, and an active hook can request an earlier check.

## Conflicts

- A conflict is a 409 from server-side apply under `conflictPolicy: Stuck`: another field manager
  owns a field Lynq sets. Nothing checks ownerReferences before applying. `merge` (a JSON merge
  patch) and `replace` (Create or Update) never report one, and `conflictPolicy: Force` affects only
  `apply`.
- A conflict counts as conflicted, not failed: `Conflicted=True`, and Degraded reason
  `ResourceConflicts` alone or `ResourceFailuresAndConflicts` with a failure. Counting it as failed
  too made the conflict-only reasons unreachable. Its dependents are still skipped, and
  `classifyNode` still calls the node failed.

## Switching a resource to `apply`

- `merge` and `replace` leave an Update entry in `managedFields`, server-side apply an Apply entry.
  The API server treats them as two owners even under one manager name. Without a move, Lynq
  conflicts with itself under `Stuck`, and under `Force` never removes what the template dropped.
- `moveUpdateFieldsToApply` runs just before a server-side apply and rewrites Lynq's Update entries on
  the main resource. It reads the object the apply already fetched, so a resource without such an
  entry costs no request. The patch carries the `resourceVersion`; a 409 is an ordinary failed apply,
  retried on the next reconcile.
- The hash does not cover `patchStrategy`, so changing only the strategy writes nothing until the next
  template change or force-reapply.

| Entry on the object | What happens | Fields the template no longer sets |
|---|---|---|
| `lynq-operator` Update, no Apply entry (switching now, or an older Lynq was refused on its first apply) | Becomes the Apply entry | Removed by the apply that follows |
| `lynq-operator` Update and Apply (switched under an older Lynq) | Update entry dropped | Stay, without an owner: upgrading Lynq must not delete data |
| `manager` Update that owns `lynq.sh/deletion-policy` (written before 1.3.1) | Dropped | Stay if removed in the same update as the switch; later removals work |

- `manager` is the default binary name of many operators, and one object has one entry per name. That
  is why the entry is dropped and not moved: moving it could delete another operator's fields. That
  operator loses its recorded ownership until it writes again. The apply that follows takes any of its
  fields the template also sets, without a conflict. Fields the template does not set keep their value.
- Never leave `managedFields` empty. The API server ignores `[]`, and after `[{}]` the next apply
  conflicts with `before-first-apply`. If the dropped entry was the only one, an Apply entry that owns
  just `lynq.sh/deletion-policy` replaces it.
- A resource stuck in conflict gets its pending template on the first apply after the upgrade,
  including that template's removals. If the older Lynq was refused on the first apply after the
  switch, there is no Apply entry, so the first row applies and leftovers from the merge period are
  removed too.

## Ownership and metadata

- Same namespace with `deletionPolicy: Delete`: ownerReference, so Kubernetes collects the object.
- Another namespace, a Namespace object, or `deletionPolicy: Retain`: the labels `lynq.sh/node` and
  `lynq.sh/node-namespace` instead. This is decided when the object is created. Removing an
  ownerReference during deletion is too late: the garbage collector has already chosen the object.
- Labels and annotations merge in `render.Object`: `spec.metadata`, then
  `labelsTemplate`/`annotationsTemplate`, then Lynq's own keys. Setting only the templates drops
  what the user wrote in `spec.metadata`.
- `creationPolicy: Once` marks the object `lynq.sh/created-once`. Later reconciles skip the
  write and still check the live object when `waitForReady` is enabled.

## Cleanup

- `status.appliedResources` holds `kind/namespace/name@id` keys. The name comes from
  `nameTemplate` or the rendered `spec.metadata.name`. Orphan detection compares group, kind,
  namespace and name before applying new resources.
- `apiVersion|` stands in front of a key that Lynq 1.3.1 and earlier would write differently: a
  resource without `nameTemplate` (they record an empty name) or a kind `getAPIVersionForKind` does
  not resolve. After a rollback they delete the object of any other key they do not write
  themselves, and up to 1.3.0 they compare the whole key. With the prefix they find no such kind, so
  they keep the object and warn. Never add anything else to a key.
- A key without a version from 1.3.1 or earlier can be of any group, so it matches current objects by
  kind, namespace and name. An old key with an empty name is replaced on reconcile if the resource is
  still in the form. If the resource was removed already, there is no name to look up.
- The deletion policy of an orphan comes from its `lynq.sh/deletion-policy` annotation: the resource
  is gone from the LynqForm, so nothing else records it.
- `Retain` removes the LynqNode's tracking labels and owner reference and preserves other owner
  references. It adds `lynq.sh/orphaned: "true"`, `lynq.sh/orphaned-at` and `lynq.sh/orphaned-reason`
  (`RemovedFromTemplate` or `LynqNodeDeleted`). Adding the resource back to the LynqForm removes
  the markers.
- `status.appliedResources` is written in batches, so the stored list can miss resources that were
  just applied. The readiness tracker keeps the list each reconcile last published, and orphan
  detection uses both. Guard: `TestCleanup_ResourceDroppedBeforeItsStatusIsWritten`.
- A failed cleanup keeps its key, emits `OrphanCleanupFailed` and is retried on the next reconcile.
  Cleanup uses the recorded API version. Legacy keys fall back to `getAPIVersionForKind`.
- Deleting a LynqNode cleans up the current resources and retries any pending orphans from
  `status.appliedResources`. Each attempt has a 30-second limit. Cleanup errors keep the
  finalizer for a retry, except when Kubernetes garbage collection can finish the deletion
  through the node's owner reference. Delete hooks run around cleanup
  ([lifecycle-hooks.md](lifecycle-hooks.md)).

## Status writes must settle

A LynqNode status write is a watch event and therefore another reconcile. Anything that makes an
unchanged status serialize differently closes a loop that never ends.

- Sort every slice published into status. `appliedResources` is built by ranging over a map, and
  `skippedResourceIds` follows `TopologicalSort`. Unsorted, they rewrote most LynqNodes of an idle
  production cluster every minute and held the manager at about 2.7 times its CPU request.
  Guards: `TestRegression_SteadyStateReconcileDoesNotWriteStatus`,
  `TestRegression_AppliedResourcesIsSorted`.
- Dependency validation visits resource IDs in sorted order so the first invalid dependency
  produces the same condition message on each pass.
- Publishing a field is not changing it. Reconcilers publish their whole status on every pass, so
  `StatusManager.applyUpdate` compares each field with the stored value first.
  Guards: `TestManager_NoWriteWhenValuesUnchanged`, `TestManager_WritesWhenValueActuallyChanges`.
- The status manager keeps the latest value of each published field or condition per LynqNode.
  Each tick swaps the pending map and writes that batch while reconcilers fill the next one.
  It queues a failed write for up to three more flushes, including failures that exhaust the
  immediate conflict retries. A newer publish for the same node replaces the fields it publishes
  and gives the merged update a fresh retry budget.
  A `NotFound` response from the read or write drops the update.
- A flush can fall between two publishes of one reconcile. Publish `observedGeneration` after the
  conditions: with the previous `Ready=True` it would make the hub record the rollout as complete.
  Guard: `TestStatus_NewGenerationIsNeverPairedWithTheOldReady`.
- After the reconcilers stop, the manager flushes the remaining updates once with an uncached
  reader. Deletion discards queued updates and suppresses retries and metric publication from
  an in-flight batch before removing its series.
- A condition's `lastTransitionTime` records when its `status` last changed. Changes to
  `reason` or `message` on their own preserve that timestamp.
