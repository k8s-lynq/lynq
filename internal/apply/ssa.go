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

package apply

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"slices"
	"time"

	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/equality"
	"k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/controller/controllerutil"
	"sigs.k8s.io/controller-runtime/pkg/log"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/fieldfilter"
)

const (
	// FieldManager is the name used for Server-Side Apply
	FieldManager = "lynq-operator"

	// legacyFieldManager is what merge and replace recorded before Lynq 1.3.1: the binary's name.
	legacyFieldManager = "manager"

	// AnnotationAppliedHash stores the desired spec hash from the last successful apply.
	// Used for cross-restart cache restoration: a new Applier (after controller restart)
	// can read this annotation to skip re-applying unchanged resources.
	AnnotationAppliedHash = "lynq.sh/applied-hash"

	// AnnotationApplyStartTime records when the operator last successfully applied this resource.
	// Used as a stable reference for readiness-timeout calculations across reconcile loops.
	// Without this, applyStartTime resets every reconcile so resources that need multiple
	// reconcile loops to time out (e.g., Deployments with bad images) would never time out.
	AnnotationApplyStartTime = "lynq.sh/apply-start-time"

	// Labels for cross-namespace resource tracking
	LabelNodeName      = "lynq.sh/node"
	LabelNodeNamespace = "lynq.sh/node-namespace"

	// Label for orphaned resources (DeletionPolicy=Retain) - used for selectors
	LabelOrphaned = "lynq.sh/orphaned"

	// Annotations for orphaned resources - detailed information
	AnnotationOrphanedAt     = "lynq.sh/orphaned-at"
	AnnotationOrphanedReason = "lynq.sh/orphaned-reason"

	// Annotation for storing DeletionPolicy on resources
	AnnotationDeletionPolicy = "lynq.sh/deletion-policy"

	// OrphanedLabelValue is the value for orphaned label
	OrphanedLabelValue = "true"
)

// ConflictError represents a resource conflict error
type ConflictError struct {
	ResourceName string
	Namespace    string
	Kind         string
	Err          error
}

func (e *ConflictError) Error() string {
	return fmt.Sprintf("resource conflict for %s/%s (%s): %v", e.Namespace, e.ResourceName, e.Kind, e.Err)
}

func (e *ConflictError) Unwrap() error {
	return e.Err
}

// Applier handles Server-Side Apply operations.
//
// Apply skip-decision is intentionally stateless: it relies ONLY on the
// `lynq.sh/applied-hash` annotation that we stamp atomically as part of every
// successful apply. There is no in-memory cache. This eliminates the entire
// class of bug where an in-memory state diverged from the live resource (the
// `7b629e4` / `3efafeb` / `b458eda` regression chain).
//
// Drift correction is handled at the controller layer via a periodic
// force-reapply (see `LynqNode.Status.LastFullReconcileAt`) — not by attempting
// continuous in-process drift detection here.
type Applier struct {
	client client.Client
	scheme *runtime.Scheme
}

// NewApplier creates a new Applier
func NewApplier(c client.Client, scheme *runtime.Scheme) *Applier {
	return &Applier{
		client: c,
		scheme: scheme,
	}
}

// ApplyResult describes what an ApplyResource call did to the live resource.
type ApplyResult struct {
	// LiveObject is the server's write response or the object read when skipping an apply.
	LiveObject *unstructured.Unstructured
	// Changed is true when the server-side resourceVersion moved (or the resource was created).
	Changed bool
	// StartedRollout is true when the write may have started a rollout: it created the
	// resource, changed its .spec, or moved its generation further than one write can (see
	// startedRollout). A no-op apply, or one that only touched metadata, leaves it false.
	// Derived from the pre-apply read and the write response, without an extra GET.
	StartedRollout bool
	// Generation is the resource's metadata.generation after the write. Zero when nothing was
	// written.
	Generation int64
	// Skipped is true when no write was attempted: the live object's applied-hash matched the
	// desired object (shouldSkipApply). Nothing about the API server's verdict was learned.
	Skipped bool
}

// TracksRollouts reports whether ApplyResult.StartedRollout carries a real signal for obj's
// kind: it has a .spec to compare, or at least a metadata.generation to fall back on. Kinds
// with neither (ConfigMap, Secret, ServiceAccount) never report a rollout.
func TracksRollouts(obj *unstructured.Unstructured) bool {
	_, hasSpec := obj.Object["spec"]
	return hasSpec || obj.GetGeneration() > 0
}

