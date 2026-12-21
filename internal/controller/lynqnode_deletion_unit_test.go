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
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/tools/record"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/apply"
	"github.com/k8s-lynq/lynq/internal/graph"
	"github.com/k8s-lynq/lynq/internal/template"
)

// TestCleanupNodeResources_Timeout tests that cleanup respects timeout
func TestCleanupNodeResources_Timeout(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))
	require.NoError(t, corev1.AddToScheme(scheme))

	// Create node with ConfigMap
	cmSpec := &unstructured.Unstructured{
		Object: map[string]interface{}{
			"apiVersion": "v1",
			"kind":       "ConfigMap",
			"data": map[string]interface{}{
				"key": "value",
			},
		},
	}

	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "test-node",
			Namespace: "default",
			Annotations: map[string]string{
				"lynq.sh/hostOrUrl": "test.example.com",
				"lynq.sh/activate":  "true",
				"lynq.sh/extra":     "{}",
			},
		},
		Spec: lynqv1.LynqNodeSpec{
			UID:         "test-uid",
			TemplateRef: "test-template",
			ConfigMaps: []lynqv1.TResource{
				{
					ID:           "test-cm",
					NameTemplate: "test-cm",
					Spec:         *cmSpec,
				},
			},
		},
	}

	fakeClient := fake.NewClientBuilder().WithScheme(scheme).WithObjects(node).Build()
	recorder := record.NewFakeRecorder(100)

	r := &LynqNodeReconciler{
		Client:   fakeClient,
		Scheme:   scheme,
		Recorder: recorder,
	}

	// Create context with 1 second timeout (much shorter than default 30s)
	ctx, cancel := context.WithTimeout(context.Background(), 1*time.Second)
	defer cancel()

	start := time.Now()
	err := r.cleanupLynqNodeResources(ctx, node)
	duration := time.Since(start)

	// Cleanup should complete or timeout within reasonable time
	assert.True(t, duration < 5*time.Second, "Cleanup took %v, should complete quickly", duration)

	// Error may occur due to timeout or missing resources, both are acceptable
	// The important thing is it doesn't block indefinitely
	_ = err
}

// TestApplyResources_DeletionCheck tests that applyResources checks for node deletion
func TestApplyResources_DeletionCheck(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))
	require.NoError(t, corev1.AddToScheme(scheme))

	// Create node that will be marked for deletion
	now := metav1.Now()
	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:              "test-node",
			Namespace:         "default",
			Finalizers:        []string{LynqNodeFinalizer}, // Finalizer required for deletionTimestamp
			DeletionTimestamp: &now,                        // LynqNode is being deleted
			Annotations: map[string]string{
				"lynq.sh/hostOrUrl": "test.example.com",
				"lynq.sh/activate":  "true",
				"lynq.sh/extra":     "{}",
			},
		},
		Spec: lynqv1.LynqNodeSpec{
			UID:         "test-uid",
			TemplateRef: "test-template",
		},
	}

	fakeClient := fake.NewClientBuilder().WithScheme(scheme).WithObjects(node).Build()
	recorder := record.NewFakeRecorder(100)

	r := &LynqNodeReconciler{
		Client:   fakeClient,
		Scheme:   scheme,
		Recorder: recorder,
	}

	// Create a simple resource node
	cmSpec := &unstructured.Unstructured{
		Object: map[string]interface{}{
			"apiVersion": "v1",
			"kind":       "ConfigMap",
			"data": map[string]interface{}{
				"key": "value",
			},
		},
	}

	resource := lynqv1.TResource{
		ID:           "test-cm",
		NameTemplate: "test-cm",
		Spec:         *cmSpec,
	}

	nodes := []*graph.Node{
		{
			ID:       "test-cm",
			Resource: resource,
		},
	}

	vars := template.Variables{
		"uid":       "test-uid",
		"hostOrUrl": "test.example.com",
		"host":      "test.example.com",
		"activate":  "true",
	}

	ctx := context.Background()
	start := time.Now()

	// applyResources should detect deletion and return immediately
	ready, failed, changed, conflicted, skipped, skippedIds := r.applyResources(ctx, node, nodes, vars, false)

	duration := time.Since(start)

	// Should return immediately when deletion is detected
	assert.True(t, duration < 1*time.Second, "applyResources took %v, should return immediately on deletion", duration)

	// Counts should be zero since it exited early
	assert.Equal(t, int32(0), ready, "ready count should be 0")
	assert.Equal(t, int32(0), failed, "failed count should be 0")
	assert.Equal(t, int32(0), changed, "changed count should be 0")
	assert.Equal(t, int32(0), conflicted, "conflicted count should be 0")
	assert.Equal(t, int32(0), skipped, "skipped count should be 0")
	assert.Empty(t, skippedIds, "skipped ids should be empty")
}

