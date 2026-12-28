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

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/client-go/tools/record"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/apply"
	"github.com/k8s-lynq/lynq/internal/status"
)

// A resource with creationPolicy Once that a deleted LynqNode left behind is never written again, so
// it keeps its orphan markers when the LynqNode comes back. With WhenNeeded they are removed
// (lynqnode_lifecycle_envtest_test.go).
func TestCreationPolicyOnce_WithRetain_NoReAdoption(t *testing.T) {
	ctx := context.Background()
	scheme := setupTestScheme(t)

	// Given a ConfigMap created once, then orphaned
	orphan := &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "test-config",
			Namespace: "default",
			Labels:    map[string]string{apply.LabelOrphaned: apply.OrphanedLabelValue},
			Annotations: map[string]string{
				AnnotationCreatedOnce:          AnnotationValueTrue,
				apply.AnnotationOrphanedAt:     "2025-01-15T10:30:00Z",
				apply.AnnotationOrphanedReason: "LynqNodeDeleted",
				apply.AnnotationDeletionPolicy: string(lynqv1.DeletionPolicyRetain),
			},
		},
		Data: map[string]string{"key": "original"},
	}
	// The finalizer is set: the reconcile that adds it applies nothing.
	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name: "test-node", Namespace: "default", UID: "test-uid", Finalizers: []string{LynqNodeFinalizer},
		},
		Spec: lynqv1.LynqNodeSpec{
			UID:         "test-uid",
			TemplateRef: "test-template",
			ConfigMaps: []lynqv1.TResource{{
				ID:             "config",
				NameTemplate:   orphan.Name,
				CreationPolicy: lynqv1.CreationPolicyOnce,
				DeletionPolicy: lynqv1.DeletionPolicyRetain,
				Spec: unstructured.Unstructured{Object: map[string]interface{}{
					"apiVersion": "v1", "kind": "ConfigMap", "data": map[string]interface{}{"key": "changed"},
				}},
			}},
		},
	}
	c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(orphan, node).WithStatusSubresource(node).Build()
	r := &LynqNodeReconciler{
		Client: c, Scheme: scheme, Recorder: record.NewFakeRecorder(100),
		StatusManager: status.NewManager(c, status.WithSyncMode()),
	}

	// When the LynqNode is reconciled
	_, err := r.Reconcile(ctx, ctrl.Request{NamespacedName: client.ObjectKeyFromObject(node)})
	require.NoError(t, err)

	// Then the ConfigMap is untouched, and counts as ready
	live := &corev1.ConfigMap{}
	require.NoError(t, c.Get(ctx, client.ObjectKeyFromObject(orphan), live))
	assert.Equal(t, orphan.Labels, live.Labels)
	assert.Equal(t, orphan.Annotations, live.Annotations)
	assert.Equal(t, orphan.Data, live.Data)
	require.NoError(t, c.Get(ctx, client.ObjectKeyFromObject(node), node))
	assert.Equal(t, int32(1), node.Status.ReadyResources)
}
