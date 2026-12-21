/*
Copyright 2025.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

package controller

// Lifecycle hooks: Jobs a LynqForm runs before and after a LynqNode's desired revision is applied,
// and before and after its resources are cleaned up. Design: docs/design/lifecycle-hooks.md.
//
// The state lives in LynqNode.status.hooks and nowhere else: a restart must read the same decision,
// or a migration would run twice. It is written on transitions only, directly rather than through
// the batched StatusManager, so the next reconcile acts on it. Job names are deterministic, so a
// reconcile that reads a stale cache either finds the Job it already created (AlreadyExists) or
// finds it finished and records it, and never runs a hook twice for the same revision and attempt.

import (
	"context"
	stderrors "errors"
	"fmt"
	"strings"
	"sync"
	"time"

	batchv1 "k8s.io/api/batch/v1"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/equality"
	"k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/controller/controllerutil"
	"sigs.k8s.io/controller-runtime/pkg/log"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/metrics"
	"github.com/k8s-lynq/lynq/internal/render"
	"github.com/k8s-lynq/lynq/internal/template"
)

const (
	// hookPollInterval is how often a node with a running hook Job is reconciled. Apply hook Jobs
	// are owned and their status changes also trigger a reconcile; delete hook Jobs are not owned.
	hookPollInterval = 5 * time.Second
	// hookFailedRequeue is the requeue of a node whose apply hook failed: nothing changes until a
	// new revision or a retry request, and both arrive as watch events.
	hookFailedRequeue = 30 * time.Second
	// deleteHookBackoffBase and deleteHookBackoffMax bound the wait between attempts of a failed
	// delete hook under failurePolicy Fail.
	deleteHookBackoffBase = 30 * time.Second
	deleteHookBackoffMax  = 5 * time.Minute

	hookResultSucceeded = "succeeded"
	hookResultFailed    = "failed"
	hookResultTimeout   = "timeout"
	hookResultMissing   = "missing"
	// hookResultRenderError is a hook whose Job could not be rendered: no Job ran, and none will
	// until the hook or the row changes.
	hookResultRenderError = "render-error"

	hookSkipNamespaceTerminating = "namespace-terminating"
	hookSkipAnnotation           = "skip-annotation"
	hookSkipNeverApplied         = "never-applied"
	hookSkipIgnorePolicy         = "ignore-policy"
)

// stageOutcome is where one stage's hooks are after a reconcile.
type stageOutcome int

const (
	stageWaiting stageOutcome = iota // a Job is running, or a failed one waits out its backoff
	stageDone                        // every hook of the stage succeeded or was ignored
	stageFailed                      // a hook failed under failurePolicy Fail
	stageStale                       // the cached hook status has not caught up yet
)

// hookJobState is what a hook Job reports.
type hookJobState int

const (
	jobRunning hookJobState = iota
	jobSucceeded
	jobFailed
	jobTimedOut
)

// applyHookVerdict is what the apply hooks allow and report for this reconcile.
type applyHookVerdict struct {
	stale bool
	// active indicates configured apply hooks or a superseded apply Job still being drained.
	active bool
	// allowApply: the node's resources may be applied (and orphans removed) in this reconcile.
	allowApply bool
	// ready: the current revision's apply hooks all succeeded.
	ready bool
	// running: a hook of the current or a superseded revision is running or has yet to run.
	running bool
	// failed: a hook failed under failurePolicy Fail.
	failed bool
	// message describes the hook phase for the Ready/Degraded conditions.
	message string
	// requeue asks for a sooner reconcile than the default.
	requeue time.Duration
}

// nodeRevision is the node's desired revision (render.Revision).
func nodeRevision(node *lynqv1.LynqNode) string {
	return render.Revision(render.NodeRevisionInputs{
		Spec:      &node.Spec,
		HostOrURL: node.Annotations["lynq.sh/hostOrUrl"],
		Activate:  node.Annotations["lynq.sh/activate"],
		Extra:     node.Annotations["lynq.sh/extra"],
		HubID:     node.Annotations["lynq.sh/hubId"],
	})
}

// driveApplyHooks advances the apply state machine as far as it can in this reconcile and says
// what the rest of the reconcile may do. Call it before applying with afterApply=false, and after
// with afterApply=true and whether every resource is Ready.
func (r *LynqNodeReconciler) driveApplyHooks(ctx context.Context, node *lynqv1.LynqNode, vars template.Variables,
	afterApply, resourcesReady bool) (applyHookVerdict, error) {
	hooks := node.Spec.Hooks
	hasApplyHooks := hooks.HasApplyHooks()
	saved := node.Status.Hooks
	inFlight := saved != nil && saved.Current != nil && saved.Current.Job != "" && saved.Current.FinishedAt == nil &&
		(saved.Phase == lynqv1.HookPhasePreApply || saved.Phase == lynqv1.HookPhasePostApply)
	revision := nodeRevision(node)
	hs := &lynqv1.HookStatus{}
	if saved != nil {
		hs = saved.DeepCopy()
	}

	verdict := applyHookVerdict{active: true}
	// The recorded Job belongs to the old revision and may have no match in the new spec.
	if inFlight && hs.Revision != revision {
		outcome, requeue, err := r.waitForSupersededHook(ctx, node, hs)
		verdict.requeue = requeue
		if outcome == stageStale {
			verdict.stale = true
			return verdict, nil
		}
		if outcome == stageWaiting {
			return r.finishApplyVerdict(ctx, node, hs, revision, verdict, err)
		}
		r.clearHookFailedMetric(node, hs)
		hs.Current = nil
		hs.Message = ""
	}
	if !afterApply && r.apiReader != nil {
		job, err := r.runningSupersededHookJob(ctx, node, revision)
		if err != nil {
			return applyHookVerdict{active: true, running: true, requeue: hookPollInterval,
				message: "Waiting to check for apply hook Jobs"}, err
		}
		if job != "" {
			return applyHookVerdict{active: true, running: true, requeue: hookPollInterval,
				message: fmt.Sprintf("Waiting for superseded apply hook Job %s", job)}, nil
		}
	}
	if !hasApplyHooks {
		if !inFlight {
			return applyHookVerdict{}, nil
		}
		hs.Phase = ""
		return applyHookVerdict{}, r.persistHookStatus(ctx, node, hs)
	}

	r.handleRetryRequest(node, hs)
	if hs.Revision != revision {
		r.clearHookFailedMetric(node, hs)
		hs.Revision = revision
		hs.Phase = lynqv1.HookPhasePreApply
		hs.Current = nil
		hs.Message = ""
	}

	var err error
	for step := 0; step < 8; step++ { // each pass makes one transition; 8 bounds a bug, not a flow
		switch hs.Phase {
		case lynqv1.HookPhasePreApply:
			var outcome stageOutcome
			outcome, verdict.requeue, err = r.runHookStage(ctx, node, hs, lynqv1.HookStagePreApply, hooks.PreApply, vars, hs.Revision, "", false)
			if err != nil {
				return r.finishApplyVerdict(ctx, node, hs, revision, verdict, err)
			}
			switch outcome {
			case stageStale:
				verdict.stale = true
				return verdict, nil
			case stageWaiting:
				return r.finishApplyVerdict(ctx, node, hs, revision, verdict, nil)
			case stageFailed:
				hs.Phase = lynqv1.HookPhaseFailed
				continue
			}
			hs.Phase = lynqv1.HookPhaseApplying
			hs.Current = nil
			hs.Message = ""

		case lynqv1.HookPhaseApplying:
			if !afterApply || !resourcesReady {
				return r.finishApplyVerdict(ctx, node, hs, revision, verdict, nil)
			}
			hs.Phase = lynqv1.HookPhasePostApply

		case lynqv1.HookPhasePostApply:
			var outcome stageOutcome
			outcome, verdict.requeue, err = r.runHookStage(ctx, node, hs, lynqv1.HookStagePostApply, hooks.PostApply, vars, hs.Revision, "", false)
			if err != nil {
				return r.finishApplyVerdict(ctx, node, hs, revision, verdict, err)
			}
			switch outcome {
			case stageStale:
				verdict.stale = true
				return verdict, nil
			case stageWaiting:
				return r.finishApplyVerdict(ctx, node, hs, revision, verdict, nil)
			case stageFailed:
				hs.Phase = lynqv1.HookPhaseFailed
				continue
			}
			hs.Phase = lynqv1.HookPhaseSynced
			hs.CompletedRevision = hs.Revision
			hs.Current = nil
			hs.Message = ""

		default: // Synced, Failed, or a delete phase left over (cannot happen while not deleting)
			if hs.Phase == "" {
				hs.Phase = lynqv1.HookPhasePreApply
				continue
			}
			return r.finishApplyVerdict(ctx, node, hs, revision, verdict, nil)
		}
	}
	return r.finishApplyVerdict(ctx, node, hs, revision, verdict, nil)
}

// finishApplyVerdict persists hs and turns the phase into what the reconcile may do.
func (r *LynqNodeReconciler) finishApplyVerdict(ctx context.Context, node *lynqv1.LynqNode, hs *lynqv1.HookStatus,
	revision string, verdict applyHookVerdict, err error) (applyHookVerdict, error) {
	current := hs.Revision == revision
	switch hs.Phase {
	case lynqv1.HookPhaseApplying, lynqv1.HookPhasePostApply, lynqv1.HookPhaseSynced:
		verdict.allowApply = current
	case lynqv1.HookPhaseFailed:
		// A failed postApply leaves the revision's resources applied; keep correcting drift on
		// them. A failed preApply never lets the revision out.
		verdict.allowApply = current && hs.Current != nil && hs.Current.Stage == lynqv1.HookStagePostApply
		verdict.failed = true
	}
	verdict.ready = current && hs.Phase == lynqv1.HookPhaseSynced
	verdict.running = !verdict.ready && !verdict.failed

	switch {
	case verdict.failed:
		verdict.message = hs.Message
		if verdict.requeue == 0 {
			verdict.requeue = hookFailedRequeue
		}
	case hs.Phase == lynqv1.HookPhaseApplying:
		verdict.message = "Waiting for resources to become ready before postApply hooks"
		if len(node.Spec.Hooks.PostApply) == 0 {
			verdict.message = "Waiting for resources to become ready"
		}
	case verdict.running:
		verdict.message = hs.Message
		if verdict.message == "" {
			verdict.message = fmt.Sprintf("Lifecycle hooks in phase %s", hs.Phase)
		}
		if verdict.requeue == 0 && hs.Phase != lynqv1.HookPhaseApplying {
			verdict.requeue = hookPollInterval
		}
	}

	if perr := r.persistHookStatus(ctx, node, hs); perr != nil && err == nil {
		err = perr
	}
	return verdict, err
}

// handleRetryRequest re-arms a failed stage when lynq.sh/retry-hooks carries a new value.
func (r *LynqNodeReconciler) handleRetryRequest(node *lynqv1.LynqNode, hs *lynqv1.HookStatus) {
	token := node.Annotations[lynqv1.AnnotationRetryHooks]
	if token == "" || token == hs.RetryToken {
		return
	}
	hs.RetryToken = token
	if hs.Phase != lynqv1.HookPhaseFailed || hs.Current == nil {
		return
	}
	stage := hs.Current.Stage
	r.clearHookFailedMetric(node, hs)
	hs.Current = &lynqv1.HookRun{Stage: stage, ID: hs.Current.ID, Attempt: hs.Current.Attempt + 1}
	switch stage {
	case lynqv1.HookStagePreApply:
		hs.Phase = lynqv1.HookPhasePreApply
	case lynqv1.HookStagePostApply:
		hs.Phase = lynqv1.HookPhasePostApply
	}
	hs.Message = ""
	r.Recorder.Eventf(node, corev1.EventTypeNormal, "HookRetryRequested",
		"Retrying %s hook '%s' (attempt %d) as requested by %s", stage, hs.Current.ID, hs.Current.Attempt, lynqv1.AnnotationRetryHooks)
}

// waitForSupersededHook observes the one Job already started before letting a newer revision proceed.
func (r *LynqNodeReconciler) waitForSupersededHook(ctx context.Context, node *lynqv1.LynqNode, hs *lynqv1.HookStatus) (stageOutcome, time.Duration, error) {
	run := hs.Current
	job, stale, err := r.getHookJob(ctx, node, run.Job)
	switch {
	case stale:
		return stageStale, hookPollInterval, nil
	case errors.IsNotFound(err):
		metrics.LynqNodeHookRunning.WithLabelValues(node.Name, node.Namespace, strings.ToLower(string(run.Stage)), run.ID).Set(0)
		return stageDone, 0, nil
	case err != nil:
		return stageWaiting, 0, err
	}
	result, _ := r.observeHookJob(ctx, node, hs, job)
	if result == "" {
		return stageWaiting, hookPollInterval, nil
	}
	return stageDone, 0, nil
}

// A Job can exist before its status.hooks write, even if the current spec has no hooks.
func (r *LynqNodeReconciler) runningSupersededHookJob(ctx context.Context, node *lynqv1.LynqNode, revision string) (string, error) {
	jobs := &batchv1.JobList{}
	if err := r.apiReader.List(ctx, jobs, client.InNamespace(node.Namespace),
		client.MatchingLabels{render.LabelHookNode: node.Name}); err != nil {
		return "", fmt.Errorf("failed to list apply hook Jobs: %w", err)
	}
	shortRevision := render.ShortRevision(revision)
	for i := range jobs.Items {
		job := &jobs.Items[i]
		stage := job.Labels[render.LabelHookStage]
		if (stage != "preapply" && stage != "postapply") || job.Labels[render.LabelHookRevision] == shortRevision ||
			!metav1.IsControlledBy(job, node) {
			continue
		}
		if state, _ := hookJobStatus(job); state == jobRunning {
			return job.Name, nil
		}
	}
	return "", nil
}

// runHookStage drives one stage's hooks, in order, one Job at a time. revision goes into the Job
// names. autoRetry re-runs a failed hook under failurePolicy Fail after a backoff (delete hooks);
// without it a failure is final for the revision (apply hooks).
func (r *LynqNodeReconciler) runHookStage(ctx context.Context, node *lynqv1.LynqNode, hs *lynqv1.HookStatus,
	stage lynqv1.HookStage, hooks []lynqv1.THook, vars template.Variables, revision, deleteReason string,
	autoRetry bool) (stageOutcome, time.Duration, error) {
	logger := log.FromContext(ctx)

	idx := 0
	if hs.Current != nil && hs.Current.Stage == stage {
		idx = -1
		for i := range hooks {
			if hooks[i].ID == hs.Current.ID {
				idx = i
				break
			}
		}
		if idx < 0 {
			// The hook in flight left the spec (a delete hook edited mid-deletion). Start over;
			// hooks are idempotent.
			idx = 0
			hs.Current = nil
		}
	} else {
		hs.Current = nil
	}

	for ; idx < len(hooks); idx++ {
		hook := hooks[idx]
		if hs.Current == nil || hs.Current.Stage != stage || hs.Current.ID != hook.ID {
			hs.Current = &lynqv1.HookRun{Stage: stage, ID: hook.ID, Attempt: 1}
		}
		run := hs.Current

		// A failed run that was already recorded.
		if run.FinishedAt != nil {
			if !autoRetry {
				return stageFailed, 0, nil
			}
			wait := deleteHookBackoff(run.Attempt) - time.Since(run.FinishedAt.Time)
			if wait > 0 {
				return stageWaiting, wait, nil
			}
			hs.Current = &lynqv1.HookRun{Stage: stage, ID: hook.ID, Attempt: run.Attempt + 1}
			run = hs.Current
		}

		run.Job = render.HookJobName(node.Name, stage, hook.ID, revision, run.Attempt)
		job, stale, err := r.getHookJob(ctx, node, run.Job)
		if stale {
			return stageStale, hookPollInterval, nil
		}
		if errors.IsNotFound(err) {
			if run.StartedAt != nil {
				now := metav1.Now()
				run.FinishedAt = &now
				r.Recorder.Eventf(node, corev1.EventTypeWarning, "HookFailed",
					"%s hook '%s' Job %s is missing (attempt %d)", stage, hook.ID, run.Job, run.Attempt)
				recordHookResult(node, run, hookResultMissing, now.Sub(run.StartedAt.Time).Seconds())
				outcome, requeue, next := r.recordHookFailure(node, hs, hook, hookResultMissing, autoRetry, true)
				if next {
					continue
				}
				return outcome, requeue, nil
			}
			if err := r.startHookJob(ctx, node, hs, hook, stage, vars, revision, deleteReason); err != nil {
				var renderErr *hookRenderError
				if !stderrors.As(err, &renderErr) {
					return stageWaiting, 0, err
				}
				// A template error is not transient: retrying the reconcile renders the same error
				// forever. Record it as a failed run, so failurePolicy, the Degraded condition and
				// the alerts treat it like a Job that failed.
				now := metav1.Now()
				run.StartedAt, run.FinishedAt = &now, &now
				r.Recorder.Eventf(node, corev1.EventTypeWarning, "HookFailed",
					"%s hook '%s' could not be rendered (attempt %d): %v", stage, hook.ID, run.Attempt, renderErr.err)
				logger.Info("Hook could not be rendered", "stage", stage, "hook", hook.ID, "error", renderErr.err)
				recordHookResult(node, run, hookResultRenderError, 0)
				outcome, requeue, next := r.recordHookFailure(node, hs, hook, hookResultRenderError, autoRetry, true)
				if next {
					continue
				}
				return outcome, requeue, nil
			}
			return stageWaiting, hookPollInterval, nil
		}
		if err != nil {
			return stageWaiting, 0, err
		}
		result, record := r.observeHookJob(ctx, node, hs, job)
		switch result {
		case "":
			return stageWaiting, hookPollInterval, nil
		case hookResultSucceeded:
			hs.Current = nil
			hs.Message = ""
			continue
		}
		outcome, requeue, next := r.recordHookFailure(node, hs, hook, result, autoRetry, record)
		if next {
			continue
		}
		return outcome, requeue, nil
	}

	hs.Current = nil
	return stageDone, 0, nil
}

// observeHookJob records the outcome of the current Job. An empty result means it is still running.
func (r *LynqNodeReconciler) observeHookJob(ctx context.Context, node *lynqv1.LynqNode, hs *lynqv1.HookStatus, job *batchv1.Job) (string, bool) {
	run := hs.Current
	stage := run.Stage
	if run.StartedAt == nil {
		// Created by an earlier reconcile whose status write was lost.
		run.StartedAt = &job.CreationTimestamp
	}
	state, finishedAt := hookJobStatus(job)
	labels := []string{node.Name, node.Namespace, strings.ToLower(string(stage)), run.ID}
	if state == jobRunning {
		metrics.LynqNodeHookRunning.WithLabelValues(labels...).Set(1)
		hs.Message = fmt.Sprintf("%s hook '%s' is running (Job %s)", stage, run.ID, run.Job)
		return "", false
	}

	run.FinishedAt = &finishedAt
	metrics.LynqNodeHookRunning.WithLabelValues(labels...).Set(0)
	// A stale node can still point to a finished Job whose outcome was already announced.
	record := r.hookOutcomes.first(job)
	logger := log.FromContext(ctx)
	result := hookResultFailed
	switch state {
	case jobSucceeded:
		result = hookResultSucceeded
		metrics.LynqNodeHookFailed.WithLabelValues(labels...).Set(0)
		if record {
			r.Recorder.Eventf(node, corev1.EventTypeNormal, "HookSucceeded",
				"%s hook '%s' succeeded (Job %s, attempt %d)", stage, run.ID, run.Job, run.Attempt)
			logger.Info("Hook succeeded", "stage", stage, "hook", run.ID, "job", run.Job)
		}
	case jobTimedOut:
		result = hookResultTimeout
		if record {
			r.Recorder.Eventf(node, corev1.EventTypeWarning, "HookTimedOut",
				"%s hook '%s' did not finish within its timeout (Job %s, attempt %d). Read its logs: kubectl logs -n %s job/%s",
				stage, run.ID, run.Job, run.Attempt, node.Namespace, run.Job)
		}
	case jobFailed:
		if record {
			r.Recorder.Eventf(node, corev1.EventTypeWarning, "HookFailed",
				"%s hook '%s' failed (Job %s, attempt %d). Read its logs: kubectl logs -n %s job/%s",
				stage, run.ID, run.Job, run.Attempt, node.Namespace, run.Job)
		}
	}
	if record {
		recordHookResult(node, run, result, finishedAt.Sub(run.StartedAt.Time).Seconds())
		if state != jobSucceeded {
			logger.Info("Hook did not succeed", "stage", stage, "hook", run.ID, "job", run.Job, "result", result)
		}
	}
	return result, record
}

func recordHookResult(node *lynqv1.LynqNode, run *lynqv1.HookRun, result string, duration float64) {
	stage := strings.ToLower(string(run.Stage))
	metrics.HookRunsTotal.WithLabelValues(node.Namespace, stage, run.ID, result).Inc()
	metrics.HookDuration.WithLabelValues(stage, result).Observe(duration)
}

func (r *LynqNodeReconciler) getHookJob(ctx context.Context, node *lynqv1.LynqNode, name string) (*batchv1.Job, bool, error) {
	job := &batchv1.Job{}
	key := client.ObjectKey{Namespace: node.Namespace, Name: name}
	err := r.Get(ctx, key, job)
	if !errors.IsNotFound(err) || r.apiReader == nil {
		return job, false, err
	}

	err = r.apiReader.Get(ctx, key, job)
	if !errors.IsNotFound(err) {
		return job, false, err
	}

	// A stale node can still describe a run whose outcome has already been recorded.
	latest := &lynqv1.LynqNode{}
	if readErr := r.apiReader.Get(ctx, client.ObjectKeyFromObject(node), latest); readErr != nil {
		if errors.IsNotFound(readErr) {
			return nil, true, nil
		}
		return nil, false, fmt.Errorf("failed to verify hook status for Job %s: %w", name, readErr)
	}
	stale := latest.UID != node.UID || !equality.Semantic.DeepEqual(node.Status.Hooks, latest.Status.Hooks)
	return job, stale, err
}

// recordHookFailure records a run of hs.Current that did not succeed and applies the hook's
// failurePolicy. next is true when the stage goes on with its next hook (failurePolicy Ignore).
func (r *LynqNodeReconciler) recordHookFailure(node *lynqv1.LynqNode, hs *lynqv1.HookStatus, hook lynqv1.THook,
	result string, autoRetry, record bool) (outcome stageOutcome, requeue time.Duration, next bool) {
	run := hs.Current
	stage := run.Stage
	stageLabel := strings.ToLower(string(stage))
	labels := []string{node.Name, node.Namespace, stageLabel, hook.ID}
	metrics.LynqNodeHookRunning.WithLabelValues(labels...).Set(0)

	if hook.FailurePolicy == lynqv1.HookFailurePolicyIgnore {
		if record {
			metrics.HookSkippedTotal.WithLabelValues(node.Namespace, stageLabel, hookSkipIgnorePolicy).Inc()
		}
		metrics.LynqNodeHookFailed.WithLabelValues(labels...).Set(0)
		hs.Current = nil
		return stageWaiting, 0, true
	}

	metrics.LynqNodeHookFailed.WithLabelValues(labels...).Set(1)
	hs.Message = fmt.Sprintf("%s hook '%s' %s (Job %s, attempt %d)", stage, hook.ID, result, run.Job, run.Attempt)
	if autoRetry {
		return stageWaiting, deleteHookBackoff(run.Attempt), false
	}
	return stageFailed, 0, false
}

// hookRenderError is a hook whose Job could not be rendered from its template.
type hookRenderError struct{ err error }

func (e *hookRenderError) Error() string { return e.err.Error() }
func (e *hookRenderError) Unwrap() error { return e.err }

// startHookJob renders and creates the Job of hs.Current. An apply hook Job is owned by the node
// and replaces the hook's Jobs of earlier revisions; a delete hook Job has no owner (foreground
// deletion would delete it with the node) and expires by ttlSecondsAfterFinished.
func (r *LynqNodeReconciler) startHookJob(ctx context.Context, node *lynqv1.LynqNode, hs *lynqv1.HookStatus,
	hook lynqv1.THook, stage lynqv1.HookStage, vars template.Variables, revision, deleteReason string) error {
	run := hs.Current
	hookVars := render.HookVariables(vars, stage, hook.ID, revision, deleteReason)
	obj, err := render.HookJob(r.getTemplateEngine(), hook, stage, hookVars, run.Job, revision, node.Name, node.Namespace)
	if err != nil {
		return &hookRenderError{err: fmt.Errorf("failed to render %s hook %s: %w", stage, hook.ID, err)}
	}

	applyStage := stage == lynqv1.HookStagePreApply || stage == lynqv1.HookStagePostApply
	if applyStage {
		if err := controllerutil.SetControllerReference(node, obj, r.Scheme); err != nil {
			return fmt.Errorf("failed to own hook Job: %w", err)
		}
	}

	if err := r.Create(ctx, obj); err != nil && !errors.IsAlreadyExists(err) {
		return fmt.Errorf("failed to create hook Job %s: %w", run.Job, err)
	}

	now := metav1.Now()
	run.StartedAt = &now
	run.FinishedAt = nil
	labels := []string{node.Name, node.Namespace, strings.ToLower(string(stage)), hook.ID}
	metrics.LynqNodeHookRunning.WithLabelValues(labels...).Set(1)
	metrics.LynqNodeHookStartedTimestamp.WithLabelValues(labels...).Set(float64(now.Unix()))
	metrics.LynqNodeHookAttempt.WithLabelValues(labels...).Set(float64(run.Attempt))
	hs.Message = fmt.Sprintf("%s hook '%s' is running (Job %s)", stage, hook.ID, run.Job)
	r.Recorder.Eventf(node, corev1.EventTypeNormal, "HookStarted",
		"%s hook '%s' started (Job %s, attempt %d)", stage, hook.ID, run.Job, run.Attempt)

	if applyStage {
		r.deleteSupersededHookJobs(ctx, node, stage, hook.ID, run.Job)
	}
	return nil
}

// deleteSupersededHookJobs removes a hook's Jobs other than keep, so one Job per hook is left
// for debugging. Best effort: a Job left behind is garbage collected with the node.
func (r *LynqNodeReconciler) deleteSupersededHookJobs(ctx context.Context, node *lynqv1.LynqNode, stage lynqv1.HookStage, hookID, keep string) {
	jobs := &batchv1.JobList{}
	if err := r.List(ctx, jobs, client.InNamespace(node.Namespace), client.MatchingLabels{
		render.LabelHookNode:  node.Name,
		render.LabelHookStage: strings.ToLower(string(stage)),
		render.LabelHookID:    hookID,
	}); err != nil {
		return
	}
	for i := range jobs.Items {
		job := &jobs.Items[i]
		if job.Name == keep || !metav1.IsControlledBy(job, node) {
			continue
		}
		_ = r.Delete(ctx, job, client.PropagationPolicy(metav1.DeletePropagationBackground))
	}
}

// hookJobStatus reads a Job's outcome and when it finished.
func hookJobStatus(job *batchv1.Job) (hookJobState, metav1.Time) {
	for _, cond := range job.Status.Conditions {
		if cond.Status != corev1.ConditionTrue {
			continue
		}
		switch cond.Type {
		case batchv1.JobComplete:
			return jobSucceeded, finishedTime(job, cond)
		case batchv1.JobFailed:
			if cond.Reason == batchv1.JobReasonDeadlineExceeded {
				return jobTimedOut, finishedTime(job, cond)
			}
			return jobFailed, finishedTime(job, cond)
		}
	}
	return jobRunning, metav1.Time{}
}

func finishedTime(job *batchv1.Job, cond batchv1.JobCondition) metav1.Time {
	if job.Status.CompletionTime != nil {
		return *job.Status.CompletionTime
	}
	if !cond.LastTransitionTime.IsZero() {
		return cond.LastTransitionTime
	}
	return metav1.Now()
}

// deleteHookBackoff is the wait after a delete hook's attempt failed: 30s doubling to 5m.
func deleteHookBackoff(attempt int32) time.Duration {
	wait := deleteHookBackoffBase
	for i := int32(1); i < attempt && wait < deleteHookBackoffMax; i++ {
		wait *= 2
	}
	if wait > deleteHookBackoffMax {
		wait = deleteHookBackoffMax
	}
	return wait
}

// clearHookFailedMetric resets the failed gauge of the hook hs last recorded, when a retry or a
// new revision supersedes it.
func (r *LynqNodeReconciler) clearHookFailedMetric(node *lynqv1.LynqNode, hs *lynqv1.HookStatus) {
	if hs.Current == nil {
		return
	}
	metrics.LynqNodeHookFailed.WithLabelValues(node.Name, node.Namespace,
		strings.ToLower(string(hs.Current.Stage)), hs.Current.ID).Set(0)
}

// persistHookStatus writes status.hooks when it changed. It patches only that field, directly:
// the next reconcile must see the transition (the batched StatusManager could still be holding it),
// and an unchanged status writes nothing (invariant 6).
func (r *LynqNodeReconciler) persistHookStatus(ctx context.Context, node *lynqv1.LynqNode, hs *lynqv1.HookStatus) error {
	if equality.Semantic.DeepEqual(node.Status.Hooks, hs) {
		return nil
	}
	base := node.DeepCopy()
	node.Status.Hooks = hs.DeepCopy()
	if err := r.Status().Patch(ctx, node, client.MergeFrom(base)); err != nil {
		if errors.IsNotFound(err) {
			return nil
		}
		return fmt.Errorf("failed to record hook status: %w", err)
	}
	return nil
}

// applyHookVerdictToStatus folds the apply hooks into the node's conditions: the node is Ready only
// once the current revision's hooks succeeded, Progressing while one runs, and Degraded when one
// failed.
func applyHookVerdictToStatus(update *LynqNodeStatusUpdate, verdict applyHookVerdict) {
	if !verdict.active || verdict.ready {
		return
	}
	for i := range update.Conditions {
		cond := &update.Conditions[i]
		switch cond.Type {
		case ConditionTypeReady:
			if cond.Status == metav1.ConditionTrue || verdict.failed {
				cond.Status = metav1.ConditionFalse
				cond.Reason = ReasonHookRunning
				if verdict.failed {
					cond.Reason = ReasonHookFailed
				}
				cond.Message = verdict.message
			}
		case ConditionTypeProgressing:
			if verdict.running && cond.Status == metav1.ConditionFalse {
				cond.Status = metav1.ConditionTrue
				cond.Reason = ReasonHookRunning
				cond.Message = verdict.message
			}
		case ConditionTypeDegraded:
			if verdict.failed && cond.Status == metav1.ConditionFalse {
				cond.Status = metav1.ConditionTrue
				cond.Reason = ReasonHookFailed
				cond.Message = verdict.message
			}
		}
	}
	update.IsReady = false
	if verdict.failed {
		update.IsDegraded = true
	}
}

// hookOnlyStatus is the status of a reconcile that applied nothing because a hook holds the
// revision back: the resource counts stay as last published, the conditions say why.
func hookOnlyStatus(node *lynqv1.LynqNode, verdict applyHookVerdict) *LynqNodeStatusUpdate {
	update := &LynqNodeStatusUpdate{
		DesiredResources:    node.Status.DesiredResources,
		ReadyResources:      node.Status.ReadyResources,
		FailedResources:     node.Status.FailedResources,
		ConflictedResources: 0,
		AppliedResources:    node.Status.AppliedResources,
	}
	ready := metav1.Condition{Type: ConditionTypeReady, Status: metav1.ConditionFalse, Reason: ReasonHookRunning, Message: verdict.message}
	progressing := metav1.Condition{Type: ConditionTypeProgressing, Status: metav1.ConditionTrue, Reason: ReasonHookRunning, Message: verdict.message}
	degraded := metav1.Condition{Type: ConditionTypeDegraded, Status: metav1.ConditionFalse, Reason: "Healthy", Message: "Waiting for lifecycle hooks"}
	if verdict.failed {
		ready.Reason = ReasonHookFailed
		progressing.Status = metav1.ConditionFalse
		progressing.Reason = ReasonHookFailed
		degraded.Status = metav1.ConditionTrue
		degraded.Reason = ReasonHookFailed
		degraded.Message = verdict.message
		update.IsDegraded = true
	}
	update.Conditions = []metav1.Condition{ready, progressing, degraded}
	return update
}

// deleteHookSkipReason says why a node's delete hooks must not run, or "" when they run.
func (r *LynqNodeReconciler) deleteHookSkipReason(ctx context.Context, node *lynqv1.LynqNode) string {
	if node.Annotations[lynqv1.AnnotationSkipHooks] == AnnotationValueTrue {
		return hookSkipAnnotation
	}
	if len(node.Status.AppliedResources) == 0 && (node.Status.Hooks == nil || node.Status.Hooks.Revision == "") {
		return hookSkipNeverApplied
	}
	ns := &corev1.Namespace{}
	if err := r.Get(ctx, client.ObjectKey{Name: node.Namespace}, ns); err == nil && !ns.DeletionTimestamp.IsZero() {
		// A Job cannot be created in a terminating namespace; retrying would hold the namespace's
		// deletion forever.
		return hookSkipNamespaceTerminating
	}
	return ""
}

// driveDeleteHooks runs a node's deletion: preDelete hooks, the resource cleanup, postDelete hooks.
// done is true once the finalizer may be removed.
func (r *LynqNodeReconciler) driveDeleteHooks(ctx context.Context, node *lynqv1.LynqNode,
	cleanup func(context.Context) error) (done bool, requeue time.Duration, err error) {
	hooks := node.Spec.Hooks
	hs := &lynqv1.HookStatus{}
	if node.Status.Hooks != nil {
		hs = node.Status.Hooks.DeepCopy()
	}
	deleting := hs.Phase == lynqv1.HookPhasePreDelete || hs.Phase == lynqv1.HookPhaseCleanup || hs.Phase == lynqv1.HookPhasePostDelete

	if reason := r.deleteHookSkipReason(ctx, node); reason != "" {
		// The never-applied check reads state that only matters before deletion started.
		if reason != hookSkipNeverApplied || !deleting {
			if hs.Phase != lynqv1.HookPhasePostDelete {
				if err := cleanup(ctx); err != nil {
					return false, 0, err
				}
			}
			r.skipDeleteHooks(node, hs, reason)
			return true, 0, nil
		}
	}

	if !deleting {
		r.clearHookFailedMetric(node, hs)
		hs.Phase = lynqv1.HookPhasePreDelete
		hs.Current = nil
		hs.Message = ""
	}

	reason := node.Annotations[lynqv1.AnnotationDeleteReason]
	if reason == "" {
		reason = lynqv1.DeleteReasonManual
	}
	vars, verr := r.buildTemplateVariablesFromAnnotations(node)
	if verr != nil {
		vars = template.Variables{"uid": node.Spec.UID}
	}
	// Delete hook Job names carry the node UID: a node recreated under the same name must not
	// find its predecessor's Jobs.
	revision := string(node.UID)

	for step := 0; step < 4; step++ {
		switch hs.Phase {
		case lynqv1.HookPhasePreDelete:
			outcome, wait, err := r.runHookStage(ctx, node, hs, lynqv1.HookStagePreDelete, hooks.PreDelete, vars, revision, reason, true)
			if outcome == stageStale {
				return false, wait, nil
			}
			if err != nil || outcome != stageDone {
				return false, wait, r.joinErr(err, r.persistHookStatus(ctx, node, hs))
			}
			hs.Phase = lynqv1.HookPhaseCleanup
			hs.Current = nil
			hs.Message = ""
		case lynqv1.HookPhaseCleanup:
			if err := cleanup(ctx); err != nil {
				return false, 0, r.joinErr(err, r.persistHookStatus(ctx, node, hs))
			}
			hs.Phase = lynqv1.HookPhasePostDelete
			hs.Current = nil
		case lynqv1.HookPhasePostDelete:
			outcome, wait, err := r.runHookStage(ctx, node, hs, lynqv1.HookStagePostDelete, hooks.PostDelete, vars, revision, reason, true)
			if outcome == stageStale {
				return false, wait, nil
			}
			if err != nil || outcome != stageDone {
				return false, wait, r.joinErr(err, r.persistHookStatus(ctx, node, hs))
			}
			return true, 0, nil
		}
	}
	return false, hookPollInterval, r.persistHookStatus(ctx, node, hs)
}

// skipDeleteHooks records that a node's delete hooks do not run.
func (r *LynqNodeReconciler) skipDeleteHooks(node *lynqv1.LynqNode, hs *lynqv1.HookStatus, reason string) {
	for _, stage := range []lynqv1.HookStage{lynqv1.HookStagePreDelete, lynqv1.HookStagePostDelete} {
		if len(node.Spec.Hooks.ForStage(stage)) == 0 {
			continue
		}
		if stage == lynqv1.HookStagePreDelete && hs.Phase != "" &&
			hs.Phase != lynqv1.HookPhasePreDelete && !isApplyPhase(hs.Phase) {
			continue // already past it
		}
		metrics.HookSkippedTotal.WithLabelValues(node.Namespace, strings.ToLower(string(stage)), reason).Inc()
		r.Recorder.Eventf(node, corev1.EventTypeWarning, "HookSkipped",
			"%s hooks skipped: %s", stage, reason)
	}
}

func isApplyPhase(phase lynqv1.HookPhase) bool {
	switch phase {
	case lynqv1.HookPhasePreApply, lynqv1.HookPhaseApplying, lynqv1.HookPhasePostApply, lynqv1.HookPhaseSynced, lynqv1.HookPhaseFailed:
		return true
	}
	return false
}

func (r *LynqNodeReconciler) joinErr(err, perr error) error {
	if err != nil {
		return err
	}
	return perr
}

// recordedHookJobs is the set of hook Jobs whose outcome (event, run counter, duration) was
// recorded, keyed by Job UID. A Job's outcome is recorded when a reconcile first sees it finished;
// the status write that follows moves hs.Current past it, but a reconcile that reads the node from
// a cache the write has not reached yet sees the finished Job again. Kept in memory like
// readinessTracker: after a restart the cache starts from the API server, so the race needs a
// write this process made. Entries expire after recordedHookJobsTTL.
type recordedHookJobs struct {
	mu   sync.Mutex
	seen map[string]time.Time
}

const recordedHookJobsTTL = time.Hour

// first reports whether job's outcome is seen for the first time, and remembers it. The key is
// the Job's UID, or its namespace and name when it has none (a fake client): a name is unique per
// node, stage, hook, revision and attempt.
func (s *recordedHookJobs) first(job *batchv1.Job) bool {
	key := string(job.UID)
	if key == "" {
		key = job.Namespace + "/" + job.Name
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	if s.seen == nil {
		s.seen = map[string]time.Time{}
	}
	for k, at := range s.seen {
		if now.Sub(at) > recordedHookJobsTTL {
			delete(s.seen, k)
		}
	}
	if _, ok := s.seen[key]; ok {
		return false
	}
	s.seen[key] = now
	return true
}
