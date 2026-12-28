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
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
)

func TestNewApplier(t *testing.T) {
	scheme := runtime.NewScheme()
	_ = corev1.AddToScheme(scheme)

	c := fake.NewClientBuilder().WithScheme(scheme).Build()

	applier := NewApplier(c, scheme)

	assert.NotNil(t, applier)
	assert.NotNil(t, applier.client)
	assert.NotNil(t, applier.scheme)
}

func TestConflictError(t *testing.T) {
	baseErr := assert.AnError
	conflictErr := &ConflictError{
		ResourceName: "test-resource",
		Namespace:    "default",
		Kind:         "Deployment",
		Err:          baseErr,
	}

	// Test Error() method
	errMsg := conflictErr.Error()
	assert.Contains(t, errMsg, "test-resource")
	assert.Contains(t, errMsg, "default")
	assert.Contains(t, errMsg, "Deployment")

	// Test Unwrap() method
	unwrapped := conflictErr.Unwrap()
	assert.Equal(t, baseErr, unwrapped)
}

// How ApplyResource ties an object to its LynqNode: an owner reference, or tracking labels where one
// is impossible or would let the garbage collector delete a retained object.
func TestApplyResource_TracksTheOwner(t *testing.T) {
	ctx := context.Background()
	scheme := runtime.NewScheme()
	require.NoError(t, corev1.AddToScheme(scheme))
	require.NoError(t, lynqv1.AddToScheme(scheme))
	owner := &lynqv1.LynqNode{ObjectMeta: metav1.ObjectMeta{Name: "test-node", Namespace: "default", UID: "test-uid"}}
	orphanAnnotations := map[string]string{
		AnnotationOrphanedAt: "2025-01-15T10:30:00Z", AnnotationOrphanedReason: "RemovedFromTemplate",
	}

	for _, tt := range []struct {
		name            string
		kind, namespace string
		strategy        lynqv1.PatchStrategy
		policy          lynqv1.DeletionPolicy
		existing        *metav1.ObjectMeta // nil: the object is created
		wantOwnerRef    bool
	}{
		{name: "Delete, merge into an existing object", kind: "ConfigMap", namespace: "default",
			strategy: lynqv1.PatchStrategyMerge, policy: lynqv1.DeletionPolicyDelete, existing: &metav1.ObjectMeta{}, wantOwnerRef: true},
		{name: "Delete, replace an existing object", kind: "ConfigMap", namespace: "default",
			strategy: lynqv1.PatchStrategyReplace, policy: lynqv1.DeletionPolicyDelete, existing: &metav1.ObjectMeta{}, wantOwnerRef: true},
		{name: "Delete, create", kind: "ConfigMap", namespace: "default",
			strategy: lynqv1.PatchStrategyReplace, policy: lynqv1.DeletionPolicyDelete, wantOwnerRef: true},
		{name: "Delete, re-adopt an orphan", kind: "ConfigMap", namespace: "default",
			strategy: lynqv1.PatchStrategyMerge, policy: lynqv1.DeletionPolicyDelete, wantOwnerRef: true,
			existing: &metav1.ObjectMeta{Labels: map[string]string{LabelOrphaned: OrphanedLabelValue}, Annotations: orphanAnnotations}},
		{name: "Retain", kind: "ConfigMap", namespace: "default",
			strategy: lynqv1.PatchStrategyMerge, policy: lynqv1.DeletionPolicyRetain, existing: &metav1.ObjectMeta{}},
		{name: "another namespace", kind: "ConfigMap", namespace: "target-ns",
			strategy: lynqv1.PatchStrategyMerge, policy: lynqv1.DeletionPolicyDelete, existing: &metav1.ObjectMeta{}},
		{name: "a Namespace", kind: "Namespace",
			strategy: lynqv1.PatchStrategyMerge, policy: lynqv1.DeletionPolicyDelete, existing: &metav1.ObjectMeta{}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			object := func() *unstructured.Unstructured {
				u := &unstructured.Unstructured{}
				u.SetAPIVersion("v1")
				u.SetKind(tt.kind)
				u.SetNamespace(tt.namespace)
				u.SetName("obj")
				return u
			}
			builder := fake.NewClientBuilder().WithScheme(scheme)
			if tt.existing != nil {
				existing := object()
				existing.SetLabels(tt.existing.Labels)
				existing.SetAnnotations(tt.existing.Annotations)
				builder = builder.WithObjects(existing)
			}
			c := builder.Build()

			result, err := NewApplier(c, scheme).ApplyResource(ctx, object(), owner,
				lynqv1.ConflictPolicyStuck, tt.strategy, tt.policy, nil, false)
			require.NoError(t, err)
			assert.True(t, result.Changed)

			live := object()
			require.NoError(t, c.Get(ctx, client.ObjectKeyFromObject(live), live))
			if tt.wantOwnerRef {
				assert.True(t, metav1.IsControlledBy(live, owner))
				assert.Empty(t, live.GetLabels())
			} else {
				assert.Empty(t, live.GetOwnerReferences())
				assert.Equal(t, map[string]string{LabelNodeName: owner.Name, LabelNodeNamespace: owner.Namespace}, live.GetLabels())
			}
			assert.NotContains(t, live.GetAnnotations(), AnnotationOrphanedAt)
			assert.NotContains(t, live.GetAnnotations(), AnnotationOrphanedReason)
		})
	}

	t.Run("an unknown patchStrategy is an error", func(t *testing.T) {
		obj := &unstructured.Unstructured{Object: map[string]interface{}{
			"apiVersion": "v1", "kind": "ConfigMap", "metadata": map[string]interface{}{"name": "obj", "namespace": "default"},
		}}
		_, err := NewApplier(fake.NewClientBuilder().WithScheme(scheme).Build(), scheme).ApplyResource(ctx, obj, owner,
			lynqv1.ConflictPolicyStuck, "invalid", lynqv1.DeletionPolicyDelete, nil, false)
		assert.ErrorContains(t, err, "invalid")
	})
}

