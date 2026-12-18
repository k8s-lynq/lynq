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

	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/tools/record"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/metrics"
	"github.com/k8s-lynq/lynq/internal/status"
	"github.com/k8s-lynq/lynq/internal/template"
)

func TestReconcile_DeletionClearsRenderCacheAndMetrics(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))
	node := &lynqv1.LynqNode{ObjectMeta: metav1.ObjectMeta{
		Name: "deleted-node", Namespace: "cleanup-test", Finalizers: []string{LynqNodeFinalizer},
	}}
	c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(node).WithStatusSubresource(node).Build()
	statusManager := status.NewManager(c, status.WithFlushInterval(time.Hour))
	t.Cleanup(statusManager.Stop)
	r := &LynqNodeReconciler{Client: c, Recorder: record.NewFakeRecorder(10), StatusManager: statusManager}
	key := client.ObjectKeyFromObject(node)
	resource := lynqv1.TResource{
		ID: "config", NameTemplate: "config",
		Spec: unstructured.Unstructured{Object: map[string]any{"apiVersion": "v1", "kind": "ConfigMap"}},
	}
	_, err := r.renderResourceCached(t.Context(), template.NewEngine(), resource, nil, node)
	require.NoError(t, err)
	_, cached := r.renderCache.Load(key)
	require.True(t, cached)

	registry := prometheus.NewRegistry()
	registry.MustRegister(
		metrics.LynqNodeResourcesReady, metrics.LynqNodeResourcesDesired, metrics.LynqNodeResourcesFailed,
		metrics.LynqNodeResourcesConflicted, metrics.LynqNodeConditionStatus, metrics.LynqNodeDegradedStatus,
		metrics.LynqNodeConflictsTotal, metrics.LynqNodeHookFailed, metrics.LynqNodeHookRunning,
		metrics.LynqNodeHookStartedTimestamp, metrics.LynqNodeHookAttempt,
	)
	familiesFor := func(namespace string) []string {
		families, err := registry.Gather()
		require.NoError(t, err)
		var names []string
		for _, family := range families {
			for _, sample := range family.Metric {
				var nodeName, nodeNamespace string
				for _, label := range sample.Label {
					switch label.GetName() {
					case "lynqnode":
						nodeName = label.GetValue()
					case "namespace":
						nodeNamespace = label.GetValue()
					}
				}
				if nodeName == key.Name && nodeNamespace == namespace {
					names = append(names, family.GetName())
					break
				}
			}
		}
		return names
	}
	conditions := []metav1.Condition{{Type: ConditionTypeReady, Status: metav1.ConditionFalse}}
	status.NewManager(c, status.WithSyncMode()).PublishMetrics(node, 0, 0, 1, 1, conditions, true, "ResourceConflicts")
	metrics.LynqNodeConflictsTotal.WithLabelValues(key.Name, key.Namespace, "ConfigMap", "Stuck").Inc()
	metrics.LynqNodeHookFailed.WithLabelValues(key.Name, key.Namespace, "preDelete", "cleanup").Set(1)
	metrics.LynqNodeHookRunning.WithLabelValues(key.Name, key.Namespace, "preDelete", "cleanup").Set(1)
	metrics.LynqNodeHookStartedTimestamp.WithLabelValues(key.Name, key.Namespace, "preDelete", "cleanup").Set(1)
	metrics.LynqNodeHookAttempt.WithLabelValues(key.Name, key.Namespace, "preDelete", "cleanup").Set(1)
	metrics.LynqNodeResourcesReady.WithLabelValues(key.Name, "other-namespace").Set(1)
	t.Cleanup(func() {
		metrics.ForgetNode(key.Name, key.Namespace)
		metrics.ForgetNode(key.Name, "other-namespace")
	})
	require.Len(t, familiesFor(key.Namespace), 11)

	statusManager.PublishMetrics(node, 0, 0, 1, 1, conditions, true, "ResourceConflicts")
	require.NoError(t, c.Delete(t.Context(), node))
	_, err = r.Reconcile(t.Context(), ctrl.Request{NamespacedName: key})
	require.NoError(t, err)
	require.True(t, errors.IsNotFound(c.Get(t.Context(), key, &lynqv1.LynqNode{})))
	require.NoError(t, c.Create(t.Context(), &lynqv1.LynqNode{ObjectMeta: metav1.ObjectMeta{
		Name: key.Name, Namespace: key.Namespace,
	}}))
	statusManager.Stop()

	_, cached = r.renderCache.Load(key)
	require.False(t, cached)
	require.Empty(t, familiesFor(key.Namespace))
	require.Equal(t, []string{"lynqnode_resources_ready"}, familiesFor("other-namespace"))
}