// startedRollout reports whether a write that moved the live object from before to after may
// have started a rollout. It errs only toward reporting one, which re-times the resource; the
// other way would let a rollout Lynq started pass as a regression that never times out.
//
// It compares .spec rather than metadata.generation because generation over-reports for
// Deployments: the Deployment registry strategy also bumps it when metadata.annotations
// change (annotations are copied onto the ReplicaSet), and every apply that changes the
// desired hash re-stamps lynq.sh/applied-hash and lynq.sh/apply-start-time. A metadata-only
// template change therefore moves a Deployment's generation without starting a rollout. Kinds
// without a .spec on either side fall back to the generation comparison.
//
// The .spec comparison alone under-reports when before is a stale cache read: if an external
// edit drifted the live spec and the informer has not seen it yet, a force-reapply that
// reverts it compares the old cached spec to an identical response. One write moves the
// generation by at most one, so a jump of two or more means before missed a write — the
// rollout is then assumed.
func startedRollout(existsBeforeApply bool, before, after *unstructured.Unstructured) bool {
	if !existsBeforeApply {
		return true
	}
	beforeGen, afterGen := before.GetGeneration(), after.GetGeneration()
	if beforeGen > 0 && afterGen > 0 && afterGen-beforeGen >= 2 {
		return true
	}
	beforeSpec, hadSpec := before.Object["spec"]
	afterSpec, hasSpec := after.Object["spec"]
	if !hadSpec && !hasSpec {
		return afterGen != beforeGen
	}
	return !equality.Semantic.DeepEqual(beforeSpec, afterSpec)
}

