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
	"k8s.io/client-go/tools/record"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/graph"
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
	require.Equal(t, int32(0), failed, "a conflict is counted as conflicted, not failed")

	applies = 0
	failed, conflicted = counts(false)
	assert.Equal(t, 1, applies, "the next reconcile applies again instead of skipping on the matching hash")
	assert.Equal(t, int32(1), conflicted, "the conflict still stands")
	assert.Equal(t, int32(0), failed, "a conflict is counted as conflicted, not failed")

	_, statusFailed, statusConflicted := r.checkResourcesReadiness(ctx, node, []lynqv1.TResource{resource}, defaultVars())
	assert.Equal(t, int32(1), statusConflicted, "the status-only path reports it between applies")
	assert.Equal(t, int32(0), statusFailed, "a conflict is counted as conflicted, not failed")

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

// A resource held back by a dependency that is not ready yet is not applied this pass, but its
// recorded conflict still stands: the node must not be published healthy until the dependency
// settles.
func TestRegression_RecordedConflictCountsWhileBlockedByADependency(t *testing.T) {
	scheme := makeBottleneckScheme(t)
	node := makeTestNode("test-node", "default")
	dep := makeDeploymentResource("a", "dep-a", lynqv1.PatchStrategyApply, true, 300)
	cm := lynqv1.TResource{
		ID:             "b",
		NameTemplate:   "cm-b",
		DependIds:      []string{"a"},
		ConflictPolicy: lynqv1.ConflictPolicyStuck,
		PatchStrategy:  lynqv1.PatchStrategyApply,
		Spec: unstructured.Unstructured{Object: map[string]interface{}{
			"apiVersion": "v1",
			"kind":       "ConfigMap",
			"metadata":   map[string]interface{}{"name": "cm-b", "namespace": "default"},
		}},
	}
	g := graph.NewDependencyGraph()
	require.NoError(t, g.AddResource(dep))
	require.NoError(t, g.AddResource(cm))
	sortedNodes, err := g.TopologicalSort()
	require.NoError(t, err)

	c := fake.NewClientBuilder().
		WithScheme(scheme).
		WithObjects(node).
		WithInterceptorFuncs(interceptor.Funcs{
			Patch: func(ctx context.Context, c client.WithWatch, obj client.Object, patch client.Patch, opts ...client.PatchOption) error {
				if patch.Type() != types.ApplyPatchType {
					return c.Patch(ctx, obj, patch, opts...)
				}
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
	// A force-reapply found cm-b conflicting; the Deployment it depends on is not ready (a fake
	// Deployment has no status), so this pass holds cm-b back.
	key := client.ObjectKeyFromObject(node)
	run := func() (failed, conflicted int32) {
		_, failed, _, conflicted, _, _ = r.applyResources(context.Background(), node, sortedNodes, defaultVars(), false)
		return failed, conflicted
	}

	r.readyTracker.recordApply(node.UID, key, "b", applyConflicted, node.Generation)
	failed, conflicted := run()
	assert.Equal(t, int32(1), conflicted, "the held-back resource's conflict is still counted")
	assert.Equal(t, int32(0), failed, "a conflict is counted as conflicted, not failed")

	// Not retried while held back, so only what still holds is counted: a conflict of the spec it
	// has now. A transient error, or a conflict of a spec since changed, says nothing about it.
	r.readyTracker.recordApply(node.UID, key, "b", applyErrored, node.Generation)
	failed, conflicted = run()
	assert.Equal(t, int32(0), conflicted, "an error is not counted while the resource cannot be retried")
	assert.Equal(t, int32(0), failed)

	r.readyTracker.recordApply(node.UID, key, "b", applyConflicted, node.Generation-1)
	failed, conflicted = run()
	assert.Equal(t, int32(0), conflicted, "a conflict of an older spec is not counted")
	assert.Equal(t, int32(0), failed)
}

// A conflict alone is reported as a conflict: ResourcesConflicted / ResourceConflicts, with no failed
// resource. Counting it as failed too made those reasons unreachable — every conflict read
// ResourceFailuresAndConflicts and raised the failed-resources alert.
func TestConflictAloneIsReportedAsAConflict(t *testing.T) {
	r := &LynqNodeReconciler{}
	reason := func(u *LynqNodeStatusUpdate, condType string) string {
		for _, c := range u.Conditions {
			if c.Type == condType {
				return c.Reason
			}
		}
		return ""
	}

	conflict := r.calculateLynqNodeStatus(1, 0, 1, 2, nil, false)
	assert.Equal(t, int32(0), conflict.FailedResources)
	assert.Equal(t, ReasonResourcesConflicted, reason(conflict, "Ready"))
	assert.Equal(t, ReasonResourceConflicts, reason(conflict, "Degraded"))

	both := r.calculateLynqNodeStatus(0, 1, 1, 2, nil, false)
	assert.Equal(t, ReasonResourcesFailedAndConflicted, reason(both, "Ready"))
	assert.Equal(t, ReasonResourceFailuresAndConflicts, reason(both, "Degraded"))
}

// A reconcile that applied changes but left a resource in conflict is not a success: conflicts are
// counted apart from failures, and the completion event must still say the node needs attention.
func TestTemplateAppliedEventReportsConflicts(t *testing.T) {
	node := makeTestNode("test-node", "default")
	recorder := record.NewFakeRecorder(4)
	r := &LynqNodeReconciler{Recorder: recorder}

	r.emitTemplateAppliedCompleteEvent(context.Background(), node, 2, 1, 0, 1, 1)

	event := <-recorder.Events
	assert.Contains(t, event, "Warning TemplateAppliedPartial")
	assert.Contains(t, event, "Conflicted: 1")
}