// TestReconcile_NodeNotFound tests that Reconcile handles missing LynqNode gracefully
func TestReconcile_NodeNotFound(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))

	fakeClient := fake.NewClientBuilder().WithScheme(scheme).Build()
	recorder := record.NewFakeRecorder(100)

	r := &LynqNodeReconciler{
		Client:        fakeClient,
		Scheme:        scheme,
		Recorder:      recorder,
		StatusManager: status.NewManager(fakeClient, status.WithSyncMode()),
	}

	req := ctrl.Request{
		NamespacedName: types.NamespacedName{
			Name:      "nonexistent-node",
			Namespace: "default",
		},
	}

	ctx := context.Background()
	result, err := r.Reconcile(ctx, req)

	// Should not return error for NotFound
	assert.NoError(t, err)
	assert.Equal(t, ctrl.Result{}, result)
}

// TestReconcile_NodeWithFinalizer tests finalizer handling
func TestReconcile_NodeWithFinalizer(t *testing.T) {
	tests := []struct {
		name                 string
		node                 *lynqv1.LynqNode
		hasDeletionTimestamp bool
		hasFinalizer         bool
		wantRequeue          bool
	}{
		{
			name: "node without finalizer gets finalizer added",
			node: &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Name:      "test-node",
					Namespace: "default",
					Annotations: map[string]string{
						"lynq.sh/hostOrUrl": "https://example.com",
						"lynq.sh/activate":  "true",
					},
				},
				Spec: lynqv1.LynqNodeSpec{
					UID:         "test-uid",
					TemplateRef: "test-template",
				},
			},
			hasDeletionTimestamp: false,
			hasFinalizer:         false,
			wantRequeue:          false,
		},
		{
			name: "node with finalizer but no deletion timestamp",
			node: &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Name:       "test-node",
					Namespace:  "default",
					Finalizers: []string{LynqNodeFinalizer},
					Annotations: map[string]string{
						"lynq.sh/hostOrUrl": "https://example.com",
						"lynq.sh/activate":  "true",
					},
				},
				Spec: lynqv1.LynqNodeSpec{
					UID:         "test-uid",
					TemplateRef: "test-template",
				},
			},
			hasDeletionTimestamp: false,
			hasFinalizer:         true,
			wantRequeue:          false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			scheme := runtime.NewScheme()
			require.NoError(t, lynqv1.AddToScheme(scheme))
			require.NoError(t, corev1.AddToScheme(scheme))

			fakeClient := fake.NewClientBuilder().
				WithScheme(scheme).
				WithObjects(tt.node).
				WithStatusSubresource(tt.node).
				Build()

			recorder := record.NewFakeRecorder(100)

			r := &LynqNodeReconciler{
				Client:        fakeClient,
				Scheme:        scheme,
				Recorder:      recorder,
				StatusManager: status.NewManager(fakeClient, status.WithSyncMode()),
			}

			req := ctrl.Request{
				NamespacedName: types.NamespacedName{
					Name:      tt.node.Name,
					Namespace: tt.node.Namespace,
				},
			}

			ctx := context.Background()
			result, err := r.Reconcile(ctx, req)

			// Should complete without error
			assert.NoError(t, err)

			if tt.wantRequeue {
				assert.True(t, result.RequeueAfter > 0)
			}

			// Verify finalizer was added if it wasn't present
			updatedLynqNode := &lynqv1.LynqNode{}
			err = fakeClient.Get(ctx, req.NamespacedName, updatedLynqNode)
			require.NoError(t, err)

			if !tt.hasFinalizer && !tt.hasDeletionTimestamp {
				// Finalizer should have been added
				assert.Contains(t, updatedLynqNode.Finalizers, LynqNodeFinalizer)
			}
		})
	}
}

