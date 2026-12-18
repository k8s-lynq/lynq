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

package status

import (
	"context"
	"fmt"
	"sync"
	"testing"
	"time"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/metrics"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/testutil"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/util/retry"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"
)

func TestManager_FlushesLatestUpdateAfterBacklogOnStop(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))
	node := &lynqv1.LynqNode{ObjectMeta: metav1.ObjectMeta{Name: "backlog", Namespace: "default"}}
	started, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(node).WithStatusSubresource(node).
		WithInterceptorFuncs(interceptor.Funcs{
			SubResourceUpdate: func(ctx context.Context, c client.Client, subresource string, obj client.Object, opts ...client.SubResourceUpdateOption) error {
				once.Do(func() {
					close(started)
					<-release
				})
				return c.SubResource(subresource).Update(ctx, obj, opts...)
			},
		}).Build()
	m := NewManager(c, WithFlushInterval(time.Millisecond))
	m.PublishObservedGeneration(node, 1)

	select {
	case <-started:
	case <-time.After(time.Second):
		close(release)
		m.Stop()
		t.Fatal("status flush did not start")
	}
	for generation := int64(2); generation <= 102; generation++ {
		m.PublishObservedGeneration(node, generation)
	}
	close(release)
	m.Stop()

	require.NoError(t, c.Get(t.Context(), client.ObjectKeyFromObject(node), node))
	require.Equal(t, int64(102), node.Status.ObservedGeneration)
}