func TestDeleteResource(t *testing.T) {
	ctx := context.Background()
	scheme := runtime.NewScheme()
	require.NoError(t, corev1.AddToScheme(scheme))
	owner := &lynqv1.LynqNode{ObjectMeta: metav1.ObjectMeta{
		Name: "test-node", Namespace: "default", UID: "test-uid",
	}}
	ownerRef := *metav1.NewControllerRef(owner, lynqv1.GroupVersion.WithKind("LynqNode"))
	staleRef := ownerRef
	staleRef.UID = "old-uid"
	trackingLabels := map[string]string{LabelNodeName: owner.Name, LabelNodeNamespace: owner.Namespace}

	for _, tt := range []struct {
		name      string
		ownerRefs []metav1.OwnerReference
		labels    map[string]string
		policy    lynqv1.DeletionPolicy
		want      lynqv1.DeletionPolicy
	}{
		{name: "same-name ConfigMap without tracking"},
		{name: "ConfigMap owned by a previous node with the same name", ownerRefs: []metav1.OwnerReference{staleRef}},
		{name: "ConfigMap controlled by the node", ownerRefs: []metav1.OwnerReference{ownerRef}, want: lynqv1.DeletionPolicyDelete},
		{name: "ConfigMap tracked by both labels", labels: trackingLabels, want: lynqv1.DeletionPolicyDelete},
		{name: "ConfigMap tracked by a node in another namespace", labels: map[string]string{LabelNodeName: owner.Name, LabelNodeNamespace: "other"}},
		{name: "Retain removes tracking and marks the ConfigMap orphaned", labels: trackingLabels, policy: lynqv1.DeletionPolicyRetain, want: lynqv1.DeletionPolicyRetain},
		{name: "Retain leaves untracked ConfigMaps alone", policy: lynqv1.DeletionPolicyRetain},
	} {
		t.Run(tt.name, func(t *testing.T) {
			cm := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{
				Name: "config", Namespace: "default", UID: "config-uid",
				OwnerReferences: tt.ownerRefs, Labels: tt.labels,
			}}
			c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(cm).Build()
			obj := &unstructured.Unstructured{}
			obj.SetAPIVersion("v1")
			obj.SetKind("ConfigMap")
			obj.SetName(cm.Name)
			obj.SetNamespace(cm.Namespace)
			obj.SetLabels(trackingLabels) // The desired template metadata does not prove ownership.

			result, err := NewApplier(c, scheme).DeleteResource(ctx, obj, owner, tt.policy, "LynqNodeDeleted")
			require.NoError(t, err)
			assert.Equal(t, tt.want, result)

			live := &corev1.ConfigMap{}
			err = c.Get(ctx, types.NamespacedName{Name: cm.Name, Namespace: cm.Namespace}, live)
			switch tt.want {
			case lynqv1.DeletionPolicyDelete:
				assert.True(t, errors.IsNotFound(err), "ConfigMap still exists: %v", err)
			case lynqv1.DeletionPolicyRetain:
				require.NoError(t, err)
				assert.NotContains(t, live.Labels, LabelNodeName)
				assert.NotContains(t, live.Labels, LabelNodeNamespace)
				assert.Equal(t, OrphanedLabelValue, live.Labels[LabelOrphaned])
				assert.Equal(t, "LynqNodeDeleted", live.Annotations[AnnotationOrphanedReason])
			default:
				require.NoError(t, err)
				assert.Equal(t, cm.OwnerReferences, live.OwnerReferences)
				assert.Equal(t, cm.Labels, live.Labels)
			}
		})
	}
}