// TestRenderResource tests resource rendering
func TestRenderResource(t *testing.T) {
	tests := []struct {
		name      string
		resource  lynqv1.TResource
		node      *lynqv1.LynqNode
		wantErr   bool
		checkName string
		checkNS   string
	}{
		{
			name: "basic deployment resource",
			resource: lynqv1.TResource{
				ID:           "deploy-1",
				NameTemplate: "test-deployment",
				Spec: unstructured.Unstructured{
					Object: map[string]interface{}{
						"apiVersion": "apps/v1",
						"kind":       "Deployment",
						"spec": map[string]interface{}{
							"replicas": int64(1),
						},
					},
				},
			},
			node: &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Name:      "test-node",
					Namespace: "default",
				},
				Spec: lynqv1.LynqNodeSpec{
					UID: "test-uid",
				},
			},
			wantErr:   false,
			checkName: "test-deployment",
			checkNS:   "default",
		},
		{
			name: "cross-namespace resource with tracking labels",
			resource: lynqv1.TResource{
				ID:              "svc-1",
				NameTemplate:    "test-service",
				TargetNamespace: "other-namespace",
				Spec: unstructured.Unstructured{
					Object: map[string]interface{}{
						"apiVersion": "v1",
						"kind":       "Service",
					},
				},
			},
			node: &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Name:      "test-node",
					Namespace: "default",
				},
				Spec: lynqv1.LynqNodeSpec{
					UID: "test-uid",
				},
			},
			wantErr:   false,
			checkName: "test-service",
			checkNS:   "other-namespace",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			scheme := runtime.NewScheme()
			r := &LynqNodeReconciler{
				Client: fake.NewClientBuilder().WithScheme(scheme).Build(),
				Scheme: scheme,
			}

			ctx := context.Background()
			vars, err := r.buildTemplateVariablesFromAnnotations(tt.node)
			require.NoError(t, err)

			engine := template.NewEngine()
			obj, err := r.renderResource(ctx, engine, tt.resource, vars, tt.node)

			if tt.wantErr {
				assert.Error(t, err)
				return
			}

			require.NoError(t, err)
			require.NotNil(t, obj)
			assert.Equal(t, tt.checkName, obj.GetName())
			assert.Equal(t, tt.checkNS, obj.GetNamespace())

			// Check cross-namespace tracking labels
			if tt.resource.TargetNamespace != "" && tt.resource.TargetNamespace != tt.node.Namespace {
				labels := obj.GetLabels()
				assert.Equal(t, tt.node.Name, labels["lynq.sh/node"])
				assert.Equal(t, tt.node.Namespace, labels["lynq.sh/node-namespace"])
			}
		})
	}
}

// TestCleanupNodeResources tests resource cleanup with different deletion policies
func TestCleanupNodeResources(t *testing.T) {
	tests := []struct {
		name             string
		node             *lynqv1.LynqNode
		appliedResources []string
		wantErr          bool
	}{
		{
			name: "no resources to clean up",
			node: &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Name:      "test-node",
					Namespace: "default",
				},
				Status: lynqv1.LynqNodeStatus{
					AppliedResources: []string{},
				},
			},
			wantErr: false,
		},
		{
			name: "clean up resources",
			node: &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Name:      "test-node",
					Namespace: "default",
				},
				Status: lynqv1.LynqNodeStatus{
					AppliedResources: []string{
						"ConfigMap/default/test-cm@cm1",
						"Service/default/test-svc@svc1",
					},
				},
			},
			wantErr: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			scheme := runtime.NewScheme()
			require.NoError(t, lynqv1.AddToScheme(scheme))
			require.NoError(t, corev1.AddToScheme(scheme))

			// Create some resources that match the appliedResources
			var objects []client.Object
			for _, key := range tt.node.Status.AppliedResources {
				parsed, err := parseResourceKey(key)
				kind, namespace, name := parsed.kind, parsed.namespace, parsed.name
				require.NoError(t, err)

				switch kind {
				case resourceKindConfigMap:
					cm := &corev1.ConfigMap{
						ObjectMeta: metav1.ObjectMeta{
							Name:      name,
							Namespace: namespace,
						},
					}
					objects = append(objects, cm)
				case "Service":
					svc := &corev1.Service{
						ObjectMeta: metav1.ObjectMeta{
							Name:      name,
							Namespace: namespace,
						},
						Spec: corev1.ServiceSpec{
							Ports: []corev1.ServicePort{
								{Port: 80},
							},
						},
					}
					objects = append(objects, svc)
				}
			}

			fakeClient := fake.NewClientBuilder().
				WithScheme(scheme).
				WithObjects(objects...).
				Build()

			recorder := record.NewFakeRecorder(100)

			r := &LynqNodeReconciler{
				Client:   fakeClient,
				Scheme:   scheme,
				Recorder: recorder,
			}

			ctx := context.Background()
			err := r.cleanupLynqNodeResources(ctx, tt.node)

			if tt.wantErr {
				assert.Error(t, err)
			} else {
				assert.NoError(t, err)
			}
		})
	}
}