func TestManager_RetriesFailedStatusWrites(t *testing.T) {
	key := client.ObjectKey{Namespace: "default", Name: "retry"}
	resource := schema.GroupResource{Group: lynqv1.GroupVersion.Group, Resource: "lynqnodes"}
	unavailable := apierrors.NewServiceUnavailable("temporary status write failure")
	conflict := apierrors.NewConflict(resource, key.Name, fmt.Errorf("stale resource version"))
	for _, tt := range []struct {
		name         string
		writeError   error
		failedWrites int
		duringWrite  func(*Manager, *lynqv1.LynqNode)
		afterFlush   func(*Manager, *lynqv1.LynqNode)
		wantWrites   int
		wantReady    metav1.ConditionStatus
		wantReason   string
	}{
		{
			name: "retry on the next flush", writeError: unavailable, failedWrites: 1, wantWrites: 2,
			wantReady: metav1.ConditionTrue, wantReason: "AllResourcesReady",
		},
		{
			name:         "retry after conflicts are exhausted",
			writeError:   conflict,
			failedWrites: retry.DefaultRetry.Steps, wantWrites: retry.DefaultRetry.Steps + 1,
			wantReady: metav1.ConditionTrue, wantReason: "AllResourcesReady",
		},
		{
			name: "new publish during write wins", writeError: unavailable, failedWrites: 1, wantWrites: 2,
			duringWrite: publishWaiting,
			wantReady:   metav1.ConditionFalse, wantReason: "WaitingForResources",
		},
		{
			name: "new publish between flushes wins", writeError: unavailable, failedWrites: 1, wantWrites: 2,
			afterFlush: publishWaiting,
			wantReady:  metav1.ConditionFalse, wantReason: "WaitingForResources",
		},
		{
			name: "discard during write prevents retry", writeError: unavailable, failedWrites: 1, wantWrites: 1,
			duringWrite: func(m *Manager, _ *lynqv1.LynqNode) { m.Discard(key) },
			wantReady:   metav1.ConditionFalse, wantReason: "Starting",
		},
		{
			name: "discard during a conflict prevents retry", writeError: conflict, failedWrites: 1, wantWrites: 1,
			duringWrite: func(m *Manager, _ *lynqv1.LynqNode) { m.Discard(key) },
			wantReady:   metav1.ConditionFalse, wantReason: "Starting",
		},
		{
			name: "discard between flushes prevents retry", writeError: unavailable, failedWrites: 1, wantWrites: 1,
			afterFlush: func(m *Manager, _ *lynqv1.LynqNode) { m.Discard(key) },
			wantReady:  metav1.ConditionFalse, wantReason: "Starting",
		},
		{
			name: "not found on write drops update", writeError: apierrors.NewNotFound(resource, key.Name),
			failedWrites: 1, wantWrites: 1, wantReady: metav1.ConditionFalse, wantReason: "Starting",
		},
		{
			name: "persistent failure exhausts retries", writeError: unavailable, failedWrites: 10, wantWrites: 4,
			wantReady: metav1.ConditionFalse, wantReason: "Starting",
		},
		{
			name: "new publish resets retry limit", writeError: unavailable, failedWrites: 10, wantWrites: 5,
			afterFlush: publishWaiting,
			wantReady:  metav1.ConditionFalse, wantReason: "Starting",
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			scheme := runtime.NewScheme()
			require.NoError(t, lynqv1.AddToScheme(scheme))
			node := &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{Name: key.Name, Namespace: key.Namespace},
				Status: lynqv1.LynqNodeStatus{Conditions: []metav1.Condition{{
					Type: "Ready", Status: metav1.ConditionFalse, Reason: "Starting",
				}}},
			}
			var m *Manager
			writes := 0
			c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(node).WithStatusSubresource(node).
				WithInterceptorFuncs(interceptor.Funcs{
					SubResourceUpdate: func(ctx context.Context, c client.Client, subresource string, obj client.Object, opts ...client.SubResourceUpdateOption) error {
						writes++
						if writes == 1 && tt.duringWrite != nil {
							tt.duringWrite(m, node)
						}
						if writes <= tt.failedWrites {
							return tt.writeError
						}
						return c.SubResource(subresource).Update(ctx, obj, opts...)
					},
				}).Build()
			m = NewManager(c, WithFlushInterval(time.Hour))
			t.Cleanup(m.Stop)

			m.PublishReadyCondition(node, true, "AllResourcesReady", "All resources ready")
			m.PublishObservedGeneration(node, 1)
			m.flush(c, false)
			if tt.afterFlush != nil {
				tt.afterFlush(m, node)
			}
			m.flush(c, false)
			if tt.wantReady == metav1.ConditionTrue {
				require.Equal(t, tt.wantWrites, writes, "retry must write by the second flush")
			}
			for range 4 {
				m.flush(c, false)
			}

			require.Equal(t, tt.wantWrites, writes)
			current := &lynqv1.LynqNode{}
			require.NoError(t, c.Get(t.Context(), key, current))
			ready := meta.FindStatusCondition(current.Status.Conditions, "Ready")
			require.NotNil(t, ready)
			assert.Equal(t, tt.wantReady, ready.Status)
			assert.Equal(t, tt.wantReason, ready.Reason)
			if tt.wantReason == "WaitingForResources" {
				assert.Equal(t, int64(1), current.Status.ObservedGeneration, "a new publish preserves unrelated fields in the failed update")
			}
		})
	}
}

func publishWaiting(m *Manager, node *lynqv1.LynqNode) {
	m.PublishReadyCondition(node, false, "WaitingForResources", "Waiting for resources")
}

func TestStatusUpdate_Apply(t *testing.T) {
	key := client.ObjectKey{Name: "test-node", Namespace: "default"}
	update := NewStatusUpdate(key)

	// Test resource counts update
	event1 := StatusEvent{
		Type:    EventResourceCountsUpdated,
		NodeKey: key,
		Payload: ResourceCountsPayload{
			Ready:      5,
			Failed:     1,
			Desired:    6,
			Conflicted: 0,
		},
		Timestamp: time.Now(),
	}
	update.Apply(event1)

	assert.NotNil(t, update.ReadyResources)
	assert.Equal(t, int32(5), *update.ReadyResources)
	assert.NotNil(t, update.FailedResources)
	assert.Equal(t, int32(1), *update.FailedResources)
	assert.NotNil(t, update.DesiredResources)
	assert.Equal(t, int32(6), *update.DesiredResources)

	// Test condition update
	event2 := StatusEvent{
		Type:    EventConditionChanged,
		NodeKey: key,
		Payload: ConditionPayload{
			Condition: metav1.Condition{
				Type:   "Ready",
				Status: metav1.ConditionTrue,
				Reason: "AllResourcesReady",
			},
		},
		Timestamp: time.Now(),
	}
	update.Apply(event2)

	assert.Len(t, update.Conditions, 1)
	assert.Equal(t, "Ready", update.Conditions["Ready"].Type)
	assert.Equal(t, metav1.ConditionTrue, update.Conditions["Ready"].Status)

	// Test applied resources update
	event3 := StatusEvent{
		Type:    EventAppliedResourcesUpdated,
		NodeKey: key,
		Payload: AppliedResourcesPayload{
			Keys: []string{"Deployment/default/app1@dep1", "Service/default/svc1@svc1"},
		},
		Timestamp: time.Now(),
	}
	update.Apply(event3)

	assert.Len(t, update.AppliedResources, 2)
	assert.Contains(t, update.AppliedResources, "Deployment/default/app1@dep1")
}