// ApplyResource applies a resource using the specified patch strategy.
//
// The result reports whether the resource was changed (server-side resourceVersion bumped)
// and whether the write started a new rollout (the live .spec moved).
//
// ignoreFields: JSONPath expressions for fields to ignore (only effective on existing
// resources, not initial creation).
//
// forceReapply: when true, bypass the annotation-based skip check and unconditionally
// re-apply. The LynqNode controller sets this on the periodic drift-correction resync
// (every ~10 minutes — see LynqNode.Status.LastFullReconcileAt). It also triggers a
// re-apply when the caller explicitly wants to repair external drift even if the
// applied-hash annotation happens to match the desired hash.
func (a *Applier) ApplyResource(
	ctx context.Context,
	obj *unstructured.Unstructured,
	owner *lynqv1.LynqNode,
	conflictPolicy lynqv1.ConflictPolicy,
	patchStrategy lynqv1.PatchStrategy,
	deletionPolicy lynqv1.DeletionPolicy,
	ignoreFields []string,
	forceReapply bool,
) (ApplyResult, error) {
	// Set owner reference or tracking labels based on namespace and deletion policy
	if owner != nil {
		isCrossNamespace := obj.GetNamespace() != owner.Namespace
		isNamespaceResource := obj.GetKind() == "Namespace"
		isRetainPolicy := deletionPolicy == lynqv1.DeletionPolicyRetain

		// Use label-based tracking for:
		// 1. Cross-namespace resources (ownerReferences don't work across namespaces)
		// 2. Namespace resources (cannot have ownerReferences)
		// 3. Retain policy resources (to prevent automatic deletion by garbage collector)
		if isCrossNamespace || isNamespaceResource || isRetainPolicy {
			// Use label-based tracking instead of ownerReference
			labels := obj.GetLabels()
			if labels == nil {
				labels = make(map[string]string)
			}
			labels[LabelNodeName] = owner.Name
			labels[LabelNodeNamespace] = owner.Namespace
			obj.SetLabels(labels)
		} else {
			// For same-namespace resources with Delete policy, use traditional ownerReference
			// This enables automatic garbage collection when LynqNode is deleted
			if err := controllerutil.SetControllerReference(owner, obj, a.scheme); err != nil {
				return ApplyResult{}, fmt.Errorf("failed to set owner reference: %w", err)
			}
		}
	}

	// Get the existing resource to check for changes
	key := types.NamespacedName{
		Name:      obj.GetName(),
		Namespace: obj.GetNamespace(),
	}
	existing := &unstructured.Unstructured{}
	existing.SetGroupVersionKind(obj.GroupVersionKind())
	existsBeforeApply := true
	beforeResourceVersion := ""

	// orphanReadopted is true when we just stripped orphan markers off a retained resource
	// that is re-entering management. In that case ALL skip paths must be bypassed so we
	// re-stamp owner references, tracking labels and the applied hash correctly,
	// even if the desired spec happens to hash to the same value as the resource carries.
	orphanReadopted := false
	if err := a.client.Get(ctx, key, existing); err != nil {
		if errors.IsNotFound(err) {
			existsBeforeApply = false
		} else {
			return ApplyResult{}, fmt.Errorf("failed to get existing resource: %w", err)
		}
	} else {
		beforeResourceVersion = existing.GetResourceVersion()

		// Remove orphan markers if present (resource is being re-added to management)
		// This must be done on the actual cluster resource, not just the in-memory object
		removed, err := a.removeOrphanMarkersFromCluster(ctx, existing)
		if err != nil {
			// Log but don't fail - orphan markers are metadata, not critical
			// The resource will still be applied correctly
			logger := log.FromContext(ctx)
			logger.V(1).Info("Failed to remove orphan markers, continuing anyway", "error", err)
		}

		// If orphan markers were removed, the cluster resource's RV and managedFields
		// have changed. We need to re-Get `existing` so its resourceVersion is current
		// — otherwise the subsequent Replace path (which sets obj.RV from existing.RV)
		// would fail with a 409 Conflict against the API server. We also force-apply
		// (orphanReadopted) so the re-adoption is properly recorded even when the
		// desired hash happens to match what was on the orphaned resource.
		if removed {
			refreshed := &unstructured.Unstructured{}
			refreshed.SetGroupVersionKind(obj.GroupVersionKind())
			if err := a.client.Get(ctx, key, refreshed); err != nil {
				return ApplyResult{}, fmt.Errorf("failed to re-get resource after orphan-marker removal: %w", err)
			}
			existing = refreshed
			beforeResourceVersion = existing.GetResourceVersion()
			orphanReadopted = true
		}
	}

	// Hash the template before it picks up live values from ignored fields.
	preApplyDesiredHash := a.computeDesiredHash(obj, ignoreFields)

	// Apply ignoreFields filtering if resource already exists
	// Instead of removing ignored fields, we COPY values from the existing resource.
	// This ensures SSA doesn't delete fields that should be preserved.
	if existsBeforeApply && len(ignoreFields) > 0 {
		filter, err := fieldfilter.NewFilter(ignoreFields)
		if err != nil {
			return ApplyResult{}, fmt.Errorf("failed to create field filter: %w", err)
		}

		// Preserve ignored fields by copying values from existing resource
		// This ensures SSA doesn't delete fields that are externally controlled
		if err := filter.PreserveIgnoredFields(obj, existing); err != nil {
			return ApplyResult{}, fmt.Errorf("failed to preserve ignored fields: %w", err)
		}

		logger := log.FromContext(ctx)
		logger.V(1).Info("Preserved ignored fields from existing resource",
			"resource", fmt.Sprintf("%s/%s", obj.GetNamespace(), obj.GetName()),
			"kind", obj.GetKind(),
			"ignoreFields", ignoreFields)
	}

	if a.shouldSkipApply(existsBeforeApply, orphanReadopted, forceReapply, preApplyDesiredHash, existing) {
		return ApplyResult{LiveObject: existing, Skipped: true}, nil
	}

	// Decide once whether this apply should reset apply-start-time. We're past the
	// skip checks above, so we're definitely going to write — the question is only
	// whether this is a real spec change (reset the readiness-timeout clock) or a
	// re-stamp of a spec already carried by the resource (preserve the clock so a
	// resource that's been progressing through a rolling update doesn't get its
	// timeout reset every reconcile).
	specChanged := true
	if existsBeforeApply {
		if stored, ok := existing.GetAnnotations()[AnnotationAppliedHash]; ok && stored == preApplyDesiredHash {
			specChanged = false
		}
	}

	// Write tracking annotations with the spec so the next reconcile sees a matching hash.
	setLynqTrackingAnnotations(obj, preApplyDesiredHash, specChanged, existing.GetAnnotations())

	// Apply (per strategy) is delegated to keep this function under the gocyclo limit.
	// applyByStrategy may early-return when it creates a brand-new resource; in that case
	// it returns earlyReturn=true and the caller propagates the result.
	earlyReturn, changed, err := a.applyByStrategy(ctx, applyArgs{
		obj:                 obj,
		existing:            existing,
		patchStrategy:       patchStrategy,
		conflictPolicy:      conflictPolicy,
		existsBeforeApply:   existsBeforeApply,
		preApplyDesiredHash: preApplyDesiredHash,
	})
	if err != nil {
		return ApplyResult{}, err
	}

	// Patch/Update/Create responses update obj in-place with the server response, so obj
	// reflects the post-apply state without an extra GET, and existing is the pre-apply read
	// shouldSkipApply already used.
	if !earlyReturn {
		// Check if resource was actually changed by comparing resourceVersion.
		changed = beforeResourceVersion != obj.GetResourceVersion()
	}
	return ApplyResult{
		LiveObject:     obj,
		Changed:        changed,
		StartedRollout: startedRollout(existsBeforeApply, existing, obj),
		Generation:     obj.GetGeneration(),
	}, nil
}