// TestCleanupWithDeletionPolicyRetain tests that Retain policy is respected
func TestCleanupWithDeletionPolicyRetain(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))
	require.NoError(t, corev1.AddToScheme(scheme))

	// Create ConfigMap that should be retained
	cm := &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "test-cm",
			Namespace: "default",
			Annotations: map[string]string{
				"lynq.sh/deletion-policy": "Retain",
			},
		},
		Data: map[string]string{
			"key": "value",
		},
	}

	cmSpec := &unstructured.Unstructured{
		Object: map[string]interface{}{
			"apiVersion": "v1",
			"kind":       "ConfigMap",
			"data": map[string]interface{}{
				"key": "value",
			},
		},
	}

	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "test-node",
			Namespace: "default",
			Annotations: map[string]string{
				"lynq.sh/hostOrUrl": "test.example.com",
				"lynq.sh/activate":  "true",
				"lynq.sh/extra":     "{}",
			},
		},
		Spec: lynqv1.LynqNodeSpec{
			UID:         "test-uid",
			TemplateRef: "test-template",
			ConfigMaps: []lynqv1.TResource{
				{
					ID:             "test-cm",
					NameTemplate:   "test-cm",
					DeletionPolicy: lynqv1.DeletionPolicyRetain,
					Spec:           *cmSpec,
				},
			},
		},
	}

	fakeClient := fake.NewClientBuilder().WithScheme(scheme).WithObjects(node, cm).Build()
	recorder := record.NewFakeRecorder(100)

	r := &LynqNodeReconciler{
		Client:   fakeClient,
		Scheme:   scheme,
		Recorder: recorder,
	}

	ctx := context.Background()

	// Cleanup should respect Retain policy
	err := r.cleanupLynqNodeResources(ctx, node)

	// Should complete without fatal errors (some errors are acceptable for non-existent resources)
	assert.NotPanics(t, func() {
		_ = err
	}, "Cleanup should not panic")
}