func TestRemoveOrphanMarkersFromCluster(t *testing.T) {
	ctx := context.Background()
	scheme := runtime.NewScheme()
	require.NoError(t, corev1.AddToScheme(scheme))
	orphan := &unstructured.Unstructured{}
	orphan.SetAPIVersion("v1")
	orphan.SetKind("ConfigMap")
	orphan.SetNamespace("default")
	orphan.SetName("orphan")
	orphan.SetLabels(map[string]string{LabelOrphaned: OrphanedLabelValue, "other": "label"})
	orphan.SetAnnotations(map[string]string{
		AnnotationOrphanedAt: "2025-01-15T10:30:00Z", AnnotationOrphanedReason: "RemovedFromTemplate", "other": "annotation",
	})
	c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(orphan).Build()
	applier := NewApplier(c, scheme)

	removed, err := applier.removeOrphanMarkersFromCluster(ctx, orphan)
	require.NoError(t, err)
	assert.True(t, removed)
	live := orphan.DeepCopy()
	require.NoError(t, c.Get(ctx, client.ObjectKeyFromObject(orphan), live))
	assert.Equal(t, map[string]string{"other": "label"}, live.GetLabels())
	assert.Equal(t, map[string]string{"other": "annotation"}, live.GetAnnotations())

	removed, err = applier.removeOrphanMarkersFromCluster(ctx, live)
	require.NoError(t, err)
	assert.False(t, removed, "nothing to remove")

	require.NoError(t, c.Delete(ctx, live))
	removed, err = applier.removeOrphanMarkersFromCluster(ctx, orphan)
	require.NoError(t, err)
	assert.False(t, removed, "the object is gone")
}

func TestApplyResource_WithoutOwner(t *testing.T) {
	scheme := runtime.NewScheme()
	_ = corev1.AddToScheme(scheme)

	// Pre-create the ConfigMap for fake client compatibility
	existingCM := &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "no-owner",
			Namespace: "default",
		},
	}
	c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(existingCM).Build()
	applier := NewApplier(c, scheme)

	obj := &unstructured.Unstructured{
		Object: map[string]interface{}{
			"apiVersion": "v1",
			"kind":       "ConfigMap",
			"metadata": map[string]interface{}{
				"name":      "no-owner",
				"namespace": "default",
			},
			"data": map[string]interface{}{
				"key": "value",
			},
		},
	}

	ctx := context.Background()
	result, err := applier.ApplyResource(
		ctx,
		obj,
		nil, // No owner
		lynqv1.ConflictPolicyStuck,
		lynqv1.PatchStrategyMerge,
		lynqv1.DeletionPolicyDelete,
		nil,   // No ignoreFields
		false, // forceReapply
	)

	assert.NoError(t, err)
	assert.True(t, result.Changed)

	// Verify resource was updated without owner reference
	cm := &corev1.ConfigMap{}
	err = c.Get(ctx, types.NamespacedName{Name: "no-owner", Namespace: "default"}, cm)
	require.NoError(t, err)
	assert.Empty(t, cm.OwnerReferences)
	assert.Empty(t, cm.Labels) // No tracking labels either
}