// shouldSkipApply decides whether the desired spec is already on the resource (so the
// apply call can be elided). It returns true only when the live resource carries an
// applied-hash annotation that matches the hash of the desired spec we are about to
// apply.
//
// There is exactly one skip path: the annotation. The annotation is stamped atomically
// inside the same API call as the spec (the commit-7b629e4 contract), so it is always
// consistent with the spec we last applied. Cross-restart behavior is identical to
// warm behavior — there is no in-memory state to invalidate.
//
// Drift correction for external mutations that preserve the annotation is handled at
// the controller layer via periodic force-reapply (LynqNode.Status.LastFullReconcileAt,
// default interval ~10 minutes). When the controller decides to force a reapply, it
// passes forceReapply=true and this function returns false unconditionally.
//
// Returns false when we MUST apply:
//   - the resource doesn't exist yet (caller must create),
//   - we just re-adopted from an orphaned state (must re-stamp owner/labels),
//   - hash computation failed (force apply; an empty hash would spuriously match
//     a missing applied-hash annotation),
//   - the controller requested a force-reapply (periodic drift correction),
//   - the annotation is missing or its value doesn't match the desired hash.
func (a *Applier) shouldSkipApply(
	existsBeforeApply, orphanReadopted, forceReapply bool,
	preApplyDesiredHash string,
	existing *unstructured.Unstructured,
) bool {
	if !existsBeforeApply || orphanReadopted || forceReapply || preApplyDesiredHash == "" {
		return false
	}
	storedHash, ok := existing.GetAnnotations()[AnnotationAppliedHash]
	return ok && storedHash == preApplyDesiredHash
}

// applyArgs bundles ApplyResource's per-call state so applyByStrategy can keep a small
// signature without losing context. Used purely as a parameter object.
type applyArgs struct {
	obj                 *unstructured.Unstructured
	existing            *unstructured.Unstructured
	patchStrategy       lynqv1.PatchStrategy
	conflictPolicy      lynqv1.ConflictPolicy
	existsBeforeApply   bool
	preApplyDesiredHash string
}

// applyByStrategy dispatches the actual API write based on patchStrategy.
//
// Returns (earlyReturn, changed, error):
//   - earlyReturn=true when the strategy did a Create (resource didn't exist before).
//     The caller propagates (changed, error) without computing the post-apply RV diff
//     (Create always means changed=true).
//   - earlyReturn=false on Patch/Update; the caller computes RV diff to determine
//     whether the API call actually mutated the resource.
//
// IMPORTANT: each branch must issue EXACTLY ONE API write per invocation. The
// commit-7b629e4 contract ("no API call after the apply touches the resource") is
// what makes the annotation-based skip-decision in shouldSkipApply race-free. The one
// write before it, moveUpdateFieldsToApply, touches only managedFields. A
// post-apply MergePatch under any guise re-introduces the 3efafeb regression — that
// is what TestRegression_ExactlyOneApiWritePerReconcile guards against.
func (a *Applier) applyByStrategy(ctx context.Context, args applyArgs) (bool, bool, error) {
	switch args.patchStrategy {
	case lynqv1.PatchStrategyApply, "":
		if err := a.moveUpdateFieldsToApply(ctx, args.existing); err != nil {
			return false, false, err
		}
		force := args.conflictPolicy == lynqv1.ConflictPolicyForce
		if err := a.client.Patch(ctx, args.obj, client.Apply, &client.PatchOptions{
			FieldManager: FieldManager,
			Force:        &force,
		}); err != nil {
			if errors.IsConflict(err) && args.conflictPolicy == lynqv1.ConflictPolicyStuck {
				return false, false, &ConflictError{
					ResourceName: args.obj.GetName(),
					Namespace:    args.obj.GetNamespace(),
					Kind:         args.obj.GetKind(),
					Err:          err,
				}
			}
			return false, false, fmt.Errorf("failed to apply resource: %w", err)
		}
		return false, false, nil

	case lynqv1.PatchStrategyMerge:
		if !args.existsBeforeApply {
			if err := a.client.Create(ctx, args.obj, client.FieldOwner(FieldManager)); err != nil {
				return true, false, fmt.Errorf("failed to create resource for merge: %w", err)
			}
			return true, true, nil
		}
		if err := a.client.Patch(ctx, args.obj, client.Merge, client.FieldOwner(FieldManager)); err != nil {
			return false, false, fmt.Errorf("failed to merge resource: %w", err)
		}
		return false, false, nil

	case lynqv1.PatchStrategyReplace:
		if !args.existsBeforeApply {
			if err := a.client.Create(ctx, args.obj, client.FieldOwner(FieldManager)); err != nil {
				return true, false, fmt.Errorf("failed to create resource: %w", err)
			}
			return true, true, nil
		}
		args.obj.SetResourceVersion(args.existing.GetResourceVersion())
		if err := a.client.Update(ctx, args.obj, client.FieldOwner(FieldManager)); err != nil {
			return false, false, fmt.Errorf("failed to replace resource: %w", err)
		}
		return false, false, nil

	default:
		return false, false, fmt.Errorf("unsupported patch strategy: %s", args.patchStrategy)
	}
}