func TestStatusUpdate_HasChanges(t *testing.T) {
	key := client.ObjectKey{Name: "test-node", Namespace: "default"}

	// Empty update has no changes
	update := NewStatusUpdate(key)
	assert.False(t, update.HasChanges())

	// Update with resource counts has changes
	ready := int32(5)
	update.ReadyResources = &ready
	assert.True(t, update.HasChanges())

	// New update with conditions has changes
	update2 := NewStatusUpdate(key)
	update2.Conditions["Ready"] = metav1.Condition{Type: "Ready"}
	assert.True(t, update2.HasChanges())
}

func TestManager_PublishSync(t *testing.T) {
	// Setup
	scheme := runtime.NewScheme()
	err := lynqv1.AddToScheme(scheme)
	require.NoError(t, err)

	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:       "test-node",
			Namespace:  "default",
			Generation: 1,
		},
		Spec: lynqv1.LynqNodeSpec{
			UID:         "node-123",
			TemplateRef: "test-template",
		},
	}

	fakeClient := fake.NewClientBuilder().
		WithScheme(scheme).
		WithObjects(node).
		WithStatusSubresource(node).
		Build()

	// Create manager in sync mode for testing
	manager := NewManager(fakeClient, WithSyncMode())

	// Publish resource counts
	manager.PublishResourceCounts(node, 5, 1, 6, 0)

	// Verify status was updated
	updated := &lynqv1.LynqNode{}
	err = fakeClient.Get(context.Background(), client.ObjectKeyFromObject(node), updated)
	require.NoError(t, err)

	assert.Equal(t, int32(5), updated.Status.ReadyResources)
	assert.Equal(t, int32(1), updated.Status.FailedResources)
	assert.Equal(t, int32(6), updated.Status.DesiredResources)
}

func TestManager_PublishConditionSync(t *testing.T) {
	// Setup
	scheme := runtime.NewScheme()
	err := lynqv1.AddToScheme(scheme)
	require.NoError(t, err)

	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:       "test-node",
			Namespace:  "default",
			Generation: 1,
		},
		Spec: lynqv1.LynqNodeSpec{
			UID:         "node-123",
			TemplateRef: "test-template",
		},
	}

	fakeClient := fake.NewClientBuilder().
		WithScheme(scheme).
		WithObjects(node).
		WithStatusSubresource(node).
		Build()

	manager := NewManager(fakeClient, WithSyncMode())

	// Publish Ready condition
	manager.PublishReadyCondition(node, true, "AllResourcesReady", "All 6 resources are ready")

	// Verify condition was updated
	updated := &lynqv1.LynqNode{}
	err = fakeClient.Get(context.Background(), client.ObjectKeyFromObject(node), updated)
	require.NoError(t, err)

	require.Len(t, updated.Status.Conditions, 1)
	assert.Equal(t, "Ready", updated.Status.Conditions[0].Type)
	assert.Equal(t, metav1.ConditionTrue, updated.Status.Conditions[0].Status)
	assert.Equal(t, "AllResourcesReady", updated.Status.Conditions[0].Reason)
}