// TestApplyResource_ReportsWhetherTheWriteStartedARollout pins StartedRollout, which the
// LynqNode controller uses to tell a rollout it started from a no-op re-apply. Spec changes
// against a live Deployment are covered by the controller's readiness rollout tests and by
// TestStartedRollout.
func TestApplyResource_ReportsWhetherTheWriteStartedARollout(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, corev1.AddToScheme(scheme))
	c := fake.NewClientBuilder().WithScheme(scheme).Build()
	applier := NewApplier(c, scheme)
	desired := func() *unstructured.Unstructured {
		return &unstructured.Unstructured{Object: map[string]interface{}{
			"apiVersion": "v1",
			"kind":       "ConfigMap",
			"metadata":   map[string]interface{}{"name": "rollout-cm", "namespace": "default"},
			"data":       map[string]interface{}{"key": "value"},
		}}
	}
	apply := func(force bool) ApplyResult {
		t.Helper()
		result, err := applier.ApplyResource(context.Background(), desired(), nil, lynqv1.ConflictPolicyStuck,
			lynqv1.PatchStrategyMerge, lynqv1.DeletionPolicyDelete, nil, force)
		require.NoError(t, err)
		return result
	}

	// Creating the resource starts a rollout
	assert.True(t, apply(false).StartedRollout, "creation starts a rollout")

	// A skipped apply writes nothing
	skipped := apply(false)
	require.NotNil(t, skipped.LiveObject)
	assert.NotEmpty(t, skipped.LiveObject.GetResourceVersion())
	skipped.LiveObject = nil
	assert.Equal(t, ApplyResult{Skipped: true}, skipped)

	// A forced re-apply of the same spec leaves the generation where it was
	assert.False(t, apply(true).StartedRollout, "a no-op re-apply does not start a rollout")
}

func TestStartedRollout(t *testing.T) {
	object := func(generation int64, spec map[string]interface{}, annotations map[string]string) *unstructured.Unstructured {
		u := &unstructured.Unstructured{Object: map[string]interface{}{}}
		if spec != nil {
			u.Object["spec"] = spec
		}
		u.SetGeneration(generation)
		u.SetAnnotations(annotations)
		return u
	}
	spec := func(image string) map[string]interface{} {
		return map[string]interface{}{"template": map[string]interface{}{"spec": map[string]interface{}{
			"containers": []interface{}{map[string]interface{}{"name": "app", "image": image}},
		}}}
	}

	tests := []struct {
		name          string
		existedBefore bool
		before, after *unstructured.Unstructured
		want          bool
	}{
		{
			name:          "creating the resource starts a rollout",
			existedBefore: false,
			before:        object(0, nil, nil),
			after:         object(1, spec("nginx:1.27"), nil),
			want:          true,
		},
		{
			name:          "a changed spec starts a rollout",
			existedBefore: true,
			before:        object(2, spec("nginx:1.26"), nil),
			after:         object(3, spec("nginx:1.27"), nil),
			want:          true,
		},
		{
			name:          "re-stamped annotations that moved a Deployment's generation start no rollout",
			existedBefore: true,
			before:        object(2, spec("nginx:1.26"), map[string]string{"lynq.sh/applied-hash": "old"}),
			after:         object(3, spec("nginx:1.26"), map[string]string{"lynq.sh/applied-hash": "new"}),
			want:          false,
		},
		{
			name:          "a generation two past a stale cached read is assumed to be a rollout even with an equal spec",
			existedBefore: true,
			before:        object(2, spec("nginx:1.26"), nil),
			after:         object(4, spec("nginx:1.26"), nil),
			want:          true,
		},
		{
			name:          "a generation jump is not judged when the cached read carries no generation",
			existedBefore: true,
			before:        object(0, spec("nginx:1.26"), nil),
			after:         object(4, spec("nginx:1.26"), nil),
			want:          false,
		},
		{
			name:          "a no-op re-apply starts no rollout",
			existedBefore: true,
			before:        object(2, spec("nginx:1.26"), nil),
			after:         object(2, spec("nginx:1.26"), nil),
			want:          false,
		},
		{
			name:          "a kind without a spec falls back to a moved generation",
			existedBefore: true,
			before:        object(4, nil, nil),
			after:         object(5, nil, nil),
			want:          true,
		},
		{
			name:          "a kind without a spec or a moved generation starts no rollout",
			existedBefore: true,
			before:        object(0, nil, nil),
			after:         object(0, nil, nil),
			want:          false,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, startedRollout(tt.existedBefore, tt.before, tt.after))
		})
	}
}