// moveUpdateFieldsToApply prepares managedFields for a server-side apply after a switch from merge
// or replace. The API server treats the Update entry those strategies left as another owner, so
// Lynq would conflict with itself and never remove what the template dropped.
//
// It writes only when applyManagedFields finds such an entry, so once per switch. The patch
// carries the resourceVersion: a concurrent write fails it and the next reconcile tries again.
func (a *Applier) moveUpdateFieldsToApply(ctx context.Context, existing *unstructured.Unstructured) error {
	entries, changed := applyManagedFields(existing.GetManagedFields())
	if !changed {
		return nil
	}
	patch, err := json.Marshal([]map[string]any{
		{"op": "replace", "path": "/metadata/managedFields", "value": entries},
		{"op": "replace", "path": "/metadata/resourceVersion", "value": existing.GetResourceVersion()},
	})
	if err != nil {
		return fmt.Errorf("failed to move field ownership to apply: %w", err)
	}
	// Patch a copy: the caller compares existing with the result of the apply.
	if err := a.client.Patch(ctx, existing.DeepCopy(), client.RawPatch(types.JSONPatchType, patch), client.FieldOwner(FieldManager)); err != nil {
		return fmt.Errorf("failed to move field ownership to apply: %w", err)
	}
	return nil
}

// applyManagedFields returns entries without Lynq's Update entries on the main resource, and
// whether there were any.
//
//   - Without an Apply entry the resource is switching now: the Update entry becomes the Apply
//     entry, so the next apply removes what the template no longer sets.
//   - With one it switched under a Lynq that did not do this. Its Update entry is dropped: what only
//     that entry owned stays on the object, so that upgrading Lynq deletes nothing.
//   - The entry of a Lynq before 1.3.1 is dropped too, because another operator may share it.
func applyManagedFields(entries []metav1.ManagedFieldsEntry) ([]metav1.ManagedFieldsEntry, bool) {
	hasApply := slices.ContainsFunc(entries, func(e metav1.ManagedFieldsEntry) bool {
		return e.Manager == FieldManager && e.Operation == metav1.ManagedFieldsOperationApply && e.Subresource == ""
	})
	var kept []metav1.ManagedFieldsEntry
	var dropped *metav1.ManagedFieldsEntry
	changed := false
	for _, e := range entries {
		update := e.Operation == metav1.ManagedFieldsOperationUpdate && e.Subresource == ""
		switch {
		case update && e.Manager == FieldManager && !hasApply:
			// One Update entry exists per apiVersion, but only one Apply entry can: keep the oldest,
			// which comes first.
			e.Operation = metav1.ManagedFieldsOperationApply
			hasApply, changed = true, true
			kept = append(kept, e)
		case update && (e.Manager == FieldManager || isLegacyEntry(e)):
			changed = true
			dropped = &e
		default:
			kept = append(kept, e)
		}
	}
	if changed && len(kept) == 0 {
		// The API server ignores an empty list, and an apply without any entry conflicts with
		// "before-first-apply". Keep one that owns only an annotation no one but Lynq writes.
		dropped.Manager = FieldManager
		dropped.Operation = metav1.ManagedFieldsOperationApply
		dropped.FieldsV1 = &metav1.FieldsV1{Raw: []byte(`{"f:metadata":{"f:annotations":{"f:` + AnnotationDeletionPolicy + `":{}}}}`)}
		kept = append(kept, *dropped)
	}
	return kept, changed
}