func TestManager_PublishMultipleConditionsSync(t *testing.T) {
	// Setup
	scheme := runtime.NewScheme()
	err := lynqv1.AddToScheme(scheme)
	require.NoError(t, err)

	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:       "test-node",
			Namespace:  "default",
			Generation: 1,
		},
		Spec: lynqv1.LynqNodeSpec{
			UID:         "node-123",
			TemplateRef: "test-template",
		},
	}

	fakeClient := fake.NewClientBuilder().
		WithScheme(scheme).
		WithObjects(node).
		WithStatusSubresource(node).
		Build()

	manager := NewManager(fakeClient, WithSyncMode())

	// Publish multiple conditions
	manager.PublishReadyCondition(node, true, "AllResourcesReady", "All resources ready")
	manager.PublishProgressingCondition(node, false, "ReconcileComplete", "Reconciliation completed")
	manager.PublishConflictedCondition(node, false)
	manager.PublishDegradedCondition(node, false, "Healthy", "All resources healthy")

	// Verify all conditions were updated
	updated := &lynqv1.LynqNode{}
	err = fakeClient.Get(context.Background(), client.ObjectKeyFromObject(node), updated)
	require.NoError(t, err)

	assert.Len(t, updated.Status.Conditions, 4)

	// Check each condition
	conditionMap := make(map[string]metav1.Condition)
	for _, cond := range updated.Status.Conditions {
		conditionMap[cond.Type] = cond
	}

	assert.Equal(t, metav1.ConditionTrue, conditionMap["Ready"].Status)
	assert.Equal(t, metav1.ConditionFalse, conditionMap["Progressing"].Status)
	assert.Equal(t, metav1.ConditionFalse, conditionMap["Conflicted"].Status)
	assert.Equal(t, metav1.ConditionFalse, conditionMap["Degraded"].Status)
}

func TestManager_PublishAppliedResourcesSync(t *testing.T) {
	// Setup
	scheme := runtime.NewScheme()
	err := lynqv1.AddToScheme(scheme)
	require.NoError(t, err)

	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:       "test-node",
			Namespace:  "default",
			Generation: 1,
		},
		Spec: lynqv1.LynqNodeSpec{
			UID:         "node-123",
			TemplateRef: "test-template",
		},
	}

	fakeClient := fake.NewClientBuilder().
		WithScheme(scheme).
		WithObjects(node).
		WithStatusSubresource(node).
		Build()

	manager := NewManager(fakeClient, WithSyncMode())

	// Publish applied resources
	keys := []string{
		"Deployment/default/app1@dep1",
		"Service/default/svc1@svc1",
	}
	manager.PublishAppliedResources(node, keys)

	// Verify applied resources were updated
	updated := &lynqv1.LynqNode{}
	err = fakeClient.Get(context.Background(), client.ObjectKeyFromObject(node), updated)
	require.NoError(t, err)

	assert.Len(t, updated.Status.AppliedResources, 2)
	assert.Contains(t, updated.Status.AppliedResources, "Deployment/default/app1@dep1")
	assert.Contains(t, updated.Status.AppliedResources, "Service/default/svc1@svc1")
}

