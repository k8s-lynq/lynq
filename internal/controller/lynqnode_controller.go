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

import (
	"context"
	"encoding/json"
	errorsStd "errors"
	"fmt"
	"maps"
	"reflect"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/go-logr/logr"
	"k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/builder"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/controller"
	"sigs.k8s.io/controller-runtime/pkg/controller/controllerutil"
	"sigs.k8s.io/controller-runtime/pkg/event"
	"sigs.k8s.io/controller-runtime/pkg/handler"
	"sigs.k8s.io/controller-runtime/pkg/log"
	"sigs.k8s.io/controller-runtime/pkg/predicate"

	appsv1 "k8s.io/api/apps/v1"
	autoscalingv2 "k8s.io/api/autoscaling/v2"
	batchv1 "k8s.io/api/batch/v1"
	corev1 "k8s.io/api/core/v1"
	networkingv1 "k8s.io/api/networking/v1"
	policyv1 "k8s.io/api/policy/v1"
	"k8s.io/client-go/tools/record"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/apply"
	"github.com/k8s-lynq/lynq/internal/graph"
	"github.com/k8s-lynq/lynq/internal/metrics"
	"github.com/k8s-lynq/lynq/internal/readiness"
	"github.com/k8s-lynq/lynq/internal/render"
	"github.com/k8s-lynq/lynq/internal/status"
	"github.com/k8s-lynq/lynq/internal/template"
)

// LynqNodeReconciler reconciles a LynqNode object
type LynqNodeReconciler struct {
	client.Client
	apiReader        client.Reader
	Scheme           *runtime.Scheme
	Recorder         record.EventRecorder
	StatusManager    *status.Manager
	TemplateEngine   *template.Engine
	Applier          *apply.Applier
	ReadinessChecker *readiness.Checker
	renderCache      sync.Map // client.ObjectKey to map[string]*renderCacheEntry
	// readyTracker separates "never became Ready after apply" (times out) from "was Ready,
	// then regressed" (does not). See readinessTracker.
	readyTracker readinessTracker
	// hookOutcomes remembers the hook Jobs whose outcome was recorded. See recordedHookJobs.
	hookOutcomes recordedHookJobs
}

// renderCacheEntry holds a cached rendered resource to skip expensive re-rendering
// when inputs (node spec + template variables) haven't changed.
type renderCacheEntry struct {
	inputKey string                     // cache key incorporating all render inputs
	rendered *unstructured.Unstructured // the fully rendered resource
}

// computeRenderCacheKey builds a cache key from all inputs that affect renderResource output.
// This includes node UID (changes on delete/recreate), generation, template variable annotations,
// and resource ID. The UID ensures cache invalidation when a LynqNode is deleted and recreated
// with the same name but different content.
func computeRenderCacheKey(node *lynqv1.LynqNode, resourceID string) string {
	return fmt.Sprintf("%s/%s/%s/%d/%s/%s/%s/%s/%s/%s",
		node.Name,
		node.Namespace,
		string(node.UID),
		node.Generation,
		node.Annotations["lynq.sh/hostOrUrl"],
		node.Annotations["lynq.sh/activate"],
		node.Annotations["lynq.sh/extra"],
		node.Annotations["lynq.sh/hubId"],
		node.Annotations["lynq.sh/template-generation"],
		resourceID,
	)
}

// Getters with nil-safe fallback (for tests that don't set these fields)
func (r *LynqNodeReconciler) getTemplateEngine() *template.Engine {
	if r.TemplateEngine != nil {
		return r.TemplateEngine
	}
	return template.SharedEngine()
}

func (r *LynqNodeReconciler) getApplier() *apply.Applier {
	if r.Applier != nil {
		return r.Applier
	}
	return apply.NewApplier(r.Client, r.Scheme)
}

func (r *LynqNodeReconciler) getReadinessChecker() *readiness.Checker {
	if r.ReadinessChecker != nil {
		return r.ReadinessChecker
	}
	return readiness.NewChecker()
}

const (
	// Annotation key for tracking Once creation policy
	AnnotationCreatedOnce = "lynq.sh/created-once"
	// Annotation value for created resources
	AnnotationValueTrue = "true"

	// Finalizer for node cleanup
	LynqNodeFinalizer = "lynqnode.operator.lynq.sh/finalizer"

	// Condition types
	ConditionTypeReady       = "Ready"
	ConditionTypeProgressing = "Progressing"
	ConditionTypeConflicted  = "Conflicted"
	ConditionTypeDegraded    = "Degraded"

	// Ready reasons
	ReasonResourcesFailedAndConflicted = "ResourcesFailedAndConflicted"
	ReasonResourcesConflicted          = "ResourcesConflicted"
	ReasonResourcesFailed              = "ResourcesFailed"
	ReasonNotAllResourcesReady         = "NotAllResourcesReady"
	// ReasonHookRunning: a lifecycle hook of the current revision is running or has yet to run.
	ReasonHookRunning = "HookRunning"
	// ReasonHookFailed: a lifecycle hook failed (also a Degraded reason).
	ReasonHookFailed = "HookFailed"

	// Resource kinds used in template rendering and readiness checks
	resourceKindConfigMap  = "ConfigMap"
	resourceKindSecret     = "Secret"
	resourceKindDeployment = "Deployment"

	// Degraded reasons
	ReasonResourceFailuresAndConflicts = "ResourceFailuresAndConflicts"
	ReasonResourceFailures             = "ResourceFailures"
	ReasonResourceConflicts            = "ResourceConflicts"
	// ReasonResourcesNotReady is no longer emitted: not-ready alone does not degrade a node.
	// Kept so the degraded-status metric series it labeled in earlier versions is still reset.
	ReasonResourcesNotReady = "ResourcesNotReady"

	// Reconcile results
	ResultSuccess        = "success"
	ResultPartialFailure = "partial_failure"

	// ForceReapplyInterval is the cadence of the periodic drift-correction
	// resync: every reconcile after this duration since the last full reapply
	// bypasses the apply-skip check and re-applies every child resource. This
	// is Lynq's external-drift correction mechanism — external edits that
	// preserve the lynq.sh/applied-hash annotation on a child resource will be
	// corrected on the next force-reapply cycle, not within seconds of the
	// edit. The 10-minute default matches Crossplane's periodic resync model.
	ForceReapplyInterval = 10 * time.Minute
)

// ReconcileType defines the type of reconciliation to perform
type ReconcileType int

const (
	ReconcileTypeUnknown ReconcileType = iota
	ReconcileTypeInit                  // Finalizer needs to be added
	ReconcileTypeCleanup               // Handle deletion
	ReconcileTypeSpec                  // Spec changed (full reconcile with apply)

)

// +kubebuilder:rbac:groups=operator.lynq.sh,resources=lynqnodes,verbs=get;list;watch;create;update;patch;delete
// +kubebuilder:rbac:groups=operator.lynq.sh,resources=lynqnodes/status,verbs=get;update;patch
// +kubebuilder:rbac:groups=operator.lynq.sh,resources=lynqnodes/finalizers,verbs=update
// +kubebuilder:rbac:groups=operator.lynq.sh,resources=lynqforms,verbs=get;list;watch
// +kubebuilder:rbac:groups=operator.lynq.sh,resources=lynqhubs,verbs=get;list;watch
// +kubebuilder:rbac:groups="",resources=namespaces,verbs=get;list;watch;create;update;patch;delete
// +kubebuilder:rbac:groups="",resources=serviceaccounts;services;configmaps;secrets;persistentvolumeclaims,verbs=get;list;watch;create;update;patch;delete
// +kubebuilder:rbac:groups=apps,resources=deployments;statefulsets;daemonsets,verbs=get;list;watch;create;update;patch;delete
// +kubebuilder:rbac:groups=batch,resources=jobs;cronjobs,verbs=get;list;watch;create;update;patch;delete
// +kubebuilder:rbac:groups=networking.k8s.io,resources=ingresses;networkpolicies,verbs=get;list;watch;create;update;patch;delete
// +kubebuilder:rbac:groups=policy,resources=poddisruptionbudgets,verbs=get;list;watch;create;update;patch;delete
// +kubebuilder:rbac:groups=autoscaling,resources=horizontalpodautoscalers,verbs=get;list;watch;create;update;patch;delete
// +kubebuilder:rbac:groups="",resources=events,verbs=create;patch
// NOTE: Cross-namespace resource support requires cluster-wide permissions for resource types
// The above RBAC rules allow the operator to create resources in any namespace when targetNamespace is specified

// Reconcile applies all resources for a node
func (r *LynqNodeReconciler) Reconcile(ctx context.Context, req ctrl.Request) (ctrl.Result, error) {
	logger := log.FromContext(ctx)
	startTime := time.Now()

	// Fetch LynqNode
	node := &lynqv1.LynqNode{}
	if err := r.Get(ctx, req.NamespacedName, node); err != nil {
		if errors.IsNotFound(err) {
			r.readyTracker.forgetByName(req.NamespacedName)
			r.forgetNode(req.NamespacedName)
			return ctrl.Result{}, nil
		}
		logger.Error(err, "Failed to get LynqNode")
		metrics.LynqNodeReconcileDuration.WithLabelValues("error").Observe(time.Since(startTime).Seconds())
		return ctrl.Result{}, err
	}

	// Determine reconcile type and use appropriate reconciliation path
	reconcileType := r.determineReconcileType(node)

	switch reconcileType {
	case ReconcileTypeCleanup:
		// LynqNode being deleted - handle cleanup
		return r.reconcileCleanup(ctx, node, startTime)

	case ReconcileTypeInit:
		// First time setup - add finalizer
		return r.reconcileInit(ctx, node)

	case ReconcileTypeSpec:
		// Spec changed or template updated - full reconcile with apply
		logger.V(1).Info("Using full reconcile path", "node", node.Name, "generation", node.Generation, "observedGeneration", node.Status.ObservedGeneration)
		return r.reconcileSpec(ctx, node, startTime)

	default:
		logger.Error(nil, "Unknown reconcile type", "type", reconcileType)
		metrics.LynqNodeReconcileDuration.WithLabelValues("error").Observe(time.Since(startTime).Seconds())
		return ctrl.Result{}, fmt.Errorf("unknown reconcile type: %v", reconcileType)
	}
}