// isLegacyEntry reports whether a Lynq before 1.3.1 wrote e with merge or replace. Those versions
// set no field manager, so the entry has the binary's name. Many operators use that name; the
// annotation, which Lynq puts on every resource it renders, tells Lynq's entry apart.
func isLegacyEntry(e metav1.ManagedFieldsEntry) bool {
	if e.Manager != legacyFieldManager || e.FieldsV1 == nil {
		return false
	}
	var fields map[string]any
	if err := json.Unmarshal(e.FieldsV1.Raw, &fields); err != nil {
		return false
	}
	_, found, _ := unstructured.NestedFieldNoCopy(fields, "f:metadata", "f:annotations", "f:"+AnnotationDeletionPolicy)
	return found
}

// setLynqTrackingAnnotations stamps applied-hash and apply-start-time directly onto obj's
// metadata BEFORE the apply call, so the spec and our tracking annotations land atomically
// in a single API request. This eliminates the race that occurred when a separate
// MergePatch followed the apply: the SSA's watch event could be processed by the cache
// informer before the MergePatch's watch event, so a re-triggered reconcile would see
// "new spec but old applied-hash" and falsely re-apply.
//
// applyStart should be true when the spec is actually changing (i.e., stored applied-hash
// is absent or doesn't match the new hash). When false, the existing apply-start-time on
// the resource is preserved so the readiness-timeout clock keeps accumulating elapsed
// time across reconcile loops.
func setLynqTrackingAnnotations(obj *unstructured.Unstructured, hash string, applyStart bool, existingAnnotations map[string]string) {
	annotations := obj.GetAnnotations()
	if annotations == nil {
		annotations = map[string]string{}
	}
	annotations[AnnotationAppliedHash] = hash
	if applyStart {
		annotations[AnnotationApplyStartTime] = time.Now().UTC().Format(time.RFC3339Nano)
	} else if existing := existingAnnotations[AnnotationApplyStartTime]; existing != "" {
		// Preserve the prior apply-start-time so the readiness-timeout clock keeps
		// accumulating. Without this, every re-apply of an unchanged spec would
		// reset the clock and prevent the timeout from ever firing.
		annotations[AnnotationApplyStartTime] = existing
	}
	obj.SetAnnotations(annotations)
}

// computeDesiredHash produces a lightweight hash of the desired spec for skip detection.
// The hash MUST exclude any annotations we write ourselves (applied-hash, apply-start-time),
// otherwise the hash would change every time we re-apply (because we set apply-start-time
// to now), defeating the cache check on the next reconcile.
func (a *Applier) computeDesiredHash(obj *unstructured.Unstructured, ignoreFields []string) string {
	// Use JSON serialization of the spec for a deterministic hash.
	// This is called at most once per resource per reconcile (on apply or skip-check).
	// We marshal a sanitized COPY so the caller's obj is not mutated.
	var input any = sanitizeObjectForHashing(obj.Object)
	if len(ignoreFields) > 0 {
		// A change to the ignore rules changes what Lynq applies.
		input = []any{input, ignoreFields}
	}
	data, err := json.Marshal(input)
	if err != nil {
		return "" // Force apply on hash failure
	}
	h := sha256.Sum256(data)
	return fmt.Sprintf("%x", h[:8]) // 16-char hex, sufficient for change detection
}

// sanitizeObjectForHashing returns a shallow-copied view of obj with our tracking
// annotations removed so the hash is stable across reconciles. We only need to copy
// the metadata.annotations map to avoid mutating the caller's data — the rest of obj
// is referenced as-is.
func sanitizeObjectForHashing(obj map[string]interface{}) map[string]interface{} {
	out := make(map[string]interface{}, len(obj))
	for k, v := range obj {
		out[k] = v
	}
	metaMap, ok := obj["metadata"].(map[string]interface{})
	if !ok {
		return out
	}
	annos, ok := metaMap["annotations"].(map[string]interface{})
	if !ok || len(annos) == 0 {
		return out
	}
	// Copy metadata to avoid mutating the original, then strip our keys.
	newMeta := make(map[string]interface{}, len(metaMap))
	for k, v := range metaMap {
		newMeta[k] = v
	}
	newAnnos := make(map[string]interface{}, len(annos))
	for k, v := range annos {
		// Strip every annotation we write ourselves so the desired-spec hash stays
		// stable across reconciles. Without this, our own annotations would be hashed
		// alongside the desired spec, the hash would change every time we re-stamp
		// apply-start-time, and the cache check would never hit.
		if k == AnnotationAppliedHash || k == AnnotationApplyStartTime {
			continue
		}
		newAnnos[k] = v
	}
	if len(newAnnos) == 0 {
		delete(newMeta, "annotations")
	} else {
		newMeta["annotations"] = newAnnos
	}
	out["metadata"] = newMeta
	return out
}