func TestManager_ConditionTransitionTime(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))
	previousTime := metav1.NewTime(time.Unix(100, 0))
	publishedTime := metav1.NewTime(time.Unix(200, 0))

	for _, tt := range []struct {
		name     string
		status   metav1.ConditionStatus
		reason   string
		message  string
		wantTime metav1.Time
	}{
		{"new condition", metav1.ConditionFalse, "Waiting", "3/5 ready", publishedTime},
		{"status changed", metav1.ConditionTrue, "Ready", "5/5 ready", publishedTime},
		{"reason changed", metav1.ConditionFalse, "Reconciling", "3/5 ready", previousTime},
		{"message changed", metav1.ConditionFalse, "Waiting", "4/5 ready", previousTime},
		{"unchanged", metav1.ConditionFalse, "Waiting", "3/5 ready", previousTime},
	} {
		t.Run(tt.name, func(t *testing.T) {
			node := &lynqv1.LynqNode{ObjectMeta: metav1.ObjectMeta{Name: "test-node", Namespace: "default"}}
			if tt.name != "new condition" {
				node.Status.Conditions = []metav1.Condition{{
					Type: "Ready", Status: metav1.ConditionFalse, Reason: "Waiting",
					Message: "3/5 ready", LastTransitionTime: previousTime,
				}}
			}
			c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(node).WithStatusSubresource(node).Build()
			m := NewManager(c, WithSyncMode())
			key := client.ObjectKeyFromObject(node)
			require.NoError(t, c.Get(t.Context(), key, node))
			before := node.ResourceVersion

			m.Publish(StatusEvent{
				Type:    EventConditionChanged,
				NodeKey: key,
				Payload: ConditionPayload{Condition: metav1.Condition{
					Type: "Ready", Status: tt.status, Reason: tt.reason,
					Message: tt.message, LastTransitionTime: publishedTime,
				}},
			})

			require.NoError(t, c.Get(t.Context(), key, node))
			require.Len(t, node.Status.Conditions, 1)
			got := node.Status.Conditions[0]
			assert.Equal(t, tt.status, got.Status)
			assert.Equal(t, tt.reason, got.Reason)
			assert.Equal(t, tt.message, got.Message)
			assert.True(t, got.LastTransitionTime.Equal(&tt.wantTime), "transition time = %v, want %v", got.LastTransitionTime, tt.wantTime)
			if tt.name == "unchanged" {
				assert.Equal(t, before, node.ResourceVersion)
			}
		})
	}
}

func TestManager_HandleDeletedLynqNode(t *testing.T) {
	// Setup
	scheme := runtime.NewScheme()
	err := lynqv1.AddToScheme(scheme)
	require.NoError(t, err)

	fakeClient := fake.NewClientBuilder().
		WithScheme(scheme).
		Build()

	manager := NewManager(fakeClient, WithSyncMode())

	// Try to publish to a non-existent node
	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "deleted-node",
			Namespace: "default",
		},
	}

	// This should not error - it should gracefully handle missing node
	manager.PublishResourceCounts(node, 5, 1, 6, 0)

	// Verify node still doesn't exist
	updated := &lynqv1.LynqNode{}
	err = fakeClient.Get(context.Background(), types.NamespacedName{
		Name:      "deleted-node",
		Namespace: "default",
	}, updated)
	assert.Error(t, err)
}

func TestNewStatusUpdate(t *testing.T) {
	key := client.ObjectKey{Name: "test", Namespace: "default"}
	update := NewStatusUpdate(key)

	assert.Equal(t, key, update.Key)
	assert.NotNil(t, update.Conditions)
	assert.Empty(t, update.Conditions)
	assert.Nil(t, update.ReadyResources)
	assert.Nil(t, update.FailedResources)
}

// TestManager_NoWriteWhenValuesUnchanged verifies that republishing identical status values
// does not issue an API write.
//
// Reconcilers republish their full status on every pass, so "a field was published" is not
// evidence that anything changed. Treating it as such issued a Status().Update() on every
// reconcile; each write bumps resourceVersion, fires a LynqNode watch event, and re-enqueues
// the node, which sustained a full-reconcile loop in production.
func TestManager_NoWriteWhenValuesUnchanged(t *testing.T) {
	ctx := context.Background()
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))

	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{Name: "test-node", Namespace: "default"},
		Spec:       lynqv1.LynqNodeSpec{UID: "node1"},
	}

	fakeClient := fake.NewClientBuilder().
		WithScheme(scheme).
		WithObjects(node).
		WithStatusSubresource(node).
		Build()

	m := NewManager(fakeClient, WithSyncMode())
	key := types.NamespacedName{Name: node.Name, Namespace: node.Namespace}

	resourceVersion := func() string {
		current := &lynqv1.LynqNode{}
		require.NoError(t, fakeClient.Get(ctx, key, current))
		return current.ResourceVersion
	}

	publishAll := func() {
		m.PublishObservedGeneration(node, 1)
		m.PublishResourceCounts(node, 3, 0, 3, 0)
		m.PublishAppliedResources(node, []string{"ConfigMap/default/a@a", "Secret/default/b@b"})
		m.PublishSkippedResources(node, 0, nil)
		m.PublishReadyCondition(node, true, "Reconciled", "Successfully reconciled all resources")
	}

	// Given a node whose status has been published once
	publishAll()
	settled := resourceVersion()
	assert.NotEqual(t, node.ResourceVersion, settled, "the first publish should write")

	// When the identical status is published again, repeatedly
	for i := 0; i < 5; i++ {
		publishAll()
	}

	// Then no further writes occur
	assert.Equal(t, settled, resourceVersion(),
		"republishing unchanged status wrote to the API server")
}