// applyResources applies all resources and returns counts for ready, failed, changed, conflicted, and skipped resources
// skippedIds contains the IDs of resources that were skipped due to dependency failures
//
// forceReapply: when true, every ApplyResource call bypasses the annotation-based
// skip check and re-applies unconditionally. This is the periodic drift-correction
// resync gated by LynqNode.Status.LastFullReconcileAt (see ForceReapplyInterval).
func (r *LynqNodeReconciler) applyResources(ctx context.Context, node *lynqv1.LynqNode, sortedNodes []*graph.Node, vars template.Variables, forceReapply bool) (readyCount, failedCount, changedCount, conflictedCount, skippedCount int32, skippedIds []string) {
	logger := log.FromContext(ctx)
	applier := r.getApplier()
	checker := r.getReadinessChecker()
	templateEngine := r.getTemplateEngine()

	// Record when this reconcile cycle started applying resources.
	// Timeout for each resource is measured from this point, not from the resource's
	// creationTimestamp. A pre-existing resource being updated should not be immediately
	// timed out just because it was created long before this reconcile cycle started.
	applyStartTime := time.Now()

	progressingSet := false
	templateAppliedEventEmitted := false

	// Rate-limits the mid-loop "is this LynqNode being deleted?" probe. See isDeleting.
	deletionGate := &nodeDeletionGate{}

	nodeKey := client.ObjectKeyFromObject(node)
	r.retainResourceCaches(node, nodeKey, sortedNodes)

	// Track failed resource IDs to skip dependent resources (actual failures)
	failedResourceIds := make(map[string]bool)
	// Track not-ready resource IDs to block dependent resources (still progressing, not failed)
	notReadyResourceIds := make(map[string]bool)

	// A resource held back by a not-ready dependency is not applied, so not retried, this pass.
	// A conflict its last apply hit still stands if its spec has not changed since (same LynqNode
	// generation): dropping it would publish the node healthy until the dependency settles. Any
	// other recorded error, or one from an older spec, says nothing about it now.
	countHeldBackConflict := func(resourceID string) {
		if failure, gen := r.readyTracker.lastApplyFailure(node.UID, resourceID); failure == applyConflicted && gen == node.Generation {
			conflictedCount++
		}
	}

	countReadiness := func(id string, verdict readinessVerdict) {
		switch verdict {
		case resourceReady:
			readyCount++
		case resourceFailed:
			failedResourceIds[id] = true
			failedCount++
		case resourceNotReady:
			notReadyResourceIds[id] = true
		case resourceRegressed:
			// This rollout already satisfied dependency ordering.
		}
	}

	for _, graphNode := range sortedNodes {
		resource := graphNode.Resource

		// Check if any dependency has failed (actual failure), and whether that skips this
		// resource (render.FailedDependency, shared with the CLI and the playground).
		failedDepId, skipOnFailure := render.FailedDependency(resource, graphNode.DependsOn, failedResourceIds)

		if failedDepId != "" && skipOnFailure {
			failedResourceIds[resource.ID] = true
			skippedCount++
			skippedIds = append(skippedIds, resource.ID)

			logger.Info("Skipping resource due to failed dependency", "id", resource.ID, "failedDependency", failedDepId)
			r.Recorder.Eventf(node, corev1.EventTypeWarning, "DependencySkipped",
				"Resource '%s' skipped because dependency '%s' failed. Set skipOnDependencyFailure=false to create anyway.",
				resource.ID, failedDepId)
			continue
		}

		for _, depId := range graphNode.DependsOn {
			if notReadyResourceIds[depId] {
				notReadyResourceIds[resource.ID] = true
				logger.V(1).Info("Blocking resource until dependency is ready",
					"id", resource.ID, "notReadyDependency", depId)
				countHeldBackConflict(resource.ID)
				break
			}
		}
		if notReadyResourceIds[resource.ID] {
			continue
		}

		if failedDepId != "" {
			logger.Info("Creating resource despite failed dependency (skipOnDependencyFailure=false)",
				"id", resource.ID, "failedDependency", failedDepId)
			r.Recorder.Eventf(node, corev1.EventTypeWarning, "DependencyFailedButProceeding",
				"Dependency '%s' failed, but creating resource '%s' anyway (skipOnDependencyFailure=false)",
				failedDepId, resource.ID)
		}

		// Check if node is being deleted before processing each resource.
		// This allows quick exit when node is deleted during reconciliation.
		//
		// Throttled: this Get is a cache read, but the cached client hands back a DeepCopy of
		// the whole LynqNode, and a LynqNode carries every resolved resource spec (~24KB in
		// production). Doing that once per resource meant re-copying the entire CR R times per
		// reconcile for a single timestamp check. The loop body is non-blocking (readiness is
		// sampled, never waited on), so re-checking on a time interval rather than on every
		// iteration detects deletion just as promptly in wall-clock terms.
		if deletionGate.isDeleting(ctx, r.Client, node, logger, readyCount+failedCount+conflictedCount) {
			return readyCount, failedCount, changedCount, conflictedCount, skippedCount, skippedIds
		}

		// Render templates (with cache: skip expensive rendering when inputs unchanged)
		obj, err := r.renderResourceCached(ctx, templateEngine, resource, vars, node)
		if err != nil {
			logger.Error(err, "Failed to render resource", "id", resource.ID)
			r.Recorder.Eventf(node, corev1.EventTypeWarning, "TemplateRenderError",
				"Failed to render resource %s: %v", resource.ID, err)
			failedResourceIds[resource.ID] = true
			failedCount++
			continue
		}

		waitForReady := resource.WaitForReady != nil && *resource.WaitForReady

		// Handle CreationPolicy.Once
		if resource.CreationPolicy == lynqv1.CreationPolicyOnce {
			// Check if resource already exists and has the "created-once" annotation
			current, hasAnnotation, err := r.checkOnceCreated(ctx, obj)
			if err != nil {
				logger.Error(err, "Failed to check Once policy", "id", resource.ID)
				failedResourceIds[resource.ID] = true
				failedCount++
				continue
			}

			if hasAnnotation {
				// Resource already created with Once policy, skip
				logger.V(1).Info("Skipping resource (CreationPolicy=Once, already created)", "id", resource.ID, "name", obj.GetName())
				// Created, and never applied again: a failure recorded by its create (e.g. a
				// timeout after the server stored it) no longer applies.
				r.readyTracker.recordApply(node.UID, nodeKey, resource.ID, applyOK, node.Generation)
				if waitForReady {
					countReadiness(resource.ID, r.assessReadiness(ctx, node, nodeKey, resource, current, checker, applyStartTime))
				} else {
					readyCount++
				}
				continue
			}

			// Add annotation to track that this was created with Once policy
			annotations := obj.GetAnnotations()
			if annotations == nil {
				annotations = make(map[string]string)
			}
			annotations[AnnotationCreatedOnce] = AnnotationValueTrue
			obj.SetAnnotations(annotations)
		}

		// Apply resource with specified patch strategy and track changes
		// Pass deletionPolicy to prevent ownerReference for Retain policy resources
		// ignoreFields are handled inside ApplyResource to avoid duplicate API calls
		deletionPolicy := resource.DeletionPolicy
		if deletionPolicy == "" {
			deletionPolicy = lynqv1.DeletionPolicyDelete // Default
		}

		// Pass ignoreFields to ApplyResource
		// Only effective for WhenNeeded policy; Once policy ignores this parameter
		ignoreFields := resource.IgnoreFields
		if resource.CreationPolicy == lynqv1.CreationPolicyOnce {
			// For Once policy, ignoreFields has no effect
			ignoreFields = nil
		}

		// A resource whose last apply failed is applied again, not skipped on a matching
		// applied-hash: a skip learns nothing, so a conflict or error seen by the periodic
		// force-reapply would otherwise be reported once and then overwritten as healthy. Retrying
		// clears a transient error on the next reconcile and keeps a standing conflict visible, as a
		// conflict on a changed spec always was.
		lastFailure, _ := r.readyTracker.lastApplyFailure(node.UID, resource.ID)
		retryFailed := lastFailure != applyOK
		applied, applyErr := applier.ApplyResource(ctx, obj, node, resource.ConflictPolicy, resource.PatchStrategy, deletionPolicy, ignoreFields, forceReapply || retryFailed)

		// Track changes and emit events on first change
		if applied.Changed {
			changedCount++

			// On first change, update Progressing condition and emit event
			if !progressingSet {
				r.StatusManager.PublishProgressingCondition(node, true, "Reconciling", "Reconciling changed resources")
				progressingSet = true

				// Emit detailed template applied event on first resource change
				if !templateAppliedEventEmitted {
					r.emitTemplateAppliedEvent(ctx, node)
					templateAppliedEventEmitted = true
				}
			}
		}

		// Record apply metrics
		kind := obj.GetKind()
		if kind == "" {
			kind = "Unknown"
		}
		applyResult := "success"
		if applyErr != nil {
			applyResult = "error"
		}
		metrics.ApplyAttemptsTotal.WithLabelValues(kind, applyResult, string(resource.ConflictPolicy)).Inc()

		if applyErr != nil {
			logger.Error(applyErr, "Failed to apply resource", "id", resource.ID)

			// Check if this is a ConflictError
			var conflictErr *apply.ConflictError
			if errorsStd.As(applyErr, &conflictErr) {
				r.readyTracker.recordApply(node.UID, nodeKey, resource.ID, applyConflicted, node.Generation)
				// Resource conflict detected
				conflictedCount++
				// Increment conflict counter metric
				metrics.LynqNodeConflictsTotal.WithLabelValues(node.Name, node.Namespace, kind, string(resource.ConflictPolicy)).Inc()
				r.Recorder.Eventf(node, corev1.EventTypeWarning, "ResourceConflict",
					"Resource conflict detected for %s/%s (Kind: %s, Policy: %s). "+
						"Another controller or user may be managing this resource. "+
						"Consider using ConflictPolicy=Force to take ownership or resolve the conflict manually. Error: %v",
					conflictErr.Namespace, conflictErr.ResourceName, conflictErr.Kind, resource.ConflictPolicy, conflictErr.Err)
			} else {
				r.readyTracker.recordApply(node.UID, nodeKey, resource.ID, applyErrored, node.Generation)
				// Other apply error
				r.Recorder.Eventf(node, corev1.EventTypeWarning, "ApplyFailed",
					"Failed to apply resource %s: %v", resource.ID, applyErr)
				failedCount++
			}

			// A conflict is counted as conflicted, not failed, so the conditions can tell the two
			// apart (ResourceConflicts vs ResourceFailures). Either way the object is not what the
			// LynqForm says, so its dependents are skipped.
			failedResourceIds[resource.ID] = true
			continue
		}

		if !applied.Skipped {
			r.readyTracker.recordApply(node.UID, nodeKey, resource.ID, applyOK, node.Generation)
		}

		// Check readiness immediately after apply.
		if waitForReady {
			countReadiness(resource.ID, r.checkAppliedReadiness(ctx, node, nodeKey, resource, applied, checker, applyStartTime))
		} else {
			// No readiness check required, count as ready
			readyCount++
		}
	}

	return readyCount, failedCount, changedCount, conflictedCount, skippedCount, skippedIds
}