func TestApplyResource_IgnoredScalePreservesReadinessClock(t *testing.T) {
	ctx := context.Background()
	scheme := runtime.NewScheme()
	c := fake.NewClientBuilder().WithScheme(scheme).Build()
	applier := NewApplier(c, scheme)
	desired := &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "apps/v1",
		"kind":       "Deployment",
		"metadata":   map[string]interface{}{"name": "app", "namespace": "default"},
		"spec": map[string]interface{}{
			"replicas": int64(1),
			"template": map[string]interface{}{"spec": map[string]interface{}{
				"containers": []interface{}{map[string]interface{}{"name": "app", "image": "app:missing"}},
			}},
		},
	}}
	apply := func(ignoreFields []string, force bool) ApplyResult {
		t.Helper()
		result, err := applier.ApplyResource(ctx, desired.DeepCopy(), nil, lynqv1.ConflictPolicyStuck,
			lynqv1.PatchStrategyReplace, lynqv1.DeletionPolicyDelete, ignoreFields, force)
		require.NoError(t, err)
		return result
	}

	ignoreFields := []string{"$.spec.replicas"}
	apply(ignoreFields, false)

	live := desired.DeepCopy()
	key := types.NamespacedName{Namespace: live.GetNamespace(), Name: live.GetName()}
	require.NoError(t, c.Get(ctx, key, live))
	originalHash := live.GetAnnotations()[AnnotationAppliedHash]
	require.NotEmpty(t, originalHash)
	annotations := live.GetAnnotations()
	const originalStart = "2025-01-01T00:00:00Z"
	annotations[AnnotationApplyStartTime] = originalStart
	live.SetAnnotations(annotations)
	require.NoError(t, unstructured.SetNestedField(live.Object, int64(3), "spec", "replicas"))
	require.NoError(t, c.Update(ctx, live))

	assert.True(t, apply(ignoreFields, false).Skipped, "an external scale alone should not trigger an apply")

	require.False(t, apply(ignoreFields, true).Skipped, "the scheduled force-reapply still runs")
	require.NoError(t, c.Get(ctx, key, live))
	assert.Equal(t, originalHash, live.GetAnnotations()[AnnotationAppliedHash])
	assert.Equal(t, originalStart, live.GetAnnotations()[AnnotationApplyStartTime])
	replicas, _, err := unstructured.NestedInt64(live.Object, "spec", "replicas")
	require.NoError(t, err)
	assert.Equal(t, int64(3), replicas)

	require.False(t, apply(nil, false).Skipped, "removing the ignore rule resumes replica management")
	require.NoError(t, c.Get(ctx, key, live))
	replicas, _, err = unstructured.NestedInt64(live.Object, "spec", "replicas")
	require.NoError(t, err)
	assert.Equal(t, int64(1), replicas)
}
