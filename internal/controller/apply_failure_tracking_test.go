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
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
)

// TestRegression_ReapplyFailureOutlivesSkippedApplies reproduces what was seen on kind (Lynq 1.1.23):
// after a `kubectl patch` took over a field, the periodic force-reapply conflicted and emitted
// ResourceConflict, but the next reconcile skipped the apply (the applied-hash still matched) and
// published the node as Conflicted=False, Degraded=False. The drift then stayed with no condition,
// metric or alert. A resource whose last apply failed must be applied again on the next reconcile
// (not skipped), so the failure stays visible while it lasts and clears as soon as it is resolved.
func TestRegression_ReapplyFailureOutlivesSkippedApplies(t *testing.T) {
	scheme := makeBottleneckScheme(t)
	node := makeTestNode("test-node", "default")
	resource := lynqv1.TResource{
		ID:             "cm",
		NameTemplate:   "drift-cm",
		ConflictPolicy: lynqv1.ConflictPolicyStuck,
		PatchStrategy:  lynqv1.PatchStrategyApply,
		Spec: unstructured.Unstructured{Object: map[string]interface{}{
			"apiVersion": "v1",
			"kind":       "ConfigMap",
			"metadata":   map[string]interface{}{"name": "drift-cm", "namespace": "default"},
			"data":       map[string]interface{}{"replicas": "1"},
		}},
	}
	sortedNodes, err := buildSingleNodeGraph(resource)
	require.NoError(t, err)

	// While set, the API server answers an apply of the ConfigMap with a field-manager conflict,
	// as it does once `kubectl patch` owns a field Lynq applies.
	conflicting := false
	applies := 0 // apply patches attempted
	c := fake.NewClientBuilder().
		WithScheme(scheme).
		WithObjects(node).
		WithInterceptorFuncs(interceptor.Funcs{
			Patch: func(ctx context.Context, c client.WithWatch, obj client.Object, patch client.Patch, opts ...client.PatchOption) error {
				if patch.Type() != types.ApplyPatchType {
					return c.Patch(ctx, obj, patch, opts...)
				}
				applies++
				if conflicting {
					return apierrors.NewConflict(schema.GroupResource{Resource: "configmaps"}, obj.GetName(),
						assert.AnError)
				}
				// This fake client cannot server-side apply: store the applied object as is.
				live := &unstructured.Unstructured{}
				live.SetGroupVersionKind(obj.GetObjectKind().GroupVersionKind())
				if err := c.Get(ctx, client.ObjectKeyFromObject(obj), live); apierrors.IsNotFound(err) {
					return c.Create(ctx, obj)
				} else if err != nil {
					return err
				}
				obj.SetResourceVersion(live.GetResourceVersion())
				return c.Update(ctx, obj)
			},
		}).
		Build()
	r := makeReconcilerForClient(scheme, c)
	ctx := context.Background()

	counts := func(force bool) (failed, conflicted int32) {
		_, failed, _, conflicted, _, _ = r.applyResources(ctx, node, sortedNodes, defaultVars(), force)
		return failed, conflicted
	}

	failed, conflicted := counts(false)
	require.Equal(t, int32(0), failed, "created cleanly")
	require.Equal(t, int32(0), conflicted)

	conflicting = true
	failed, conflicted = counts(true)
	require.Equal(t, int32(1), conflicted, "the force-reapply conflicts")
	require.Equal(t, int32(1), failed)

	applies = 0
	failed, conflicted = counts(false)
	assert.Equal(t, 1, applies, "the next reconcile applies again instead of skipping on the matching hash")
	assert.Equal(t, int32(1), conflicted, "the conflict still stands")
	assert.Equal(t, int32(1), failed)

	_, statusFailed, statusConflicted := r.checkResourcesReadiness(ctx, node, []lynqv1.TResource{resource}, defaultVars())
	assert.Equal(t, int32(1), statusConflicted, "the status-only path reports it between applies")
	assert.Equal(t, int32(1), statusFailed)

	// Resolved (the field given back, or conflictPolicy: Force): the next reconcile's retry
	// clears it, with no wait for the next force-reapply.
	conflicting = false
	failed, conflicted = counts(false)
	assert.Equal(t, int32(0), conflicted, "an apply that succeeds clears it")
	assert.Equal(t, int32(0), failed)

	applies = 0
	failed, conflicted = counts(false)
	assert.Equal(t, 0, applies, "healthy again: the apply is skipped as before")
	assert.Equal(t, int32(0), conflicted)
	assert.Equal(t, int32(0), failed)
}