// checkAppliedReadiness samples the readiness of a waitForReady resource right after it was
// applied or skipped.
func (r *LynqNodeReconciler) checkAppliedReadiness(
	ctx context.Context,
	node *lynqv1.LynqNode,
	nodeKey client.ObjectKey,
	resource lynqv1.TResource,
	applied apply.ApplyResult,
	checker *readiness.Checker,
	applyStartTime time.Time,
) readinessVerdict {
	if applied.StartedRollout {
		// This apply changed the spec the workload controller acts on — a new resource, a
		// changed template, or a force-reapply that reverted external drift — or moved the
		// generation by more than one write can, which means the pre-apply read was a stale
		// cache that may have hidden such a change. That is (assumed to be) a rollout
		// Lynq started, so earlier Ready history must not shield it from timeoutSeconds. A
		// no-op or metadata-only apply leaves the history alone, even when it moved a
		// Deployment's generation.
		r.readyTracker.startRollout(node.UID, nodeKey, resource.ID, time.Now(), applied.Generation)
	}

	return r.assessReadiness(ctx, node, nodeKey, resource, applied.LiveObject, checker, applyStartTime)
}

// readinessVerdict is how applyResources treats a waitForReady resource this reconcile.
type readinessVerdict int

const (
	resourceReady     readinessVerdict = iota
	resourceNotReady                   // never Ready since Lynq changed it; blocks dependents silently
	resourceRegressed                  // was Ready under the current apply; not ready, does not block dependents
	resourceFailed                     // triggers skipOnDependencyFailure for dependents
)

// assessReadiness samples current (never waits) and decides whether a not-ready resource is
// still converging or has failed. It records the observation in readyTracker and emits the
// failure event; it never writes to the resource or the LynqNode.
func (r *LynqNodeReconciler) assessReadiness(
	ctx context.Context,
	node *lynqv1.LynqNode,
	nodeKey client.ObjectKey,
	resource lynqv1.TResource,
	current *unstructured.Unstructured,
	checker *readiness.Checker,
	applyStartTime time.Time,
) readinessVerdict {
	logger := log.FromContext(ctx)
	applyStamp := current.GetAnnotations()[apply.AnnotationApplyStartTime]

	if checker.IsReady(current) {
		if r.readyTracker.observeReady(node.UID, nodeKey, resource.ID, applyStamp, current.GetGeneration()) {
			logger.V(1).Info("Resource is ready", "id", resource.ID, "name", current.GetName())
			return resourceReady
		}
		// The read predates the rollout this reconcile just started (the cache has not caught
		// up with our write), so its Ready says nothing about the new spec.
		logger.V(1).Info("Resource read is older than the rollout just applied, treating as not ready",
			"id", resource.ID, "name", current.GetName(), "generation", current.GetGeneration())
	}

	regressed, notReadySince := r.readyTracker.observeNotReady(node.UID, nodeKey, resource.ID, applyStamp, apply.TracksRollouts(current), time.Now())
	if regressed {
		// The resource reached Ready since Lynq last started a rollout of it and has since
		// dropped out of it: a drained node, an evicted pod, an external `kubectl rollout
		// restart`. Lynq did not cause this and the workload controller is already recovering
		// it, so timeoutSeconds does not apply — it measures whether Lynq's own change became
		// Ready. Only the workload controller's own failure verdict counts.
		if checker.HasRolloutFailed(current) {
			logger.Info("Resource rollout failed after it had been ready, marking as failed",
				"id", resource.ID, "name", current.GetName())
			r.Recorder.Eventf(node, corev1.EventTypeWarning, "ProgressDeadlineExceeded",
				"Resource '%s' stopped making rollout progress (Progressing=False, reason ProgressDeadlineExceeded)", resource.ID)
			return resourceFailed
		}
		logger.V(1).Info("Previously ready resource is not ready, waiting for it to recover",
			"id", resource.ID, "name", current.GetName(), "notReadyFor", time.Since(notReadySince).String())
		return resourceRegressed
	}

	// Not ready yet - check if timeout has expired
	timeoutSeconds := resource.TimeoutSeconds
	if timeoutSeconds <= 0 {
		timeoutSeconds = 300 // Default 5 minutes
	}

	// The timeout clock starts at the later of two instants:
	//   - lynq.sh/apply-start-time, stamped on the resource when Lynq applied a changed spec
	//     and persisted across reconciles, so the clock accumulates instead of resetting every
	//     30 seconds. applyStartTime is the fallback for the very first reconcile, before the
	//     annotation exists.
	//   - notReadySince, when this process first saw the resource not ready. Without Ready
	//     history (a controller restart), an old apply-start-time would otherwise time out a
	//     long-running resource the moment it blips.
	elapsed := min(elapsedSinceApply(current, applyStartTime), time.Since(notReadySince))
	timeoutDuration := time.Duration(timeoutSeconds) * time.Second

	if elapsed >= timeoutDuration {
		logger.Info("Resource not ready after timeout, marking as failed",
			"id", resource.ID, "name", current.GetName(),
			"elapsed", elapsed.String(), "timeout", timeoutDuration.String())
		r.Recorder.Eventf(node, corev1.EventTypeWarning, "ReadinessTimeout",
			"Resource '%s' not ready after %s (timeout: %s)", resource.ID, elapsed.Round(time.Second), timeoutDuration)
		return resourceFailed
	}

	logger.V(1).Info("Resource not ready yet, will check again in next reconcile",
		"id", resource.ID, "name", current.GetName(),
		"elapsed", elapsed.String(), "timeout", timeoutDuration.String())
	return resourceNotReady
}

// nodeDeletionCheckInterval bounds how often applyResources re-reads the LynqNode to notice
// that it has been deleted mid-loop. The loop body never blocks, so a resource-count-driven
// check and a time-driven check are equivalent in wall-clock terms; the time-driven one just
// does not scale its cost with the number of resources in the template.
const nodeDeletionCheckInterval = 250 * time.Millisecond

// nodeDeletionGate throttles the mid-loop LynqNode deletion probe in applyResources.
//
// The probe is a cached read, but the cached client returns a DeepCopy, and a LynqNode embeds
// every resolved resource spec (~24KB in production). Probing per resource re-copied the whole
// CR R times per reconcile to read one timestamp. The zero value is ready to use and probes on
// first call.
type nodeDeletionGate struct {
	lastCheck time.Time
	deleting  bool
}

// isDeleting reports whether the LynqNode has been deleted or has a DeletionTimestamp, so the
// caller should stop applying resources. Results are reused for nodeDeletionCheckInterval.
//
// Transient read errors other than NotFound are treated as "not deleting" and are not cached,
// matching the previous behavior of falling through to continue processing.
func (g *nodeDeletionGate) isDeleting(
	ctx context.Context,
	c client.Client,
	node *lynqv1.LynqNode,
	logger logr.Logger,
	processedResources int32,
) bool {
	if g.deleting {
		return true
	}
	if !g.lastCheck.IsZero() && time.Since(g.lastCheck) < nodeDeletionCheckInterval {
		return false
	}
	g.lastCheck = time.Now()

	current := &lynqv1.LynqNode{}
	if err := c.Get(ctx, client.ObjectKeyFromObject(node), current); err != nil {
		if errors.IsNotFound(err) {
			logger.Info("LynqNode deleted during reconciliation, stopping resource application")
			g.deleting = true
			return true
		}
		// Continue on other errors
		return false
	}

	if !current.DeletionTimestamp.IsZero() {
		logger.Info("LynqNode deletion in progress, stopping resource application",
			"node", node.Name,
			"processedResources", processedResources)
		g.deleting = true
		return true
	}

	return false
}

// emitTemplateAppliedEvent emits a detailed event when template changes are being applied
func (r *LynqNodeReconciler) emitTemplateAppliedEvent(ctx context.Context, node *lynqv1.LynqNode) {
	logger := log.FromContext(ctx)

	// Get template information from node
	templateName := node.Spec.TemplateRef
	templateGeneration := node.Annotations["lynq.sh/template-generation"]

	totalResources, details := resourceEventSummary(&node.Spec)
	resourceDetails := strings.Join(details, ", ")

	// Get registry name from labels
	registryName := node.Labels["lynq.sh/hub"]
	if registryName == "" {
		registryName = "unknown"
	}

	// Emit detailed event
	r.Recorder.Eventf(node, corev1.EventTypeNormal, "TemplateResourcesApplying",
		"Applying resources from LynqForm '%s' (generation: %s). "+
			"Reconciling %d total resources: %s. "+
			"Hub: %s, LynqNode UID: %s, Namespace: %s. "+
			"Resources will be applied in dependency order with readiness checks.",
		templateName, templateGeneration,
		totalResources, resourceDetails,
		registryName, node.Spec.UID, node.Namespace)

	logger.V(1).Info("Applying template resources to cluster",
		"node", node.Name,
		"template", templateName,
		"generation", templateGeneration,
		"totalResources", totalResources,
		"hub", registryName)
}

func resourceEventSummary(spec *lynqv1.LynqNodeSpec) (int, []string) {
	var total int
	lists := render.ResourceLists(spec)
	details := make([]string, 0, len(lists))
	for _, list := range lists {
		count := len(list.Resources)
		if count == 0 {
			continue
		}
		total += count
		label := list.Kind + "(s)"
		switch list.Kind {
		case "Ingress":
			label = "Ingress(es)"
		case "NetworkPolicy":
			label = "NetworkPolicy(ies)"
		case "PersistentVolumeClaim":
			label = "PVC(s)"
		}
		details = append(details, fmt.Sprintf("%d %s", count, label))
	}
	if total == 0 {
		return 0, []string{"no resources"}
	}
	return total, details
}