// TestManager_WritesWhenValueActuallyChanges guards the other direction: the equality checks
// must not suppress genuine transitions.
func TestManager_WritesWhenValueActuallyChanges(t *testing.T) {
	ctx := context.Background()
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))

	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{Name: "test-node", Namespace: "default"},
		Spec:       lynqv1.LynqNodeSpec{UID: "node1"},
	}

	fakeClient := fake.NewClientBuilder().
		WithScheme(scheme).
		WithObjects(node).
		WithStatusSubresource(node).
		Build()

	m := NewManager(fakeClient, WithSyncMode())
	key := types.NamespacedName{Name: node.Name, Namespace: node.Namespace}

	read := func() *lynqv1.LynqNode {
		current := &lynqv1.LynqNode{}
		require.NoError(t, fakeClient.Get(ctx, key, current))
		return current
	}

	// Given a settled status
	m.PublishResourceCounts(node, 3, 0, 3, 0)
	m.PublishAppliedResources(node, []string{"ConfigMap/default/a@a"})
	settled := read()

	// When a resource starts failing
	m.PublishResourceCounts(node, 2, 1, 3, 0)

	// Then the change is persisted
	afterCounts := read()
	assert.NotEqual(t, settled.ResourceVersion, afterCounts.ResourceVersion, "changed counts should write")
	assert.Equal(t, int32(1), afterCounts.Status.FailedResources)
	assert.Equal(t, int32(2), afterCounts.Status.ReadyResources)

	// And when the tracked resource set changes
	m.PublishAppliedResources(node, []string{"ConfigMap/default/a@a", "Secret/default/b@b"})

	afterApplied := read()
	assert.NotEqual(t, afterCounts.ResourceVersion, afterApplied.ResourceVersion, "changed applied set should write")
	assert.Len(t, afterApplied.Status.AppliedResources, 2)
}

// TestManager_DegradedReasonTransitionClearsPreviousReasonSeries guards against a stale
// lynqnode_degraded_status series: when a node stays degraded but its reason changes, the
// previous reason's series must drop to 0 instead of staying at 1 and keeping its alert firing.
func TestManager_DegradedReasonTransitionClearsPreviousReasonSeries(t *testing.T) {
	m := &Manager{}
	key := client.ObjectKey{Name: "reason-transition-node", Namespace: "default"}
	degradedStatus := func(reason string) float64 {
		return testutil.ToFloat64(metrics.LynqNodeDegradedStatus.WithLabelValues(key.Name, key.Namespace, reason))
	}

	// Given a node degraded because of failed resources
	m.updateMetrics(key, &MetricsPayload{IsDegraded: true, DegradedReason: "ResourceFailures"})
	require.Equal(t, float64(1), degradedStatus("ResourceFailures"))

	// When it stays degraded but the reason becomes a conflict
	m.updateMetrics(key, &MetricsPayload{IsDegraded: true, DegradedReason: "ResourceConflicts"})

	// Then only the current reason reports degraded
	assert.Equal(t, float64(1), degradedStatus("ResourceConflicts"))
	assert.Equal(t, float64(0), degradedStatus("ResourceFailures"),
		"the previous reason's series must be reset when the degraded reason changes")
	assert.Equal(t, float64(0), degradedStatus("ResourcesNotReady"))

	// And when the node recovers, every reason reports healthy
	m.updateMetrics(key, &MetricsPayload{IsDegraded: false, DegradedReason: "Healthy"})
	for _, reason := range knownDegradedReasons {
		assert.Equal(t, float64(0), degradedStatus(reason), "reason %s must be cleared after recovery", reason)
	}
}