// DeleteResource cleans up a resource tracked by owner. An empty policy uses the live
// annotation. The returned policy is empty when cleanup does not change the resource.
func (a *Applier) DeleteResource(
	ctx context.Context,
	obj *unstructured.Unstructured,
	owner *lynqv1.LynqNode,
	policy lynqv1.DeletionPolicy,
	orphanReason string,
) (lynqv1.DeletionPolicy, error) {
	current := obj.DeepCopy()
	if err := a.client.Get(ctx, client.ObjectKeyFromObject(obj), current); err != nil {
		return "", client.IgnoreNotFound(err)
	}

	controlled := owner.UID != "" && current.GetNamespace() == owner.Namespace && metav1.IsControlledBy(current, owner)
	labels := current.GetLabels()
	if !controlled && (labels[LabelNodeName] != owner.Name || labels[LabelNodeNamespace] != owner.Namespace) {
		return "", nil
	}

	if policy == "" {
		policy = lynqv1.DeletionPolicy(current.GetAnnotations()[AnnotationDeletionPolicy])
	}
	if policy == lynqv1.DeletionPolicyRetain {
		if err := a.removeOwnerReferencesAndLabels(ctx, current, owner.UID, orphanReason); err != nil {
			return "", err
		}
		return lynqv1.DeletionPolicyRetain, nil
	}

	// Bind the delete to the object and metadata we checked.
	uid, resourceVersion := current.GetUID(), current.GetResourceVersion()
	if err := a.client.Delete(ctx, current, client.Preconditions{UID: &uid, ResourceVersion: &resourceVersion}); err != nil {
		if errors.IsNotFound(err) {
			return "", nil
		}
		// Only a confirmed owner reference can delegate cleanup during node deletion.
		if controlled && !owner.DeletionTimestamp.IsZero() && !errors.IsConflict(err) {
			log.FromContext(ctx).V(1).Info("Resource deletion delegated to garbage collection",
				"kind", current.GetKind(), "resource", current.GetName(), "error", err.Error())
			return "", nil
		}
		return "", fmt.Errorf("failed to delete resource: %w", err)
	}
	return lynqv1.DeletionPolicyDelete, nil
}

// removeOwnerReferencesAndLabels clears the node's tracking and marks the resource as an orphan.
func (a *Applier) removeOwnerReferencesAndLabels(ctx context.Context, current *unstructured.Unstructured, nodeUID types.UID, orphanReason string) error {
	if nodeUID != "" {
		owners := current.GetOwnerReferences()
		remaining := slices.DeleteFunc(owners, func(ref metav1.OwnerReference) bool { return ref.UID == nodeUID })
		if len(remaining) != len(owners) {
			current.SetOwnerReferences(remaining)
		}
	}

	// Update labels: remove tracking labels and add orphan label
	labels := current.GetLabels()
	if labels == nil {
		labels = make(map[string]string)
	}

	// Remove tracking labels
	delete(labels, LabelNodeName)
	delete(labels, LabelNodeNamespace)

	// Add orphan label (for selector queries)
	labels[LabelOrphaned] = OrphanedLabelValue

	current.SetLabels(labels)

	// Update annotations: add orphan metadata
	annotations := current.GetAnnotations()
	if annotations == nil {
		annotations = make(map[string]string)
	}

	// Add orphan annotations with timestamp and reason
	annotations[AnnotationOrphanedAt] = metav1.Now().Format(time.RFC3339)
	if orphanReason != "" {
		annotations[AnnotationOrphanedReason] = orphanReason
	}

	current.SetAnnotations(annotations)

	// Update the resource
	if err := a.client.Update(ctx, current); err != nil {
		return fmt.Errorf("failed to remove owner references and labels: %w", err)
	}

	// Log the orphaning
	logger := log.FromContext(ctx)
	logger.Info("Orphan markers added - resource retained",
		"kind", current.GetKind(),
		"name", current.GetName(),
		"namespace", current.GetNamespace(),
		"reason", orphanReason)

	// Create event on the resource
	message := fmt.Sprintf("Resource retained with orphan markers (reason: %s)", orphanReason)
	a.createEventForResource(ctx, current, corev1.EventTypeNormal, "OrphanMarkersAdded", message)

	return nil
}

