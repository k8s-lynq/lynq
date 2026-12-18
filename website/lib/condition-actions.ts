/**
 * The hand-written half of /docs/reference/conditions: what each LynqNode condition reason means
 * and what to do about it. The reasons themselves come from the code (lib/reference.ts
 * `conditionReasons`), which fails the build when the code reports a Degraded reason this file does
 * not explain, or this file explains a reason the code no longer contains.
 *
 * Inline markup: `code` and [text](/path).
 */
export interface ConditionAction {
  /** The condition the reason appears on, with the status it has. */
  condition: 'Degraded=True' | 'Ready=False';
  meaning: string;
  action: string;
  /** False for a reason kept in code only so metric series from earlier versions are reset. */
  emitted?: false;
}

export const CONDITION_ACTIONS: Record<string, ConditionAction> = {
  HookFailed: {
    condition: 'Degraded=True',
    meaning:
      'A [lifecycle hook](/docs/concepts/lifecycle-hooks) Job failed or timed out under `failurePolicy: Fail`. A failed `preApply` hook keeps the new revision from being applied; a failed `postApply` hook keeps the node not Ready, which stalls a LynqForm rollout. The node is also `Ready=False` with this reason.',
    action:
      'Read the Job in `status.hooks.current.job` (`kubectl logs -n <namespace> job/<job>`) and fix the cause. Lynq does not retry an apply hook by itself: push a new revision, or annotate the node with `lynq.sh/retry-hooks` set to a new value to run it again.',
  },
  HookRunning: {
    condition: 'Ready=False',
    meaning:
      'A [lifecycle hook](/docs/concepts/lifecycle-hooks) of the current revision is running or has yet to run: a `preApply` hook (nothing of the new revision is applied yet) or a `postApply` hook (the resources are applied and Ready). The node is `Progressing`, not degraded.',
    action: 'None while it runs. The hook Job ends on its own or at its `timeoutSeconds`; `LynqHookRunningLong` fires after 30 minutes.',
  },
  ResourceFailures: {
    condition: 'Degraded=True',
    meaning:
      'At least one resource failed: its template did not render (`TemplateRenderError`), the API server rejected the apply (`ApplyFailed`), or it did not become Ready within `timeoutSeconds` of Lynq applying it (`ReadinessTimeout`). Resources that depend on it are skipped (`DependencySkipped`).',
    action:
      '`kubectl describe lynqnode <name>`: the Warning events name the resource ID and the error. Fix the LynqForm or the row; the node retries on its next reconcile, within 30 seconds.',
  },
  ResourceFailuresAndConflicts: {
    condition: 'Degraded=True',
    meaning:
      'At least one resource failed (see `ResourceFailures`) and at least one conflicts (see `ResourceConflicts`). Up to Lynq 1.1.23 a conflicting resource also counted as failed, so a conflict alone was reported with this reason.',
    action: 'Handle the conflicts as for `ResourceConflicts` and the failures as for `ResourceFailures`.',
  },
  ResourceConflicts: {
    condition: 'Degraded=True',
    meaning:
      'A resource conflicts, and nothing failed: it already exists and another field manager owns fields Lynq sets, for example after a `kubectl patch`. With `conflictPolicy: Stuck` (the default) Lynq leaves it alone, records `ResourceConflict`, and skips the resources that depend on it. A conflict is not counted in `failedResources`.',
    action:
      'Decide who owns the object. Delete or rename the existing one, change the `nameTemplate`, give the field back, or set `conflictPolicy: Force` to take its fields over ([conflict policy](/docs/concepts/policies)). Lynq retries the apply on every reconcile, so the condition usually clears within one reconcile of the fix; a resource held back behind a dependency that is not Ready yet is retried once the dependency is, and after a controller restart at the next periodic re-apply.',
  },
  VariablesBuildError: {
    condition: 'Degraded=True',
    meaning:
      "The node's template variables could not be read from its annotations, for example extra values that are not valid JSON. The LynqHub writes these annotations; they break when the LynqNode is edited by hand.",
    action:
      'Do not edit LynqNodes. The condition message has the parse error; the next hub sync rewrites the annotations from the row.',
  },
  DependencyCycle: {
    condition: 'Degraded=True',
    meaning: "The resources' `dependIds` form a cycle, so there is no order to apply them in. Nothing is applied.",
    action: 'Fix `dependIds` in the LynqForm. The message names the cycle.',
  },
  InvalidDependencies: {
    condition: 'Degraded=True',
    meaning: 'A resource ID is missing or duplicated, or a dependency refers to a resource that does not exist. Nothing is applied.',
    action: 'Use the condition message to fix the resource IDs or `dependIds` in the LynqForm.',
  },
  ResourcesNotReady: {
    condition: 'Degraded=True',
    meaning:
      'Reported by earlier versions for a node that was only not ready. A not-ready node is now `Ready=False` with `NotAllResourcesReady` and is not degraded.',
    action: 'None. If an alert still matches it, it is matching an old series.',
    emitted: false,
  },
  TemplateRenderError: {
    condition: 'Degraded=True',
    meaning: 'Reported by earlier versions. A template that does not render now fails its resource, so the node reports `ResourceFailures` and a `TemplateRenderError` event.',
    action: 'See `ResourceFailures`.',
    emitted: false,
  },
  NotAllResourcesReady: {
    condition: 'Ready=False',
    meaning:
      'No resource failed or conflicts; some are still rolling out or recovering, for example a Deployment waiting for pods. The node is not degraded.',
    action:
      'Usually nothing: it turns Ready by itself. If it lasts, look at the workload (`kubectl rollout status`). A change Lynq applied that never becomes Ready fails after `timeoutSeconds`; a resource that was Ready and dropped out is left to its own controller.',
  },
  ResourcesFailed: {
    condition: 'Ready=False',
    meaning: 'The Ready side of `ResourceFailures`.',
    action: 'See `ResourceFailures`.',
  },
  ResourcesConflicted: {
    condition: 'Ready=False',
    meaning: 'The Ready side of `ResourceConflicts`.',
    action: 'See `ResourceConflicts`.',
  },
  ResourcesFailedAndConflicted: {
    condition: 'Ready=False',
    meaning: 'The Ready side of `ResourceFailuresAndConflicts`.',
    action: 'See `ResourceFailuresAndConflicts`.',
  },
  DependencyError: {
    condition: 'Ready=False',
    meaning: 'The dependency graph could not be built. See `InvalidDependencies` or `DependencyCycle` for details.',
    action: 'See the Degraded condition for the dependency error.',
  },
  SortError: {
    condition: 'Ready=False',
    meaning: 'The resources could not be put in dependency order.',
    action: 'See the Degraded condition for the dependency error.',
  },
};