// TestManager_PublishedPayloadSetsGauges drives PublishMetrics through a sync-mode
// manager and reads the resulting Prometheus gauges. It replaces the metrics E2E scenarios,
// which scraped the operator's /metrics endpoint after a Deployment became ready or failed.
func TestManager_PublishedPayloadSetsGauges(t *testing.T) {
	type publish struct {
		ready, failed, desired, conflicted int32
		conditions                         []metav1.Condition
		degraded                           bool
		reason                             string
	}
	cond := func(typ string, s metav1.ConditionStatus) metav1.Condition {
		return metav1.Condition{Type: typ, Status: s, Reason: "Test"}
	}
	allReady := publish{
		ready: 2, desired: 2,
		conditions: []metav1.Condition{cond("Ready", metav1.ConditionTrue), cond("Degraded", metav1.ConditionFalse)},
		reason:     "Healthy",
	}
	failing := publish{
		ready: 0, failed: 1, desired: 1,
		conditions: []metav1.Condition{cond("Ready", metav1.ConditionFalse), cond("Degraded", metav1.ConditionTrue)},
		degraded:   true, reason: "ResourceFailures",
	}

	tests := []struct {
		name          string
		nodeExists    bool
		steps         []publish
		wantReady     float64
		wantDesired   float64
		wantFailed    float64
		wantConflict  float64
		wantCondition map[string]float64 // condition type -> gauge value
		wantDegraded  string             // reason expected at 1; "" means every reason is 0
	}{
		{
			name:          "all resources ready",
			nodeExists:    true,
			steps:         []publish{allReady},
			wantReady:     2,
			wantDesired:   2,
			wantFailed:    0,
			wantCondition: map[string]float64{"Ready": 1, "Degraded": 0},
		},
		{
			name:          "failed resource degrades the node",
			nodeExists:    true,
			steps:         []publish{failing},
			wantReady:     0,
			wantDesired:   1,
			wantFailed:    1,
			wantCondition: map[string]float64{"Ready": 0, "Degraded": 1},
			wantDegraded:  "ResourceFailures",
		},
		{
			name:       "conflict only reports the conflict reason",
			nodeExists: true,
			steps: []publish{{
				ready: 1, desired: 2, conflicted: 1,
				conditions: []metav1.Condition{cond("Ready", metav1.ConditionFalse), cond("Conflicted", metav1.ConditionTrue)},
				degraded:   true, reason: "ResourceConflicts",
			}},
			wantReady:     1,
			wantDesired:   2,
			wantConflict:  1,
			wantCondition: map[string]float64{"Ready": 0, "Conflicted": 1},
			wantDegraded:  "ResourceConflicts",
		},
		{
			name:          "ready node that starts failing flips every gauge",
			nodeExists:    true,
			steps:         []publish{allReady, failing},
			wantReady:     0,
			wantDesired:   1,
			wantFailed:    1,
			wantCondition: map[string]float64{"Ready": 0, "Degraded": 1},
			wantDegraded:  "ResourceFailures",
		},
		{
			name:          "failing node that recovers clears the degraded series",
			nodeExists:    true,
			steps:         []publish{failing, allReady},
			wantReady:     2,
			wantDesired:   2,
			wantFailed:    0,
			wantCondition: map[string]float64{"Ready": 1, "Degraded": 0},
		},
		{
			name:       "unknown condition status maps to 2",
			nodeExists: true,
			steps: []publish{{
				desired:    3,
				conditions: []metav1.Condition{cond("Ready", metav1.ConditionUnknown)},
				reason:     "Healthy",
			}},
			wantDesired:   3,
			wantCondition: map[string]float64{"Ready": 2},
		},
		{
			name:  "a late status event does not restore metrics for a deleted node",
			steps: []publish{failing},
		},
		{
			name:          "republishing an unchanged status keeps the gauges",
			nodeExists:    true,
			steps:         []publish{allReady, allReady},
			wantReady:     2,
			wantDesired:   2,
			wantCondition: map[string]float64{"Ready": 1, "Degraded": 0},
		},
	}

	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))

	for i, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			node := &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Name:       fmt.Sprintf("gauge-node-%d", i),
					Namespace:  "metrics-ns",
					Generation: 1,
				},
			}
			builder := fake.NewClientBuilder().WithScheme(scheme).WithStatusSubresource(node)
			if tt.nodeExists {
				builder = builder.WithObjects(node)
			}
			m := NewManager(builder.Build(), WithSyncMode())

			for _, p := range tt.steps {
				m.PublishMetrics(node, p.ready, p.failed, p.desired, p.conflicted, p.conditions, p.degraded, p.reason)
			}

			n, ns := node.Name, node.Namespace
			t.Cleanup(func() { metrics.ForgetNode(n, ns) })
			if !tt.nodeExists {
				labels := prometheus.Labels{"lynqnode": n, "namespace": ns}
				for _, vec := range []*prometheus.GaugeVec{
					metrics.LynqNodeResourcesReady, metrics.LynqNodeResourcesDesired, metrics.LynqNodeResourcesFailed,
					metrics.LynqNodeResourcesConflicted, metrics.LynqNodeConditionStatus, metrics.LynqNodeDegradedStatus,
				} {
					assert.Zero(t, vec.DeletePartialMatch(labels))
				}
				return
			}
			assert.Equal(t, tt.wantReady, testutil.ToFloat64(metrics.LynqNodeResourcesReady.WithLabelValues(n, ns)), "lynqnode_resources_ready")
			assert.Equal(t, tt.wantDesired, testutil.ToFloat64(metrics.LynqNodeResourcesDesired.WithLabelValues(n, ns)), "lynqnode_resources_desired")
			assert.Equal(t, tt.wantFailed, testutil.ToFloat64(metrics.LynqNodeResourcesFailed.WithLabelValues(n, ns)), "lynqnode_resources_failed")
			assert.Equal(t, tt.wantConflict, testutil.ToFloat64(metrics.LynqNodeResourcesConflicted.WithLabelValues(n, ns)), "lynqnode_resources_conflicted")
			for typ, want := range tt.wantCondition {
				assert.Equal(t, want, testutil.ToFloat64(metrics.LynqNodeConditionStatus.WithLabelValues(n, ns, typ)),
					"lynqnode_condition_status{type=%s}", typ)
			}
			for _, reason := range knownDegradedReasons {
				want := 0.0
				if reason == tt.wantDegraded {
					want = 1
				}
				assert.Equal(t, want, testutil.ToFloat64(metrics.LynqNodeDegradedStatus.WithLabelValues(n, ns, reason)),
					"lynqnode_degraded_status{reason=%s}", reason)
			}
		})
	}
}