// removeOrphanMarkersFromCluster removes orphan label and annotations from a cluster resource
// This is called when a previously orphaned resource is being re-added to management
// Returns true if markers were removed and resource was updated
func (a *Applier) removeOrphanMarkersFromCluster(ctx context.Context, obj *unstructured.Unstructured) (bool, error) {
	// Check if orphan markers are present
	labels := obj.GetLabels()
	annotations := obj.GetAnnotations()

	hasOrphanLabel := labels != nil && labels[LabelOrphaned] == OrphanedLabelValue
	hasOrphanAnnotations := annotations != nil && (annotations[AnnotationOrphanedAt] != "" || annotations[AnnotationOrphanedReason] != "")

	// If no orphan markers, nothing to do
	if !hasOrphanLabel && !hasOrphanAnnotations {
		return false, nil
	}

	// Get the current resource from cluster
	key := types.NamespacedName{
		Name:      obj.GetName(),
		Namespace: obj.GetNamespace(),
	}
	current := obj.DeepCopy()
	if err := a.client.Get(ctx, key, current); err != nil {
		if errors.IsNotFound(err) {
			// Resource doesn't exist, nothing to clean
			return false, nil
		}
		return false, fmt.Errorf("failed to get resource for orphan marker cleanup: %w", err)
	}

	// Track if we made changes
	changed := false

	// Remove orphan label
	labels = current.GetLabels()
	if labels != nil && labels[LabelOrphaned] == OrphanedLabelValue {
		delete(labels, LabelOrphaned)
		current.SetLabels(labels)
		changed = true
	}

	// Remove orphan annotations
	annotations = current.GetAnnotations()
	if annotations != nil {
		if annotations[AnnotationOrphanedAt] != "" || annotations[AnnotationOrphanedReason] != "" {
			delete(annotations, AnnotationOrphanedAt)
			delete(annotations, AnnotationOrphanedReason)
			current.SetAnnotations(annotations)
			changed = true
		}
	}

	// Update the resource if we made changes
	if changed {
		if err := a.client.Update(ctx, current); err != nil {
			return false, fmt.Errorf("failed to remove orphan markers: %w", err)
		}

		// Log the re-adoption
		logger := log.FromContext(ctx)
		logger.Info("Orphan markers removed - resource re-adopted into management",
			"kind", current.GetKind(),
			"name", current.GetName(),
			"namespace", current.GetNamespace())

		// Create event on the resource
		a.createEventForResource(ctx, current, corev1.EventTypeNormal, "OrphanMarkersRemoved",
			"Resource re-adopted into management - orphan markers removed")
	}

	return changed, nil
}

// createEventForResource creates a Kubernetes Event for a resource
func (a *Applier) createEventForResource(ctx context.Context, obj *unstructured.Unstructured, eventType, reason, message string) {
	logger := log.FromContext(ctx)

	// Create Event object
	now := metav1.Now()
	event := &corev1.Event{
		ObjectMeta: metav1.ObjectMeta{
			Name:      fmt.Sprintf("%s.%x", obj.GetName(), now.Unix()),
			Namespace: obj.GetNamespace(),
		},
		InvolvedObject: corev1.ObjectReference{
			APIVersion: obj.GetAPIVersion(),
			Kind:       obj.GetKind(),
			Name:       obj.GetName(),
			Namespace:  obj.GetNamespace(),
			UID:        obj.GetUID(),
		},
		Reason:  reason,
		Message: message,
		Source: corev1.EventSource{
			Component: "lynq-operator",
		},
		FirstTimestamp: now,
		LastTimestamp:  now,
		Count:          1,
		Type:           eventType,
	}

	// Try to create the event
	if err := a.client.Create(ctx, event); err != nil {
		// Log but don't fail - events are best-effort
		logger.V(1).Info("Failed to create event for resource",
			"kind", obj.GetKind(),
			"name", obj.GetName(),
			"reason", reason,
			"error", err.Error())
	}
}
