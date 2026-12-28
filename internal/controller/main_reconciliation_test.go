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
	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/tools/record"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
)

// TestLynqFormValidation tests LynqForm controller validation
func TestLynqFormValidation(t *testing.T) {
	t.Run("validate registry exists", func(t *testing.T) {
		ctx := context.Background()
		scheme := setupTestScheme(t)

		// Create registry
		registry := &lynqv1.LynqHub{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "test-registry",
				Namespace: "default",
			},
		}

		// Create template referencing the registry
		template := &lynqv1.LynqForm{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "test-template",
				Namespace: "default",
			},
			Spec: lynqv1.LynqFormSpec{
				HubID: "test-registry",
			},
		}

		fakeClient := fake.NewClientBuilder().
			WithScheme(scheme).
			WithIndex(&lynqv1.LynqNode{}, nodeTemplateRefField, nodeTemplateRefIndex).
			WithObjects(registry, template).
			WithStatusSubresource(template).
			Build()

		recorder := record.NewFakeRecorder(100)

		r := &LynqFormReconciler{
			Client:   fakeClient,
			Scheme:   scheme,
			Recorder: recorder,
		}

		req := ctrl.Request{
			NamespacedName: types.NamespacedName{
				Name:      template.Name,
				Namespace: template.Namespace,
			},
		}

		// Reconcile
		_, err := r.Reconcile(ctx, req)
		require.NoError(t, err)

		// Verify the template is valid
		updatedTemplate := &lynqv1.LynqForm{}
		err = fakeClient.Get(ctx, req.NamespacedName, updatedTemplate)
		require.NoError(t, err)

		assert.True(t, meta.IsStatusConditionTrue(updatedTemplate.Status.Conditions, ConditionTypeValid))
	})

	t.Run("detect duplicate resource IDs", func(t *testing.T) {
		ctx := context.Background()
		scheme := setupTestScheme(t)

		registry := &lynqv1.LynqHub{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "test-registry",
				Namespace: "default",
			},
		}

		// Template with duplicate IDs
		template := &lynqv1.LynqForm{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "dup-template",
				Namespace: "default",
			},
			Spec: lynqv1.LynqFormSpec{
				HubID: "test-registry",
				ConfigMaps: []lynqv1.TResource{
					{
						ID: "resource-1",
						Spec: unstructured.Unstructured{
							Object: map[string]interface{}{
								"apiVersion": "v1",
								"kind":       "ConfigMap",
							},
						},
					},
				},
				Secrets: []lynqv1.TResource{
					{
						ID: "resource-1", // Duplicate!
						Spec: unstructured.Unstructured{
							Object: map[string]interface{}{
								"apiVersion": "v1",
								"kind":       "Secret",
							},
						},
					},
				},
			},
		}

		fakeClient := fake.NewClientBuilder().
			WithScheme(scheme).
			WithIndex(&lynqv1.LynqNode{}, nodeTemplateRefField, nodeTemplateRefIndex).
			WithObjects(registry, template).
			WithStatusSubresource(template).
			Build()

		recorder := record.NewFakeRecorder(100)

		r := &LynqFormReconciler{
			Client:   fakeClient,
			Scheme:   scheme,
			Recorder: recorder,
		}

		req := ctrl.Request{
			NamespacedName: types.NamespacedName{
				Name:      template.Name,
				Namespace: template.Namespace,
			},
		}

		// Reconcile
		_, err := r.Reconcile(ctx, req)
		require.NoError(t, err)

		// Verify template is marked as degraded
		updatedTemplate := &lynqv1.LynqForm{}
		err = fakeClient.Get(ctx, req.NamespacedName, updatedTemplate)
		require.NoError(t, err)

		// Should have Valid condition set to False
		var validCondition *metav1.Condition
		for i := range updatedTemplate.Status.Conditions {
			if updatedTemplate.Status.Conditions[i].Type == ConditionTypeValid {
				validCondition = &updatedTemplate.Status.Conditions[i]
				break
			}
		}

		if assert.NotNil(t, validCondition, "Should have Valid condition") {
			assert.Equal(t, metav1.ConditionFalse, validCondition.Status, "Valid condition should be False when validation fails")
			assert.Contains(t, validCondition.Message, "duplicate")
		}
	})
}

// TestLynqHubReconciliation tests LynqHub controller reconciliation
func TestLynqHubReconciliation(t *testing.T) {
	t.Run("LynqHub controller - finalizer handling", func(t *testing.T) {
		ctx := context.Background()
		scheme := setupTestScheme(t)

		// Create a LynqHub without finalizer
		registry := &lynqv1.LynqHub{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "test-registry",
				Namespace: "default",
			},
			Spec: lynqv1.LynqHubSpec{
				Source: lynqv1.DataSource{
					MySQL: &lynqv1.MySQLSource{
						Host:     "localhost",
						Port:     3306,
						Database: "test",
						Username: "root",
						PasswordRef: &lynqv1.SecretRef{
							Name: "mysql-secret",
							Key:  "password",
						},
					},
					SyncInterval: "30s",
				},
				ValueMappings: lynqv1.ValueMappings{
					UID:       "node_id",
					HostOrURL: "domain",
					Activate:  "is_active",
				},
			},
		}

		// Create the password secret
		secret := &corev1.Secret{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "mysql-secret",
				Namespace: "default",
			},
			Data: map[string][]byte{
				"password": []byte("testpassword"),
			},
		}

		fakeClient := fake.NewClientBuilder().
			WithScheme(scheme).
			WithObjects(registry, secret).
			WithStatusSubresource(registry).
			Build()

		recorder := record.NewFakeRecorder(100)

		r := &LynqHubReconciler{
			Client:   fakeClient,
			Scheme:   scheme,
			Recorder: recorder,
		}

		req := ctrl.Request{
			NamespacedName: types.NamespacedName{
				Name:      registry.Name,
				Namespace: registry.Namespace,
			},
		}

		// First reconciliation - should add finalizer
		_, err := r.Reconcile(ctx, req)
		require.NoError(t, err)

		// Verify finalizer was added
		updatedRegistry := &lynqv1.LynqHub{}
		err = fakeClient.Get(ctx, req.NamespacedName, updatedRegistry)
		require.NoError(t, err)
		assert.Contains(t, updatedRegistry.Finalizers, FinalizerLynqHub, "Finalizer should be added")

		t.Log("LynqHub finalizer handling verified")
	})
}

// Helper function to setup test scheme
func setupTestScheme(t *testing.T) *runtime.Scheme {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))
	require.NoError(t, corev1.AddToScheme(scheme))
	require.NoError(t, appsv1.AddToScheme(scheme))
	return scheme
}