// TestManager_NothingSkippedClearsStoredSkippedIds guards the recovery path: once a
// dependency recovers, the controller publishes a zero count with nil IDs, and the IDs
// skipped before must not stay next to skippedResources=0.
func TestManager_NothingSkippedClearsStoredSkippedIds(t *testing.T) {
	ctx := context.Background()
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))

	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{Name: "test-node", Namespace: "default"},
		Spec:       lynqv1.LynqNodeSpec{UID: "node1"},
	}
	fakeClient := fake.NewClientBuilder().
		WithScheme(scheme).
		WithObjects(node).
		WithStatusSubresource(node).
		Build()
	m := NewManager(fakeClient, WithSyncMode())
	key := types.NamespacedName{Name: node.Name, Namespace: node.Namespace}

	// Given a node with two resources skipped
	m.PublishSkippedResources(node, 2, []string{"a", "b"})
	current := &lynqv1.LynqNode{}
	require.NoError(t, fakeClient.Get(ctx, key, current))
	require.Equal(t, []string{"a", "b"}, current.Status.SkippedResourceIds)

	// When nothing is skipped any more
	m.PublishSkippedResources(node, 0, nil)

	// Then both the count and the IDs are cleared
	require.NoError(t, fakeClient.Get(ctx, key, current))
	assert.Zero(t, current.Status.SkippedResources)
	assert.Empty(t, current.Status.SkippedResourceIds)
}