// emitTemplateAppliedCompleteEvent emits a detailed completion event after template resources are applied
func (r *LynqNodeReconciler) emitTemplateAppliedCompleteEvent(ctx context.Context, node *lynqv1.LynqNode, totalResources, readyCount, failedCount, conflictedCount, changedCount int32) {
	logger := log.FromContext(ctx)

	// Get template information
	templateName := node.Spec.TemplateRef
	templateGeneration := node.Annotations["lynq.sh/template-generation"]

	// Get registry name from labels
	registryName := node.Labels["lynq.sh/hub"]
	if registryName == "" {
		registryName = "unknown"
	}

	// Determine event type and message based on results. A conflict is not a failed resource
	// (it is counted apart), but the node is not in the desired state either.
	if failedCount > 0 || conflictedCount > 0 {
		// Partial failure
		r.Recorder.Eventf(node, corev1.EventTypeWarning, "TemplateAppliedPartial",
			"Applied LynqForm '%s' (generation: %s) with partial success. "+
				"Changed: %d, Ready: %d, Failed: %d, Conflicted: %d out of %d total resources. "+
				"Hub: %s, LynqNode UID: %s. "+
				"Failed or conflicted resources require attention.",
			templateName, templateGeneration,
			changedCount, readyCount, failedCount, conflictedCount, totalResources,
			registryName, node.Spec.UID)

		logger.Error(nil, "Template application completed with failures or conflicts",
			"node", node.Name,
			"template", templateName,
			"generation", templateGeneration,
			"changed", changedCount,
			"ready", readyCount,
			"failed", failedCount,
			"conflicted", conflictedCount,
			"total", totalResources)
	} else {
		// Success
		r.Recorder.Eventf(node, corev1.EventTypeNormal, "TemplateAppliedSuccess",
			"Successfully applied LynqForm '%s' (generation: %s). "+
				"All %d resources reconciled successfully (%d changed, %d ready). "+
				"Hub: %s, LynqNode UID: %s, Namespace: %s. "+
				"All resources are now in desired state.",
			templateName, templateGeneration,
			totalResources, changedCount, readyCount,
			registryName, node.Spec.UID, node.Namespace)

		logger.V(1).Info("Template application completed successfully",
			"node", node.Name,
			"template", templateName,
			"generation", templateGeneration,
			"changed", changedCount,
			"ready", readyCount,
			"total", totalResources)
	}
}

// checkOnceCreated reads the live resource and reports whether it bears the Once annotation.
func (r *LynqNodeReconciler) checkOnceCreated(ctx context.Context, obj *unstructured.Unstructured) (*unstructured.Unstructured, bool, error) {
	current := &unstructured.Unstructured{}
	current.SetGroupVersionKind(obj.GroupVersionKind())
	if err := r.Get(ctx, client.ObjectKeyFromObject(obj), current); err != nil {
		return nil, false, client.IgnoreNotFound(err)
	}
	return current, current.GetAnnotations()[AnnotationCreatedOnce] == AnnotationValueTrue, nil
}

// buildTemplateVariablesFromAnnotations builds template variables from LynqNode annotations
func (r *LynqNodeReconciler) buildTemplateVariablesFromAnnotations(node *lynqv1.LynqNode) (template.Variables, error) {
	return nodeTemplateVariables(node)
}

// nodeTemplateVariables builds a LynqNode's template variables from what the hub stored on it: the
// variables the LynqNode controller renders its specs with.
func nodeTemplateVariables(node *lynqv1.LynqNode) (template.Variables, error) {
	// Get required values from annotations
	hostOrURL := node.Annotations["lynq.sh/hostOrUrl"]
	if hostOrURL == "" {
		hostOrURL = node.Spec.UID
	}

	activate := node.Annotations["lynq.sh/activate"]
	if activate == "" {
		activate = AnnotationValueTrue
	}

	// Parse extra values from JSON
	extraJSON := node.Annotations["lynq.sh/extra"]
	extraValues := make(map[string]string)
	if extraJSON != "" {
		if err := json.Unmarshal([]byte(extraJSON), &extraValues); err != nil {
			return nil, fmt.Errorf("failed to unmarshal extra values: %w", err)
		}
	}

	// render.NodeVariables applies the same defaults (hostOrURL → uid, activate → "true") and
	// adds hubId (set by the LynqHub controller) and templateRef (from spec).
	return render.NodeVariables(node.Spec.UID, hostOrURL, activate, extraValues,
		node.Annotations["lynq.sh/hubId"], node.Spec.TemplateRef), nil
}

// collectResourcesFromLynqNode collects all resources from LynqNode.Spec, in apply-collection
// order (render.Resources).
func (r *LynqNodeReconciler) collectResourcesFromLynqNode(node *lynqv1.LynqNode) []lynqv1.TResource {
	return render.Resources(&node.Spec)
}

// retainResourceCaches drops readiness history and renders for IDs the template no longer has.
func (r *LynqNodeReconciler) retainResourceCaches(node *lynqv1.LynqNode, nodeKey client.ObjectKey, sortedNodes []*graph.Node) {
	liveIDs := make(map[string]struct{}, len(sortedNodes))
	for _, graphNode := range sortedNodes {
		liveIDs[graphNode.Resource.ID] = struct{}{}
	}
	r.readyTracker.retain(node.UID, liveIDs)
	if cached, ok := r.renderCache.Load(nodeKey); ok {
		maps.DeleteFunc(cached.(map[string]*renderCacheEntry), func(id string, _ *renderCacheEntry) bool {
			_, live := liveIDs[id]
			return !live
		})
	}
}

// renderResourceCached returns a rendered resource, using an in-memory cache to skip
// evaluating templates again when inputs haven't changed since last render.
// The caller MUST NOT hold onto the returned object across reconciles — ApplyResource mutates it.
func (r *LynqNodeReconciler) renderResourceCached(ctx context.Context, engine *template.Engine, resource lynqv1.TResource, vars template.Variables, node *lynqv1.LynqNode) (*unstructured.Unstructured, error) {
	cacheKey := computeRenderCacheKey(node, resource.ID)
	nodeKey := client.ObjectKeyFromObject(node)
	var entries map[string]*renderCacheEntry
	if cached, ok := r.renderCache.Load(nodeKey); ok {
		entries = cached.(map[string]*renderCacheEntry)
	}
	if entry := entries[resource.ID]; entry != nil && entry.inputKey == cacheKey {
		return entry.rendered.DeepCopy(), nil
	}

	// Cache miss: render from scratch
	rendered, err := r.renderResource(ctx, engine, resource, vars, node)
	if err != nil {
		return nil, err
	}

	// Store in cache (store the original, return a copy for apply)
	// The workqueue serializes reconciles for the same node key.
	if entries == nil {
		entries = make(map[string]*renderCacheEntry)
		r.renderCache.Store(nodeKey, entries)
	}
	entries[resource.ID] = &renderCacheEntry{inputKey: cacheKey, rendered: rendered}
	return rendered.DeepCopy(), nil
}

// renderResource renders a resource of this LynqNode into the object to apply (render.Object,
// shared with the CLI and the website playground). NameTemplate, LabelsTemplate and
// AnnotationsTemplate were already resolved by the LynqHub controller.
//
//nolint:unparam // ctx is kept for the callers and tests
func (r *LynqNodeReconciler) renderResource(_ context.Context, engine *template.Engine, resource lynqv1.TResource, vars template.Variables, node *lynqv1.LynqNode) (*unstructured.Unstructured, error) {
	return render.Object(engine, resource, vars, node.Name, node.Namespace)
}

// LynqNodeStatusUpdate contains all calculated status fields for a LynqNode
// This structure consolidates status calculation logic for better testability and maintainability
type LynqNodeStatusUpdate struct {
	// Resource counts
	DesiredResources    int32
	ReadyResources      int32
	FailedResources     int32
	ConflictedResources int32

	// Applied resource tracking
	AppliedResources []string

	// Computed conditions
	Conditions []metav1.Condition

	// Flags for internal use
	IsReady    bool
	IsDegraded bool
}