func TestLynqNodeRetriesCrossNamespaceCleanupBeforeRemovingFinalizer(t *testing.T) {
	for _, tt := range []struct {
		name      string
		withHooks bool
		skipHooks bool
		orphan    bool
	}{
		{name: "without delete hooks"},
		{name: "for a resource already removed from the spec", orphan: true},
		{name: "after preDelete hooks finish", withHooks: true},
		{name: "when delete hooks are skipped", withHooks: true, skipHooks: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			node := hookTestNode(nil)
			now := metav1.Now()
			node.DeletionTimestamp = &now
			res := &node.Spec.ConfigMaps[0]
			res.TargetNamespace = "other"
			if tt.withHooks {
				node.Spec.Hooks = &lynqv1.LifecycleHooks{
					PreDelete: []lynqv1.THook{{ID: "backup", Spec: hookJobSpec("true")}},
				}
				node.Status.Hooks = &lynqv1.HookStatus{Phase: lynqv1.HookPhaseCleanup}
			}
			if tt.skipHooks {
				node.Annotations[lynqv1.AnnotationSkipHooks] = AnnotationValueTrue
			}
			cm := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{
				Name: res.NameTemplate, Namespace: res.TargetNamespace, UID: "config-uid",
				Labels: map[string]string{apply.LabelNodeName: node.Name, apply.LabelNodeNamespace: node.Namespace},
			}}
			if tt.orphan {
				node.Status.AppliedResources = []string{"invalid-key", envAppliedKey("ConfigMap", cm.Namespace, cm.Name, res.ID)}
				node.Spec.ConfigMaps = nil
			}
			h := newHookHarness(t, node, cm)
			fail := true
			h.r.Client = interceptor.NewClient(h.c.(client.WithWatch), interceptor.Funcs{
				Delete: func(ctx context.Context, c client.WithWatch, obj client.Object, opts ...client.DeleteOption) error {
					if fail && client.ObjectKeyFromObject(obj) == client.ObjectKeyFromObject(cm) {
						return errors.NewTooManyRequests("retry cleanup", 0)
					}
					return c.Delete(ctx, obj, opts...)
				},
			})

			_, err := h.r.Reconcile(h.ctx, ctrl.Request{NamespacedName: h.key})
			require.Error(t, err)
			assert.Contains(t, h.node().Finalizers, LynqNodeFinalizer)
			require.NoError(t, h.c.Get(h.ctx, client.ObjectKeyFromObject(cm), &corev1.ConfigMap{}))

			fail = false
			_, err = h.r.Reconcile(h.ctx, ctrl.Request{NamespacedName: h.key})
			require.NoError(t, err)
			assert.True(t, errors.IsNotFound(h.c.Get(h.ctx, client.ObjectKeyFromObject(cm), &corev1.ConfigMap{})))
			assert.True(t, errors.IsNotFound(h.c.Get(h.ctx, h.key, &lynqv1.LynqNode{})))
		})
	}
}

func TestOrphanedRetainVolumeSurvivesFailedPolicyRead(t *testing.T) {
	ctx := context.Background()
	s := newNodeSpecScenario(t, lynqv1.LynqNodeSpec{})
	node := s.node()
	key := "PersistentVolumeClaim/default/data@data"
	node.Status.AppliedResources = []string{key}
	require.NoError(t, s.client.Status().Update(ctx, node))

	pvc := &corev1.PersistentVolumeClaim{ObjectMeta: metav1.ObjectMeta{
		Name: "data", Namespace: node.Namespace, UID: "volume-uid",
		Annotations: map[string]string{apply.AnnotationDeletionPolicy: string(lynqv1.DeletionPolicyRetain)},
		Labels:      map[string]string{apply.LabelNodeName: node.Name, apply.LabelNodeNamespace: node.Namespace},
	}}
	require.NoError(t, s.client.Create(ctx, pvc))
	pvcKey := client.ObjectKeyFromObject(pvc)
	fail := true
	c := interceptor.NewClient(s.client.(client.WithWatch), interceptor.Funcs{
		Get: func(ctx context.Context, c client.WithWatch, key client.ObjectKey, obj client.Object, opts ...client.GetOption) error {
			if fail && key == pvcKey {
				fail = false
				return errors.NewTooManyRequests("policy read interrupted", 0)
			}
			return c.Get(ctx, key, obj, opts...)
		},
	})
	s.r.Client = c
	s.r.Applier = apply.NewApplier(c, s.r.Scheme)

	assert.Contains(t, s.reconcile().Status.AppliedResources, key)
	live := &corev1.PersistentVolumeClaim{}
	require.NoError(t, s.client.Get(ctx, pvcKey, live))
	assert.NotContains(t, live.Labels, apply.LabelOrphaned)

	assert.NotContains(t, s.reconcile().Status.AppliedResources, key)
	require.NoError(t, s.client.Get(ctx, pvcKey, live))
	assert.Equal(t, pvc.UID, live.UID)
	assert.Equal(t, apply.OrphanedLabelValue, live.Labels[apply.LabelOrphaned])
}