// calculateLynqNodeStatus computes all LynqNode status fields based on resource counts and applied resources.
// This centralizes all status calculation logic for better testability and maintainability.
//
// Parameters:
//   - readyCount: Number of resources that are ready
//   - failedCount: Number of resources that failed
//   - conflictedCount: Number of resources in conflict
//   - totalResources: Total number of desired resources
//   - appliedResourceKeys: Keys of successfully applied resources
//   - isProgressing: Whether reconciliation is currently in progress
//
// Returns:
//   - *LynqNodeStatusUpdate: Complete status update with all fields calculated
func (r *LynqNodeReconciler) calculateLynqNodeStatus(
	readyCount, failedCount, conflictedCount, totalResources int32,
	appliedResourceKeys []string,
	isProgressing bool,
) *LynqNodeStatusUpdate {
	// Initialize status update
	update := &LynqNodeStatusUpdate{
		DesiredResources:    totalResources,
		ReadyResources:      readyCount,
		FailedResources:     failedCount,
		ConflictedResources: conflictedCount,
		AppliedResources:    appliedResourceKeys,
		Conditions:          []metav1.Condition{},
	}

	// Calculate overall health flags
	hasConflict := conflictedCount > 0
	isFullyReady := failedCount == 0 && conflictedCount == 0 && readyCount == totalResources
	isDegraded := failedCount > 0 || hasConflict

	// Degraded means something is wrong, not merely that something is not Ready yet. A
	// resource that is still rolling out or recovering from a lost pod lowers readyCount and
	// is reported through Ready=False/NotAllResourcesReady; only failures and conflicts — which
	// need an operator to look — degrade the node.
	update.IsReady = isFullyReady
	update.IsDegraded = isDegraded

	// 1. Ready Condition
	readyCond := metav1.Condition{
		Type:               ConditionTypeReady,
		Status:             metav1.ConditionTrue,
		Reason:             "Reconciled",
		Message:            "Successfully reconciled all resources",
		LastTransitionTime: metav1.Now(),
	}
	if !isFullyReady {
		readyCond.Status = metav1.ConditionFalse
		// Prioritize conflict and failure reasons for better visibility
		if failedCount > 0 && conflictedCount > 0 {
			readyCond.Reason = ReasonResourcesFailedAndConflicted
			readyCond.Message = fmt.Sprintf("%d resources failed and %d resources in conflict", failedCount, conflictedCount)
		} else if conflictedCount > 0 {
			readyCond.Reason = ReasonResourcesConflicted
			readyCond.Message = fmt.Sprintf("%d resources in conflict", conflictedCount)
		} else if failedCount > 0 {
			readyCond.Reason = ReasonResourcesFailed
			readyCond.Message = fmt.Sprintf("%d resources failed", failedCount)
		} else if readyCount != totalResources {
			readyCond.Reason = ReasonNotAllResourcesReady
			readyCond.Message = fmt.Sprintf("Not all resources are ready: %d/%d ready", readyCount, totalResources)
		}
	}

	// 2. Progressing Condition
	progressingCond := metav1.Condition{
		Type:               ConditionTypeProgressing,
		Status:             metav1.ConditionFalse,
		Reason:             "ReconcileComplete",
		Message:            "Reconciliation completed",
		LastTransitionTime: metav1.Now(),
	}
	if isProgressing {
		progressingCond.Status = metav1.ConditionTrue
		progressingCond.Reason = "Reconciling"
		progressingCond.Message = "Reconciling changed resources"
	}

	// 3. Conflicted Condition
	conflictedCond := metav1.Condition{
		Type:               ConditionTypeConflicted,
		Status:             metav1.ConditionFalse,
		Reason:             "NoConflict",
		Message:            "No resource conflicts detected",
		LastTransitionTime: metav1.Now(),
	}
	if hasConflict {
		conflictedCond.Status = metav1.ConditionTrue
		conflictedCond.Reason = "ResourceConflict"
		conflictedCond.Message = "One or more resources are in conflict. Check events for details."
	}

	// 4. Degraded Condition
	degradedCond := metav1.Condition{
		Type:               ConditionTypeDegraded,
		Status:             metav1.ConditionFalse,
		Reason:             "Healthy",
		Message:            "All resources are healthy",
		LastTransitionTime: metav1.Now(),
	}

	if isDegraded {
		degradedCond.Status = metav1.ConditionTrue
		if failedCount > 0 && hasConflict {
			degradedCond.Reason = ReasonResourceFailuresAndConflicts
			degradedCond.Message = fmt.Sprintf("LynqNode has %d failed and %d conflicted resources", failedCount, conflictedCount)
		} else if failedCount > 0 {
			degradedCond.Reason = ReasonResourceFailures
			degradedCond.Message = fmt.Sprintf("LynqNode has %d failed resources", failedCount)
		} else {
			degradedCond.Reason = ReasonResourceConflicts
			degradedCond.Message = fmt.Sprintf("LynqNode has %d conflicted resources", conflictedCount)
		}
	} else if readyCount != totalResources {
		degradedCond.Message = "No failed or conflicted resources; waiting for resources to become ready"
	}

	// Assemble all conditions
	update.Conditions = []metav1.Condition{
		readyCond,
		progressingCond,
		conflictedCond,
		degradedCond,
	}

	return update
}

// cleanupLynqNodeResources handles resource cleanup according to DeletionPolicy
// Retry failed cleanup when Kubernetes cannot finish it through garbage collection.
func (r *LynqNodeReconciler) cleanupLynqNodeResources(ctx context.Context, node *lynqv1.LynqNode) error {
	logger := log.FromContext(ctx)
	logger.Info("Starting node resource cleanup", "node", node.Name)

	applier := r.getApplier()
	templateEngine := r.getTemplateEngine()

	// Build template variables from annotations
	vars, err := r.buildTemplateVariablesFromAnnotations(node)
	if err != nil {
		logger.Error(err, "Failed to build template variables for cleanup, using empty variables")
		// Continue with cleanup even if variables fail
		vars = template.Variables{}
	}

	// Collect all resources
	allResources := r.collectResourcesFromLynqNode(node)
	logger.V(1).Info("Collected resources for cleanup", "count", len(allResources))
	currentKeys := make(map[string]bool, len(allResources))

	// Track cleanup statistics
	var cleanupErrors []string
	successCount := 0
	failedCount := 0
	retainedCount := 0

	// Process each resource according to its DeletionPolicy
	for i, res := range allResources {
		// Check context cancellation (timeout) before processing each resource
		if err := ctx.Err(); err != nil {
			logger.Info("Cleanup context cancelled, stopping cleanup",
				"processed", i,
				"total", len(allResources),
				"reason", ctx.Err())
			return err
		}

		// Render resource to get actual name/namespace
		rendered, err := r.renderResource(ctx, templateEngine, res, vars, node)
		if err != nil {
			logger.Error(err, "Failed to render resource for cleanup, skipping",
				"resource", res.ID,
				"kind", res.Spec.GetKind())
			failedCount++
			r.Recorder.Eventf(node, corev1.EventTypeWarning, "CleanupPartialFailure",
				"Resource %s could not be rendered for cleanup: %v", res.ID, err)
			continue
		}

		key := appliedResourceKey{
			apiVersion: rendered.GetAPIVersion(), kind: rendered.GetKind(),
			namespace: rendered.GetNamespace(), name: rendered.GetName(), id: res.ID,
		}
		currentKeys[key.String()] = true
		policy := res.DeletionPolicy
		if policy == "" {
			policy = lynqv1.DeletionPolicyDelete
		}
		result, err := applier.DeleteResource(ctx, rendered, node, policy, "LynqNodeDeleted")
		if err != nil {
			failedCount++
			cleanupErrors = append(cleanupErrors, fmt.Sprintf("cleanup failed for %s/%s: %v", rendered.GetKind(), rendered.GetName(), err))
			continue
		}
		switch result {
		case lynqv1.DeletionPolicyRetain:
			retainedCount++
			r.Recorder.Eventf(node, corev1.EventTypeNormal, "ResourceRetained",
				"Resource %s/%s retained with orphan labels (ownerReferences removed)", rendered.GetKind(), rendered.GetName())
		case lynqv1.DeletionPolicyDelete:
			successCount++
		}
	}

	previousKeys := renderTemplateKeys(node, r.readyTracker.withAppliedKeys(node.UID, node.Status.AppliedResources))
	for _, key := range r.findOrphanedResources(previousKeys, currentKeys) {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := r.deleteOrphanedResource(ctx, node, key); err != nil {
			cleanupErrors = append(cleanupErrors, fmt.Sprintf("cleanup failed for %s: %v", key, err))
		}
	}

	// Log cleanup summary
	logger.Info("LynqNode resource cleanup completed",
		"node", node.Name,
		"total", len(allResources),
		"successful", successCount,
		"retained", retainedCount,
		"failed", failedCount)

	if len(cleanupErrors) > 0 {
		logger.V(1).Info("Cleanup completed with some errors", "errorCount", len(cleanupErrors))
		// Return first few errors for visibility
		maxErrors := 3
		if len(cleanupErrors) > maxErrors {
			return fmt.Errorf("cleanup had %d errors, first %d: %v", len(cleanupErrors), maxErrors, cleanupErrors[:maxErrors])
		}
		return fmt.Errorf("cleanup had errors: %v", cleanupErrors)
	}

	return nil
}

// SetupWithManager sets up the controller with the Manager.
func (r *LynqNodeReconciler) SetupWithManager(mgr ctrl.Manager, concurrency int) error {
	r.apiReader = mgr.GetAPIReader()

	// Create smart predicates that react to both spec AND status changes
	// This enables real-time status propagation from child resources
	ownedResourcePredicate := predicate.Funcs{
		UpdateFunc: func(e event.UpdateEvent) bool {
			oldObj := e.ObjectOld
			newObj := e.ObjectNew

			// Always reconcile on generation change (spec change)
			if oldObj.GetGeneration() != newObj.GetGeneration() {
				return true
			}

			// Ignore Lynq tracking annotations to avoid reconciling on our own bookkeeping.
			if hasNonLynqAnnotationChange(oldObj.GetAnnotations(), newObj.GetAnnotations()) {
				return true
			}

			// Reconcile on status change for specific resource types
			// This enables real-time status propagation
			switch obj := newObj.(type) {
			case *appsv1.Deployment:
				oldDep := e.ObjectOld.(*appsv1.Deployment)
				// Check if ready replicas or conditions changed
				if obj.Status.ReadyReplicas != oldDep.Status.ReadyReplicas ||
					obj.Status.AvailableReplicas != oldDep.Status.AvailableReplicas ||
					!reflect.DeepEqual(obj.Status.Conditions, oldDep.Status.Conditions) {
					return true
				}
			case *appsv1.StatefulSet:
				oldSts := e.ObjectOld.(*appsv1.StatefulSet)
				if obj.Status.ReadyReplicas != oldSts.Status.ReadyReplicas ||
					obj.Status.CurrentReplicas != oldSts.Status.CurrentReplicas ||
					!reflect.DeepEqual(obj.Status.Conditions, oldSts.Status.Conditions) {
					return true
				}
			case *appsv1.DaemonSet:
				oldDs := e.ObjectOld.(*appsv1.DaemonSet)
				if obj.Status.NumberReady != oldDs.Status.NumberReady ||
					obj.Status.DesiredNumberScheduled != oldDs.Status.DesiredNumberScheduled ||
					!reflect.DeepEqual(obj.Status.Conditions, oldDs.Status.Conditions) {
					return true
				}
			case *batchv1.Job:
				oldJob := e.ObjectOld.(*batchv1.Job)
				if obj.Status.Succeeded != oldJob.Status.Succeeded ||
					obj.Status.Failed != oldJob.Status.Failed ||
					!reflect.DeepEqual(obj.Status.Conditions, oldJob.Status.Conditions) {
					return true
				}
			case *networkingv1.Ingress:
				oldIng := e.ObjectOld.(*networkingv1.Ingress)
				if !reflect.DeepEqual(obj.Status.LoadBalancer, oldIng.Status.LoadBalancer) {
					return true
				}
			case *autoscalingv2.HorizontalPodAutoscaler:
				oldHPA := e.ObjectOld.(*autoscalingv2.HorizontalPodAutoscaler)
				if obj.Status.CurrentReplicas != oldHPA.Status.CurrentReplicas ||
					obj.Status.DesiredReplicas != oldHPA.Status.DesiredReplicas ||
					!reflect.DeepEqual(obj.Status.Conditions, oldHPA.Status.Conditions) {
					return true
				}
			}

			// Don't reconcile for other status-only changes
			return false
		},
		CreateFunc: func(e event.CreateEvent) bool {
			return true
		},
		DeleteFunc: func(e event.DeleteEvent) bool {
			return true
		},
	}

	return ctrl.NewControllerManagedBy(mgr).
		For(&lynqv1.LynqNode{}).
		Named("lynqnode").
		// Watch owned resources for drift detection with predicates (same-namespace with ownerReference)
		// When these resources are modified, the parent LynqNode will be reconciled
		// Predicates ensure we only react to meaningful changes (generation/annotations)
		// Read OnlyMetadata kinds through APIReader or as unstructured objects. A typed cached
		// Get or List starts a separate cluster-wide informer for the full objects.
		Owns(&corev1.ServiceAccount{}, builder.OnlyMetadata, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&corev1.Service{}, builder.OnlyMetadata, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&corev1.ConfigMap{}, builder.OnlyMetadata, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&corev1.Secret{}, builder.OnlyMetadata, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&corev1.PersistentVolumeClaim{}, builder.OnlyMetadata, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&appsv1.Deployment{}, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&appsv1.StatefulSet{}, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&appsv1.DaemonSet{}, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&batchv1.Job{}, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&batchv1.CronJob{}, builder.OnlyMetadata, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&networkingv1.Ingress{}, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&policyv1.PodDisruptionBudget{}, builder.OnlyMetadata, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&networkingv1.NetworkPolicy{}, builder.OnlyMetadata, builder.WithPredicates(ownedResourcePredicate)).
		Owns(&autoscalingv2.HorizontalPodAutoscaler{}, builder.WithPredicates(ownedResourcePredicate)).
		// Watch resources with label-based tracking (cross-namespace or resources without ownerReference support)
		// These use labels for tracking: lynq.sh/node and lynq.sh/node-namespace
		Watches(
			&corev1.Namespace{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.OnlyMetadata,
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&corev1.ServiceAccount{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.OnlyMetadata,
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&corev1.Service{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.OnlyMetadata,
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&corev1.ConfigMap{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.OnlyMetadata,
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&corev1.Secret{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.OnlyMetadata,
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&corev1.PersistentVolumeClaim{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.OnlyMetadata,
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&appsv1.Deployment{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&appsv1.StatefulSet{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&appsv1.DaemonSet{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&batchv1.Job{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&batchv1.CronJob{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.OnlyMetadata,
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&networkingv1.Ingress{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&policyv1.PodDisruptionBudget{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.OnlyMetadata,
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&networkingv1.NetworkPolicy{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.OnlyMetadata,
			builder.WithPredicates(ownedResourcePredicate),
		).
		Watches(
			&autoscalingv2.HorizontalPodAutoscaler{},
			handler.EnqueueRequestsFromMapFunc(r.findNodeForLabeledResource),
			builder.WithPredicates(ownedResourcePredicate),
		).
		WithOptions(controller.Options{
			MaxConcurrentReconciles: concurrency,
		}).
		Complete(r)
}

// findNodeForLabeledResource maps any resource to its LynqNode using tracking labels
// This supports cross-namespace resources and resources without ownerReference support (like Namespaces)
func (r *LynqNodeReconciler) findNodeForLabeledResource(ctx context.Context, obj client.Object) []ctrl.Request {
	// Check if this resource has our tracking labels
	labels := obj.GetLabels()
	if labels == nil {
		return nil
	}

	nodeName := labels["lynq.sh/node"]
	nodeNamespace := labels["lynq.sh/node-namespace"]

	if nodeName == "" || nodeNamespace == "" {
		return nil
	}

	return []ctrl.Request{
		{
			NamespacedName: client.ObjectKey{
				Name:      nodeName,
				Namespace: nodeNamespace,
			},
		},
	}
}

// An empty apiVersion is the one getAPIVersionForKind returns, or any in a key from Lynq 1.3.1 and earlier.
type appliedResourceKey struct {
	apiVersion, kind, namespace, name, id string
}

func (k appliedResourceKey) String() string {
	object := k.kind + "/" + k.namespace + "/" + k.name + "@" + k.id
	if k.apiVersion == "" {
		return object
	}
	return k.apiVersion + "|" + object
}

func (k appliedResourceKey) group() string {
	group, _, grouped := strings.Cut(k.apiVersion, "/")
	if !grouped {
		return ""
	}
	return group
}

// parseResourceKey accepts apiVersion|kind/namespace/name@id and legacy keys without the prefix.
func parseResourceKey(key string) (appliedResourceKey, error) {
	object, id, hasID := strings.Cut(key, "@")
	apiVersion, rest, versioned := strings.Cut(object, "|")
	if !versioned {
		apiVersion, rest = "", object
	}
	parts := strings.Split(rest, "/")
	if !hasID || len(parts) != 3 {
		return appliedResourceKey{}, fmt.Errorf("invalid applied resource key %q", key)
	}
	return appliedResourceKey{apiVersion: apiVersion, kind: parts[0], namespace: parts[1], name: parts[2], id: id}, nil
}

// buildAppliedResourceKeys records desired identities, including resources still waiting on dependencies.
func (r *LynqNodeReconciler) buildAppliedResourceKeys(ctx context.Context, node *lynqv1.LynqNode, vars template.Variables, previousKeys []string) map[string]bool {
	keys := make(map[string]bool)
	for _, res := range r.collectResourcesFromLynqNode(node) {
		if key := r.buildResourceKeyLightweight(ctx, res, node, vars); key != "" {
			keys[key] = true
			continue
		}
		// Keep tracking the old object when the new identity cannot be rendered.
		for _, previous := range previousKeys {
			if key, err := parseResourceKey(previous); err == nil && key.id == res.ID {
				keys[previous] = true
			}
		}
	}
	return keys
}

// buildResourceKeyLightweight uses the cached apply render when an identity field is templated.
func (r *LynqNodeReconciler) buildResourceKeyLightweight(ctx context.Context, res lynqv1.TResource, node *lynqv1.LynqNode, vars template.Variables) string {
	namespace := res.TargetNamespace
	if namespace == "" {
		namespace = node.Namespace
	}
	if strings.Contains(namespace, "{{") {
		return ""
	}

	apiVersion, kind, name := res.Spec.GetAPIVersion(), res.Spec.GetKind(), res.NameTemplate
	if name == "" {
		name = res.Spec.GetName()
	}
	if strings.Contains(apiVersion, "{{") || strings.Contains(kind, "{{") ||
		(res.NameTemplate == "" && strings.Contains(name, "{{")) {
		obj, err := r.renderResourceCached(ctx, r.getTemplateEngine(), res, vars, node)
		if err != nil {
			return ""
		}
		apiVersion, kind, name = obj.GetAPIVersion(), obj.GetKind(), obj.GetName()
	}

	if kind == "" || name == "" || apiVersion == "" {
		return ""
	}
	key := appliedResourceKey{apiVersion: apiVersion, kind: kind, namespace: namespace, name: name, id: res.ID}
	// Write the key of Lynq 1.3.1 and earlier when they would build the same one. After a rollback
	// they delete the object of any other key, unless the prefix hides its kind from them.
	if res.NameTemplate != "" && kind == res.Spec.GetKind() && apiVersion == r.getAPIVersionForKind(kind) {
		key.apiVersion = ""
	}
	return key.String()
}

// findOrphanedResources compares object identity across resource IDs and API versions.
func (r *LynqNodeReconciler) findOrphanedResources(previousKeys []string, currentKeys map[string]bool) []string {
	type objectIdentity struct{ kind, namespace, name string }
	type groupIdentity struct {
		objectIdentity
		group string
	}
	currentObjects := make(map[objectIdentity]bool, len(currentKeys))
	currentGroups := make(map[groupIdentity]bool, len(currentKeys))
	for raw, desired := range currentKeys {
		key, err := parseResourceKey(raw)
		if err != nil || !desired {
			continue
		}
		if key.apiVersion == "" {
			key.apiVersion = r.getAPIVersionForKind(key.kind)
		}
		object := objectIdentity{key.kind, key.namespace, key.name}
		currentObjects[object] = true
		currentGroups[groupIdentity{object, key.group()}] = true
	}

	orphans := make([]string, 0, len(previousKeys))
	for _, prevKey := range previousKeys {
		if strings.Contains(prevKey, "{{") {
			continue
		}
		key, err := parseResourceKey(prevKey)
		if err != nil {
			orphans = append(orphans, prevKey)
			continue
		}
		// Older status omitted metadata.name for resources without nameTemplate.
		if key.name == "" {
			continue
		}
		object := objectIdentity{key.kind, key.namespace, key.name}
		if currentGroups[groupIdentity{object, key.group()}] ||
			(key.apiVersion == "" && currentObjects[object]) {
			continue
		}
		orphans = append(orphans, prevKey)
	}
	return orphans
}

// renderTemplateKeys rewrites applied-resource keys recorded before targetNamespace was resolved
// into the spec, whose namespace is still a template, to the namespace the object was applied to:
// the template rendered with the node's variables, as Object rendered it. A resource removed from
// the LynqForm in the same update is then cleaned up in its real namespace. A key that cannot be
// parsed or rendered is left as it is (findOrphanedResources skips it).
func renderTemplateKeys(node *lynqv1.LynqNode, keys []string) []string {
	var vars template.Variables
	out := make([]string, len(keys))
	for i, key := range keys {
		out[i] = key
		if !strings.Contains(key, "{{") {
			continue
		}
		parsed, err := parseResourceKey(key)
		if err != nil {
			continue
		}
		if vars == nil {
			if vars, err = nodeTemplateVariables(node); err != nil {
				return out
			}
		}
		if ns, ok := render.TargetNamespace(template.SharedEngine(), parsed.namespace, vars); ok && !strings.Contains(ns, "{{") {
			parsed.namespace = ns
			out[i] = parsed.String()
		}
	}
	return out
}

// deleteOrphanedResource deletes a resource identified by its key
func (r *LynqNodeReconciler) deleteOrphanedResource(ctx context.Context, node *lynqv1.LynqNode, key string) error {
	logger := log.FromContext(ctx)

	// Parse the key
	parsed, err := parseResourceKey(key)
	if err != nil {
		logger.Error(err, "Failed to parse resource key", "key", key)
		if !node.DeletionTimestamp.IsZero() {
			r.Recorder.Eventf(node, corev1.EventTypeWarning, "CleanupPartialFailure",
				"Cannot identify a resource to clean up: %v", err)
			return nil
		}
		return err
	}

	obj := &unstructured.Unstructured{}
	obj.SetKind(parsed.kind)
	obj.SetNamespace(parsed.namespace)
	obj.SetName(parsed.name)
	apiVersion := parsed.apiVersion
	if apiVersion == "" {
		apiVersion = r.getAPIVersionForKind(parsed.kind)
	}
	obj.SetAPIVersion(apiVersion)

	policy, err := r.getApplier().DeleteResource(ctx, obj, node, "", "RemovedFromTemplate")
	if err != nil {
		return err
	}

	switch policy {
	case lynqv1.DeletionPolicyRetain:
		logger.Info("Retained orphaned resource with orphan labels",
			"key", key,
			"kind", parsed.kind,
			"namespace", parsed.namespace,
			"name", parsed.name,
			"resourceID", parsed.id)
		r.Recorder.Eventf(node, corev1.EventTypeNormal, "OrphanedResourceRetained",
			"Retained orphaned resource %s/%s (ID: %s) - removed from template, marked with orphan labels", parsed.kind, parsed.name, parsed.id)
	case lynqv1.DeletionPolicyDelete:
		logger.Info("Deleted orphaned resource",
			"key", key,
			"kind", parsed.kind,
			"namespace", parsed.namespace,
			"name", parsed.name,
			"resourceID", parsed.id)
		r.Recorder.Eventf(node, corev1.EventTypeNormal, "OrphanedResourceDeleted",
			"Deleted orphaned resource %s/%s (ID: %s) - removed from template", parsed.kind, parsed.name, parsed.id)
	}

	return nil
}

// getAPIVersionForKind resolves applied-resource keys without an API version.
func (r *LynqNodeReconciler) getAPIVersionForKind(kind string) string {
	switch kind {
	case "Namespace", "ServiceAccount", "Service", resourceKindConfigMap, resourceKindSecret, "PersistentVolumeClaim":
		return "v1"
	case resourceKindDeployment, "StatefulSet", "DaemonSet":
		return "apps/v1"
	case "Job", "CronJob":
		return "batch/v1"
	case "Ingress", "NetworkPolicy":
		return "networking.k8s.io/v1"
	case "HorizontalPodAutoscaler":
		return "autoscaling/v2"
	case "PodDisruptionBudget":
		return "policy/v1"
	default:
		return "v1"
	}
}

// determineReconcileType determines what type of reconciliation is needed
func (r *LynqNodeReconciler) determineReconcileType(node *lynqv1.LynqNode) ReconcileType {
	// 1. Check deletion
	if !node.DeletionTimestamp.IsZero() {
		return ReconcileTypeCleanup
	}

	// 2. Check finalizer
	if !controllerutil.ContainsFinalizer(node, LynqNodeFinalizer) {
		return ReconcileTypeInit
	}

	// Always perform a full spec reconcile to detect annotation-driven changes
	// (template variable updates) even when generation matches observedGeneration.
	// This avoids missing database-sourced updates that don't bump generation.
	return ReconcileTypeSpec
}

// reconcileCleanup handles node deletion with finalizer
func (r *LynqNodeReconciler) reconcileCleanup(ctx context.Context, node *lynqv1.LynqNode, startTime time.Time) (ctrl.Result, error) {
	logger := log.FromContext(ctx)

	if controllerutil.ContainsFinalizer(node, LynqNodeFinalizer) {
		logger.Info("LynqNode deletion requested, starting cleanup", "node", node.Name)

		// Bound each cleanup attempt to 30 seconds.
		cleanup := func(ctx context.Context) error {
			cleanupCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
			defer cancel()
			err := r.cleanupLynqNodeResources(cleanupCtx, node)
			if err != nil {
				r.Recorder.Eventf(node, corev1.EventTypeWarning, "CleanupPartialFailure",
					"Resource cleanup failed and will be retried: %v", err)
			}
			return err
		}

		if node.Spec.Hooks.HasDeleteHooks() {
			// preDelete hooks, the cleanup and postDelete hooks run over several reconciles; the
			// finalizer stays until they are done.
			done, requeue, err := r.driveDeleteHooks(ctx, node, cleanup)
			if !done {
				if requeue <= 0 {
					requeue = hookPollInterval
				}
				return ctrl.Result{RequeueAfter: requeue}, err
			}
		} else if err := cleanup(ctx); err != nil {
			return ctrl.Result{}, err
		}

		controllerutil.RemoveFinalizer(node, LynqNodeFinalizer)
		if err := r.Update(ctx, node); err != nil {
			logger.Error(err, "Failed to remove finalizer", "node", node.Name)
			return ctrl.Result{}, err
		}

		r.readyTracker.forgetNode(node.UID)
		r.forgetNode(client.ObjectKeyFromObject(node))

		logger.Info("LynqNode deletion completed, finalizer removed", "node", node.Name)
		r.Recorder.Eventf(node, corev1.EventTypeNormal, "LynqNodeDeleted",
			"LynqNode %s cleanup finished and its finalizer was removed.", node.Name)
		metrics.LynqNodeReconcileDuration.WithLabelValues("success").Observe(time.Since(startTime).Seconds())
	}
	return ctrl.Result{}, nil
}

func (r *LynqNodeReconciler) forgetNode(key client.ObjectKey) {
	r.renderCache.Delete(key)
	if r.StatusManager != nil {
		r.StatusManager.Discard(key)
	}
	metrics.ForgetNode(key.Name, key.Namespace)
}

// reconcileInit handles finalizer initialization
func (r *LynqNodeReconciler) reconcileInit(ctx context.Context, node *lynqv1.LynqNode) (ctrl.Result, error) {
	logger := log.FromContext(ctx)

	controllerutil.AddFinalizer(node, LynqNodeFinalizer)
	if err := r.Update(ctx, node); err != nil {
		logger.Error(err, "Failed to add finalizer")
		return ctrl.Result{}, err
	}
	logger.Info("Finalizer added to LynqNode", "node", node.Name)
	// Requeue to continue with reconciliation
	return ctrl.Result{Requeue: true}, nil
}

func (r *LynqNodeReconciler) reportDependencyError(node *lynqv1.LynqNode, readyReason string, err error) {
	reason := "InvalidDependencies"
	var cycle graph.CycleError
	if errorsStd.As(err, &cycle) {
		reason = "DependencyCycle"
	}
	message := err.Error()
	r.StatusManager.PublishReadyCondition(node, false, readyReason, message)
	r.StatusManager.PublishDegradedCondition(node, true, reason, message)
	r.StatusManager.PublishMetrics(node, 0, 0, 0, 0, []metav1.Condition{
		{Type: "Degraded", Status: metav1.ConditionTrue, Reason: reason},
	}, true, reason)
}

// reconcileSpec handles full reconciliation with resource application
// This is triggered when spec changes or template updates
func (r *LynqNodeReconciler) reconcileSpec(ctx context.Context, node *lynqv1.LynqNode, startTime time.Time) (ctrl.Result, error) {
	logger := log.FromContext(ctx)
	logger.V(1).Info("Running full reconcile with resource application", "node", node.Name)

	// Build template variables from annotations
	vars, err := r.buildTemplateVariablesFromAnnotations(node)
	if err != nil {
		logger.Error(err, "Failed to build template variables")
		r.StatusManager.PublishReadyCondition(node, false, "VariablesBuildError", err.Error())
		r.StatusManager.PublishDegradedCondition(node, true, "VariablesBuildError", err.Error())
		// Publish metrics to ensure degraded status is tracked
		r.StatusManager.PublishMetrics(node, 0, 0, 0, 0, []metav1.Condition{
			{Type: "Degraded", Status: metav1.ConditionTrue, Reason: "VariablesBuildError"},
		}, true, "VariablesBuildError")
		return ctrl.Result{RequeueAfter: 30 * time.Second}, nil
	}

	// Collect all resources from LynqNode.Spec
	allResources := r.collectResourcesFromLynqNode(node)

	// Build dependency graph
	depGraph, err := graph.BuildGraph(allResources)
	if err != nil {
		logger.Error(err, "Failed to build dependency graph")
		r.reportDependencyError(node, "DependencyError", err)
		return ctrl.Result{}, err
	}

	// Get sorted resources
	sortedNodes, err := depGraph.TopologicalSort()
	if err != nil {
		logger.Error(err, "Failed to sort resources")
		r.reportDependencyError(node, "SortError", err)
		return ctrl.Result{}, err
	}

	// Lifecycle hooks gate the revision: nothing is applied (orphans included) while a preApply
	// hook runs or failed, or while a superseded revision's hook finishes. A node without apply
	// hooks gets an inactive verdict and is reconciled exactly as before.
	hookVerdict, hookErr := r.driveApplyHooks(ctx, node, vars, false, false)
	if hookVerdict.stale {
		return ctrl.Result{RequeueAfter: hookVerdict.requeue}, nil
	}
	if hookErr != nil {
		logger.Error(hookErr, "Failed to advance lifecycle hooks")
	}
	if hookVerdict.active && !hookVerdict.allowApply {
		return r.publishHookHold(node, hookVerdict, startTime)
	}

	// Detect and cleanup orphaned resources
	previousKeys := renderTemplateKeys(node, r.readyTracker.withAppliedKeys(node.UID, node.Status.AppliedResources))
	currentKeys := r.buildAppliedResourceKeys(ctx, node, vars, previousKeys)
	orphanedKeys := r.findOrphanedResources(previousKeys, currentKeys)

	// An orphan whose cleanup failed stays in status.appliedResources, so the next reconcile
	// retries it. Dropping its key would leave the object in the cluster for good, with no
	// record that Lynq ever created it.
	var pendingOrphanKeys []string
	if len(orphanedKeys) > 0 {
		logger.Info("Found orphaned resources", "count", len(orphanedKeys))
		for _, orphanKey := range orphanedKeys {
			if err := r.deleteOrphanedResource(ctx, node, orphanKey); err != nil {
				logger.Error(err, "Failed to delete orphaned resource", "key", orphanKey)
				r.Recorder.Eventf(node, corev1.EventTypeWarning, "OrphanCleanupFailed",
					"Failed to clean up %s, removed from the template; retrying: %v", orphanKey, err)
				pendingOrphanKeys = append(pendingOrphanKeys, orphanKey)
			}
		}
	}

	// Decide whether this reconcile should force a full reapply (bypassing the
	// annotation-based apply-skip in shouldSkipApply). This is Lynq's drift-correction
	// mechanism: every ForceReapplyInterval (default ~10 min), we re-apply every child
	// resource unconditionally to repair any external mutation that preserved the
	// lynq.sh/applied-hash annotation and would therefore not be detected by the
	// annotation-only skip check.
	//
	// Nil LastFullReconcileAt means we've never recorded one for this node — either it
	// is brand new or the controller just restarted. Treat nil as "defer the first
	// force by one full interval": stamp `now` as the baseline, set forceReapply=false
	// for this reconcile. Without this defer, every controller restart would force-
	// reapply every LynqNode on the next tick, producing a re-apply storm that could
	// regress the post-restart Ready window guarded by Bottleneck BUG 2.
	lastFull := node.Status.LastFullReconcileAt
	forceReapply := lastFull != nil && time.Since(lastFull.Time) >= ForceReapplyInterval
	if lastFull == nil {
		now := metav1.Now()
		lastFull = &now
		r.StatusManager.PublishLastFullReconcileAt(node, now)
	}

	// Apply resources and track changes
	readyCount, failedCount, changedCount, conflictedCount, skippedCount, skippedIds := r.applyResources(ctx, node, sortedNodes, vars, forceReapply)
	totalResources := int32(len(sortedNodes))

	// If we just completed a force-reapply pass, advance the LastFullReconcileAt
	// timestamp so the next force fires one interval later. We update unconditionally
	// (regardless of failedCount) because the point of this timestamp is "we just ran
	// the full reconcile loop with skip disabled" — failure handling is orthogonal.
	if forceReapply {
		now := metav1.Now()
		lastFull = &now
		r.StatusManager.PublishLastFullReconcileAt(node, now)
	}

	// Build applied resource keys.
	//
	// MUST be sorted. currentKeys is a map, and Go randomizes map iteration order, so an
	// unsorted slice here produces a differently-ordered status.appliedResources on every
	// reconcile. The API server only elides an update when the serialized object is
	// byte-identical, so a reordered slice is a real etcd write -> resourceVersion bump ->
	// LynqNode watch event -> another reconcile -> another reordering. That closed a
	// self-sustaining full-reconcile loop that ran continuously in production (measured:
	// 200 of 360 LynqNodes written per minute on a fully-Ready, idle cluster).
	//
	// Order is not otherwise observable: appliedResources is consumed as a set by
	// findOrphanedResources and parsed per-element by parseResourceKey.
	appliedResourceKeys := make([]string, 0, len(currentKeys)+len(pendingOrphanKeys))
	for key := range currentKeys {
		appliedResourceKeys = append(appliedResourceKeys, key)
	}
	appliedResourceKeys = append(appliedResourceKeys, pendingOrphanKeys...)
	sort.Strings(appliedResourceKeys)
	r.readyTracker.recordAppliedKeys(node.UID, client.ObjectKeyFromObject(node), appliedResourceKeys)

	// Calculate complete status using centralized logic
	statusUpdate := r.calculateLynqNodeStatus(
		readyCount,
		failedCount,
		conflictedCount,
		totalResources,
		appliedResourceKeys,
		false, // not progressing after reconciliation completes
	)

	// postApply hooks run once every resource of the revision is Ready, and the node is Ready
	// only once they succeeded.
	if hookVerdict.active {
		var err error
		hookVerdict, err = r.driveApplyHooks(ctx, node, vars, true, statusUpdate.IsReady)
		if hookVerdict.stale {
			return ctrl.Result{RequeueAfter: hookVerdict.requeue}, nil
		}
		if err != nil {
			logger.Error(err, "Failed to advance lifecycle hooks")
			hookErr = err
		}
		applyHookVerdictToStatus(statusUpdate, hookVerdict)
	}

	// Publish all status fields at once through StatusManager
	r.StatusManager.PublishResourceCounts(node, statusUpdate.ReadyResources, statusUpdate.FailedResources, statusUpdate.DesiredResources, statusUpdate.ConflictedResources)
	r.StatusManager.PublishAppliedResources(node, statusUpdate.AppliedResources)

	// Publish skipped resources (due to dependency failures)
	r.StatusManager.PublishSkippedResources(node, skippedCount, skippedIds)
	for _, cond := range statusUpdate.Conditions {
		switch cond.Type {
		case ConditionTypeReady:
			r.StatusManager.PublishReadyCondition(node, statusUpdate.IsReady, cond.Reason, cond.Message)
		case ConditionTypeProgressing:
			r.StatusManager.PublishProgressingCondition(node, cond.Status == metav1.ConditionTrue, cond.Reason, cond.Message)
		case ConditionTypeConflicted:
			r.StatusManager.PublishConflictedCondition(node, cond.Status == metav1.ConditionTrue)
		case ConditionTypeDegraded:
			r.StatusManager.PublishDegradedCondition(node, statusUpdate.IsDegraded, cond.Reason, cond.Message)
		}
	}

	// After the conditions: a flush in between must not store this generation with the Ready
	// condition of the previous one, which the hub would record as a completed rollout.
	r.StatusManager.PublishObservedGeneration(node, node.Generation)

	// Find degraded reason for metrics
	var degradedReason string
	for _, cond := range statusUpdate.Conditions {
		if cond.Type == "Degraded" {
			degradedReason = cond.Reason
			break
		}
	}

	// Publish metrics
	r.StatusManager.PublishMetrics(node, readyCount, failedCount, totalResources, conflictedCount, statusUpdate.Conditions, statusUpdate.IsDegraded, degradedReason)

	// Emit completion event if resources were changed
	if changedCount > 0 {
		r.emitTemplateAppliedCompleteEvent(ctx, node, totalResources, readyCount, failedCount, conflictedCount, changedCount)
		logger.Info("Reconciliation completed with changes", "changed", changedCount, "ready", readyCount, "failed", failedCount, "conflicted", conflictedCount)
	} else {
		logger.V(1).Info("Reconciliation completed without changes", "ready", readyCount, "failed", failedCount, "conflicted", conflictedCount)
	}

	// Record metrics. A conflict leaves the node out of its desired state, as a failure does.
	result := ResultSuccess
	if failedCount > 0 || conflictedCount > 0 {
		result = ResultPartialFailure
	}
	metrics.LynqNodeReconcileDuration.WithLabelValues(result).Observe(time.Since(startTime).Seconds())

	// Wait until the drift-correction deadline once resources and hooks are healthy.
	requeue := 30 * time.Second
	if statusUpdate.IsReady && !statusUpdate.IsDegraded && hookErr == nil && len(pendingOrphanKeys) == 0 {
		requeue = max(time.Millisecond, time.Until(lastFull.Add(ForceReapplyInterval)))
	} else if hookVerdict.requeue > 0 && hookVerdict.requeue < requeue {
		requeue = hookVerdict.requeue
	}
	return ctrl.Result{RequeueAfter: requeue}, nil
}

// publishHookHold publishes the status of a reconcile that applied nothing because a lifecycle
// hook holds the revision back.
func (r *LynqNodeReconciler) publishHookHold(node *lynqv1.LynqNode, verdict applyHookVerdict, startTime time.Time) (ctrl.Result, error) {
	update := hookOnlyStatus(node, verdict)
	degradedReason := ""
	for _, cond := range update.Conditions {
		switch cond.Type {
		case ConditionTypeReady:
			r.StatusManager.PublishReadyCondition(node, false, cond.Reason, cond.Message)
		case ConditionTypeProgressing:
			r.StatusManager.PublishProgressingCondition(node, cond.Status == metav1.ConditionTrue, cond.Reason, cond.Message)
		case ConditionTypeDegraded:
			r.StatusManager.PublishDegradedCondition(node, update.IsDegraded, cond.Reason, cond.Message)
			if update.IsDegraded {
				degradedReason = cond.Reason
			}
		}
	}
	// After the conditions, as in reconcileSpec.
	r.StatusManager.PublishObservedGeneration(node, node.Generation)
	r.StatusManager.PublishMetrics(node, update.ReadyResources, update.FailedResources, update.DesiredResources, 0,
		update.Conditions, update.IsDegraded, degradedReason)

	result := ResultSuccess
	if verdict.failed {
		result = ResultPartialFailure
	}
	metrics.LynqNodeReconcileDuration.WithLabelValues(result).Observe(time.Since(startTime).Seconds())

	requeue := verdict.requeue
	if requeue <= 0 {
		requeue = 30 * time.Second
	}
	return ctrl.Result{RequeueAfter: requeue}, nil
}

// elapsedSinceApply returns how long it has been since the operator last applied obj.
// It reads lynq.sh/apply-start-time from the resource's annotations — set by the Applier
// at apply time and preserved across reconcile loops. This gives a stable reference for
// readiness-timeout calculations that would otherwise reset with applyStartTime every reconcile.
// fallback is used on the very first reconcile of a resource, before the annotation is set.
func elapsedSinceApply(obj client.Object, fallback time.Time) time.Duration {
	if annotations := obj.GetAnnotations(); annotations != nil {
		if raw := annotations[apply.AnnotationApplyStartTime]; raw != "" {
			if t, err := time.Parse(time.RFC3339Nano, raw); err == nil {
				return time.Since(t)
			}
		}
	}
	return time.Since(fallback)
}

// hasNonLynqAnnotationChange reports whether the user-visible annotations on a watched
// child resource have changed. It deliberately ignores the `lynq.sh/*` annotation
// namespace, which is reserved for keys the Applier writes (applied-hash,
// apply-start-time, deletion-policy, orphaned-*). Defense-in-depth filter: today
// applied-hash and apply-start-time are bundled into the apply call itself (no
// follow-up MergePatch), so they wouldn't trigger this watch anyway, but the
// filter keeps the contract clear that `lynq.sh/*` is an operator-owned namespace
// not part of user-visible change detection.
func hasNonLynqAnnotationChange(oldAnno, newAnno map[string]string) bool {
	return !reflect.DeepEqual(stripLynqAnnotations(oldAnno), stripLynqAnnotations(newAnno))
}

// stripLynqAnnotations returns a copy of m with all lynq.sh/* keys removed.
// Returns nil for nil input AND for results that are empty after stripping, so
// DeepEqual compares two "no user-visible annotations" cases as equal regardless
// of whether one map was nil and the other contained only lynq.sh keys.
func stripLynqAnnotations(m map[string]string) map[string]string {
	if len(m) == 0 {
		return nil
	}
	var out map[string]string
	for k, v := range m {
		if strings.HasPrefix(k, "lynq.sh/") {
			continue
		}
		if out == nil {
			out = make(map[string]string, len(m))
		}
		out[k] = v
	}
	return out
}
