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

// Package controller - readiness_node_scenario_test.go
//
// # LynqNode Readiness Scenarios (full spec reconcile)
//
// These tests drive reconcileSpec on a LynqNode stored in a fake cluster and read the
// persisted status back, so they check what `kubectl get lynqnode` would show: resource
// counts, skipped resources and the Ready/Degraded conditions. They replace E2E scenarios
// whose only cluster dependency was a Deployment that never (or later) became available,
// which the fake cluster models by writing the Deployment's status directly.

package controller

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/client-go/tools/record"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/apply"
	"github.com/k8s-lynq/lynq/internal/readiness"
	"github.com/k8s-lynq/lynq/internal/status"
)

const scenarioNodeName = "test-node"

func TestLynqNodeRequeuesAtTheDriftDeadlineWhenReady(t *testing.T) {
	for _, tt := range []struct {
		name      string
		ready     bool
		regressed bool
		hooks     bool
		want      time.Duration
	}{
		{name: "deployment waiting for readiness", want: 30 * time.Second},
		{name: "deployment ready with synced hooks", ready: true, hooks: true, want: ForceReapplyInterval - 2*time.Minute},
		{name: "deployment regressed after becoming ready", ready: true, regressed: true, want: 30 * time.Second},
	} {
		t.Run(tt.name, func(t *testing.T) {
			const deployName = "workload"
			spec := lynqv1.LynqNodeSpec{Deployments: []lynqv1.TResource{scenarioDeployment("workload", deployName, true, 300)}}
			if tt.hooks {
				spec.Hooks = &lynqv1.LifecycleHooks{PreApply: []lynqv1.THook{{ID: "migrate", Spec: hookJobSpec("migrate")}}}
			}
			s := newNodeSpecScenario(t, spec)
			ctx := context.Background()
			req := ctrl.Request{NamespacedName: s.key}
			_, err := s.r.Reconcile(ctx, req)
			require.NoError(t, err)
			node := s.node()
			node.Status.LastFullReconcileAt = &metav1.Time{Time: time.Now().Add(-2 * time.Minute)}
			if tt.hooks {
				revision := nodeRevision(node)
				node.Status.Hooks = &lynqv1.HookStatus{Phase: lynqv1.HookPhaseSynced, Revision: revision, CompletedRevision: revision}
			}
			require.NoError(t, s.client.Status().Update(ctx, node))
			_, err = s.r.Reconcile(ctx, req)
			require.NoError(t, err)
			if tt.ready {
				s.setDeploymentAvailable(deployName, 1)
				_, err = s.r.Reconcile(ctx, req)
				require.NoError(t, err)
				require.Equal(t, metav1.ConditionTrue, conditionOf(s.node(), ConditionTypeReady).Status)
			}
			if tt.regressed {
				dep := s.deployment(deployName)
				dep.Status.ReadyReplicas = 0
				dep.Status.AvailableReplicas = 0
				require.NoError(t, s.client.Status().Update(ctx, dep))
			}

			result, err := s.r.Reconcile(ctx, req)
			require.NoError(t, err)
			require.InDelta(t, tt.want.Seconds(), result.RequeueAfter.Seconds(), 2)
			if tt.regressed {
				require.Equal(t, metav1.ConditionFalse, conditionOf(s.node(), ConditionTypeDegraded).Status)
			}
		})
	}
}

func TestReconcile_ReportsDependencyErrors(t *testing.T) {
	for _, tt := range []struct {
		name      string
		dependsOn string
		reason    string
		message   string
	}{
		{
			name:      "missing dependency",
			dependsOn: "missing",
			reason:    "InvalidDependencies",
			message:   "resource config depends on non-existent resource: missing",
		},
		{
			name:      "cycle",
			dependsOn: "config",
			reason:    "DependencyCycle",
			message:   "circular dependency detected: config -> config",
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			resource := envConfigMap("config", "config", nil)
			resource.DependIds = []string{tt.dependsOn}
			s := newNodeSpecScenario(t, lynqv1.LynqNodeSpec{ConfigMaps: []lynqv1.TResource{resource}})
			_, err := s.r.reconcileSpec(t.Context(), s.node(), time.Now())
			require.EqualError(t, err, tt.message)
			condition := meta.FindStatusCondition(s.node().Status.Conditions, "Degraded")
			require.NotNil(t, condition)
			assert.Equal(t, metav1.ConditionTrue, condition.Status)
			assert.Equal(t, tt.reason, condition.Reason)
			assert.Equal(t, tt.message, condition.Message)
		})
	}
}

// nodeSpecScenario is a LynqNode with a resolved spec in a fake cluster, reconciled through
// reconcileSpec so that its status is persisted the way the controller persists it.
type nodeSpecScenario struct {
	t        *testing.T
	client   client.Client
	recorder *record.FakeRecorder
	r        *LynqNodeReconciler
	key      client.ObjectKey
}

func newNodeSpecScenario(t *testing.T, spec lynqv1.LynqNodeSpec) *nodeSpecScenario {
	t.Helper()
	scheme := makeBottleneckScheme(t)
	spec.UID = scenarioNodeName
	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:       scenarioNodeName,
			Namespace:  "default",
			UID:        "test-uid-123",
			Generation: 1,
		},
		Spec: spec,
	}
	c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(node).
		WithStatusSubresource(&lynqv1.LynqNode{}, &appsv1.Deployment{}).
		WithInterceptorFuncs(generationBumpingFuncs()).Build()
	recorder := record.NewFakeRecorder(1000)
	return &nodeSpecScenario{
		t:        t,
		client:   c,
		recorder: recorder,
		key:      client.ObjectKeyFromObject(node),
		r: &LynqNodeReconciler{
			Client:           c,
			Scheme:           scheme,
			Recorder:         recorder,
			StatusManager:    status.NewManager(c, status.WithSyncMode()),
			ReadinessChecker: readiness.NewChecker(),
			Applier:          apply.NewApplier(c, scheme),
		},
	}
}

// reconcile runs one full spec reconcile and returns the LynqNode as stored afterwards.
func (s *nodeSpecScenario) reconcile() *lynqv1.LynqNode {
	s.t.Helper()
	_, err := s.r.reconcileSpec(context.Background(), s.node(), time.Now())
	require.NoError(s.t, err)
	return s.node()
}

func (s *nodeSpecScenario) node() *lynqv1.LynqNode {
	s.t.Helper()
	node := &lynqv1.LynqNode{}
	require.NoError(s.t, s.client.Get(context.Background(), s.key, node))
	return node
}

// updateSpec edits the LynqNode's resolved spec, as the hub does when the LynqForm changes.
// The generation moves with it, so the render cache picks the change up.
func (s *nodeSpecScenario) updateSpec(mutate func(spec *lynqv1.LynqNodeSpec)) {
	s.t.Helper()
	node := s.node()
	mutate(&node.Spec)
	require.NoError(s.t, s.client.Update(context.Background(), node))
}

// setDeploymentAvailable reports the Deployment fully rolled out at its current generation,
// as the workload controller would once its pods are Ready.
func (s *nodeSpecScenario) setDeploymentAvailable(name string, replicas int32) {
	s.t.Helper()
	d := s.deployment(name)
	require.NotNil(s.t, d, "Deployment %s must exist", name)
	d.Status = appsv1.DeploymentStatus{
		ObservedGeneration: d.Generation,
		Replicas:           replicas,
		UpdatedReplicas:    replicas,
		ReadyReplicas:      replicas,
		AvailableReplicas:  replicas,
	}
	require.NoError(s.t, s.client.Status().Update(context.Background(), d))
}

// deployment returns the live Deployment, or nil when it does not exist.
func (s *nodeSpecScenario) deployment(name string) *appsv1.Deployment {
	s.t.Helper()
	d := &appsv1.Deployment{}
	err := s.client.Get(context.Background(), client.ObjectKey{Namespace: "default", Name: name}, d)
	if apierrors.IsNotFound(err) {
		return nil
	}
	require.NoError(s.t, err)
	return d
}

// configMap returns the live ConfigMap, or nil when it does not exist.
func (s *nodeSpecScenario) configMap(name string) *corev1.ConfigMap {
	s.t.Helper()
	cm := &corev1.ConfigMap{}
	err := s.client.Get(context.Background(), client.ObjectKey{Namespace: "default", Name: name}, cm)
	if apierrors.IsNotFound(err) {
		return nil
	}
	require.NoError(s.t, err)
	return cm
}

func (s *nodeSpecScenario) drainEvents() []string {
	var events []string
	for {
		select {
		case e := <-s.recorder.Events:
			events = append(events, e)
		default:
			return events
		}
	}
}

// scenarioDeployment is a Deployment TResource as the LynqForm defaulting webhook leaves it,
// applied with patchStrategy replace (the fake cluster has no server-side apply).
func scenarioDeployment(id, name string, waitForReady bool, timeoutSeconds int32) lynqv1.TResource {
	return makeDeploymentResource(id, name, lynqv1.PatchStrategyReplace, waitForReady, timeoutSeconds)
}

// scenarioConfigMap is a ConfigMap TResource with a resolved name and templated data.
func scenarioConfigMap(id, name string, data map[string]interface{}, dependIDs ...string) lynqv1.TResource {
	waitReady := true
	return lynqv1.TResource{
		ID: id,
		Spec: unstructured.Unstructured{Object: map[string]interface{}{
			"apiVersion": "v1",
			"kind":       "ConfigMap",
			"data":       data,
		}},
		NameTemplate:   name,
		DependIds:      dependIDs,
		WaitForReady:   &waitReady,
		TimeoutSeconds: 300,
		PatchStrategy:  lynqv1.PatchStrategyReplace,
		ConflictPolicy: lynqv1.ConflictPolicyForce,
		DeletionPolicy: lynqv1.DeletionPolicyDelete,
	}
}

func withSkipOnDependencyFailure(res lynqv1.TResource, skip bool) lynqv1.TResource {
	res.SkipOnDependencyFailure = &skip
	return res
}

func conditionOf(node *lynqv1.LynqNode, condType string) *metav1.Condition {
	for i := range node.Status.Conditions {
		if node.Status.Conditions[i].Type == condType {
			return &node.Status.Conditions[i]
		}
	}
	return nil
}

func assertNodeCondition(t *testing.T, node *lynqv1.LynqNode, condType string, want metav1.ConditionStatus, wantReason string) {
	t.Helper()
	cond := conditionOf(node, condType)
	require.NotNil(t, cond, "condition %s must be set", condType)
	assert.Equal(t, want, cond.Status, "%s status (reason %s: %s)", condType, cond.Reason, cond.Message)
	if wantReason != "" {
		assert.Equal(t, wantReason, cond.Reason, "%s reason", condType)
	}
}

// =============================================================================
// waitForReady=false
// =============================================================================

// A waitForReady=false resource counts as Ready as soon as it is applied.
func TestLynqNodeStatus_WaitForReadyFalseCountsResourceReadyAtOnce(t *testing.T) {
	const deployName = "skip-wait-deploy"

	cases := []struct {
		name string
		// resources is the resolved spec; the Deployment is never reported available.
		spec           func() lynqv1.LynqNodeSpec
		sleepPastLimit bool
		wantReady      bool
		wantReadyCount int32
		wantReason     string
	}{
		{
			name: "Deployment with no available replicas is Ready when waitForReady=false",
			spec: func() lynqv1.LynqNodeSpec {
				return lynqv1.LynqNodeSpec{Deployments: []lynqv1.TResource{scenarioDeployment("test-deploy", deployName, false, 300)}}
			},
			wantReady:      true,
			wantReadyCount: 1,
			wantReason:     "Reconciled",
		},
		{
			name: "waitForReady=false Deployment is never timed out, even past timeoutSeconds",
			spec: func() lynqv1.LynqNodeSpec {
				return lynqv1.LynqNodeSpec{Deployments: []lynqv1.TResource{scenarioDeployment("test-deploy", deployName, false, 1)}}
			},
			sleepPastLimit: true,
			wantReady:      true,
			wantReadyCount: 1,
			wantReason:     "Reconciled",
		},
		{
			name: "waitForReady=false Deployment does not block a dependent ConfigMap",
			spec: func() lynqv1.LynqNodeSpec {
				return lynqv1.LynqNodeSpec{
					Deployments: []lynqv1.TResource{scenarioDeployment("test-deploy", deployName, false, 300)},
					ConfigMaps: []lynqv1.TResource{scenarioConfigMap("after-deploy", scenarioNodeName+"-after",
						map[string]interface{}{"k": "v"}, "test-deploy")},
				}
			},
			wantReady:      true,
			wantReadyCount: 2,
			wantReason:     "Reconciled",
		},
		{
			name: "control: the same Deployment with waitForReady=true is not Ready, but not Degraded",
			spec: func() lynqv1.LynqNodeSpec {
				return lynqv1.LynqNodeSpec{Deployments: []lynqv1.TResource{scenarioDeployment("test-deploy", deployName, true, 300)}}
			},
			wantReady:      false,
			wantReadyCount: 0,
			wantReason:     ReasonNotAllResourcesReady,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// Given a LynqNode whose Deployment never becomes available
			s := newNodeSpecScenario(t, tc.spec())

			// When it is reconciled (and, for the timeout row, again past timeoutSeconds)
			node := s.reconcile()
			if tc.sleepPastLimit {
				time.Sleep(1100 * time.Millisecond)
				node = s.reconcile()
			}

			// Then the Deployment exists but is not available
			d := s.deployment(deployName)
			require.NotNil(t, d, "the Deployment must be created")
			assert.Zero(t, d.Status.AvailableReplicas)

			// And the node reports the expected readiness, never Degraded
			assert.Equal(t, tc.wantReadyCount, node.Status.ReadyResources)
			assert.Equal(t, int32(len(tc.spec().Deployments)+len(tc.spec().ConfigMaps)), node.Status.DesiredResources)
			assert.Zero(t, node.Status.FailedResources)
			assertNodeCondition(t, node, ConditionTypeReady, conditionStatusFor(tc.wantReady), tc.wantReason)
			assertNodeCondition(t, node, ConditionTypeDegraded, metav1.ConditionFalse, "Healthy")
			assert.Empty(t, eventsWithReason(s.drainEvents(), "ReadinessTimeout"))
		})
	}
}

// =============================================================================
// Recovery of a timed-out Deployment
// =============================================================================

// A Deployment that timed out recovers once its spec is fixed and it rolls out.
func TestLynqNodeStatus_TimedOutDeploymentRecovers(t *testing.T) {
	const (
		deployID   = "recoverable-deployment"
		deployName = "recover-deploy"
		badImage   = "non-existent-registry.example.com/bad-image:v1"
		goodImage  = "busybox:1.36"
	)

	setImage := func(image string, timeoutSeconds int32) func(spec *lynqv1.LynqNodeSpec) {
		return func(spec *lynqv1.LynqNodeSpec) {
			res := &spec.Deployments[0]
			res.TimeoutSeconds = timeoutSeconds
			podSpec := res.Spec.Object["spec"].(map[string]interface{})["template"].(map[string]interface{})["spec"].(map[string]interface{})
			podSpec["containers"] = []interface{}{map[string]interface{}{"name": "app", "image": image}}
		}
	}

	cases := []struct {
		name string
		// fix changes the LynqForm (nil = no template change).
		fix func(spec *lynqv1.LynqNodeSpec)
		// availableAfterFix reports the Deployment available after the fix is applied.
		availableAfterFix bool
		wantImage         string
		wantReady         bool
		wantFailed        int32
		wantReadyReason   string
		wantDegraded      bool
		wantTimeoutEvent  bool
	}{
		{
			name:              "spec fixed with a valid image and pods become available",
			fix:               setImage(goodImage, 120),
			availableAfterFix: true,
			wantImage:         goodImage,
			wantReady:         true,
			wantReadyReason:   "Reconciled",
		},
		{
			name:            "spec fixed but the new rollout is still in progress: a fresh timeout, not failed",
			fix:             setImage(goodImage, 120),
			wantImage:       goodImage,
			wantReady:       false,
			wantReadyReason: ReasonNotAllResourcesReady,
		},
		{
			name:              "pods become available late without a spec change",
			availableAfterFix: true,
			wantImage:         badImage,
			wantReady:         true,
			wantReadyReason:   "Reconciled",
		},
		{
			name:             "spec fixed but the new rollout never becomes ready times out again",
			fix:              setImage(goodImage, 1),
			wantImage:        goodImage,
			wantReady:        false,
			wantFailed:       1,
			wantReadyReason:  ReasonResourcesFailed,
			wantDegraded:     true,
			wantTimeoutEvent: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// Given a Deployment with a bad image that timed out
			spec := lynqv1.LynqNodeSpec{Deployments: []lynqv1.TResource{scenarioDeployment(deployID, deployName, true, 1)}}
			setImage(badImage, 1)(&spec)
			s := newNodeSpecScenario(t, spec)
			s.reconcile()
			time.Sleep(1100 * time.Millisecond)
			node := s.reconcile()
			require.Equal(t, int32(1), node.Status.FailedResources, "the bad image must have timed out")
			assertNodeCondition(t, node, ConditionTypeReady, metav1.ConditionFalse, ReasonResourcesFailed)
			assertNodeCondition(t, node, ConditionTypeDegraded, metav1.ConditionTrue, ReasonResourceFailures)
			require.NotEmpty(t, eventsWithReason(s.drainEvents(), "ReadinessTimeout"))

			// When the template is fixed (and/or the pods become available)
			if tc.fix != nil {
				s.updateSpec(tc.fix)
				s.reconcile()
			}
			if tc.availableAfterFix {
				s.setDeploymentAvailable(deployName, 1)
			}
			if tc.wantTimeoutEvent {
				time.Sleep(1100 * time.Millisecond)
			}
			node = s.reconcile()

			// Then the live Deployment carries the expected image
			d := s.deployment(deployName)
			require.NotNil(t, d)
			assert.Equal(t, tc.wantImage, d.Spec.Template.Spec.Containers[0].Image)

			// And the node reflects the recovery (or the new failure)
			assert.Equal(t, tc.wantFailed, node.Status.FailedResources)
			assertNodeCondition(t, node, ConditionTypeReady, conditionStatusFor(tc.wantReady), tc.wantReadyReason)
			if tc.wantDegraded {
				assertNodeCondition(t, node, ConditionTypeDegraded, metav1.ConditionTrue, ReasonResourceFailures)
			} else {
				assertNodeCondition(t, node, ConditionTypeDegraded, metav1.ConditionFalse, "Healthy")
			}
			assert.Equal(t, tc.wantTimeoutEvent, len(eventsWithReason(s.drainEvents(), "ReadinessTimeout")) > 0)
		})
	}
}

// =============================================================================
// Template rendering errors
// =============================================================================

// A template that references a missing variable degrades the node and applies nothing.
func TestLynqNodeStatus_TemplateReferencingMissingVariable(t *testing.T) {
	badName := scenarioConfigMap("test-config", "", map[string]interface{}{"tenant-id": "{{ .uid }}"})
	badName.Spec.SetName("{{ .nonExistentVar }}-config")
	cases := []struct {
		name          string
		configMaps    []lynqv1.TResource
		wantAbsent    []string
		wantPresent   []string
		wantReady     int32
		wantFailed    int32
		wantSkipped   int32
		wantRenderErr int
	}{
		{
			name: "missing variable in data",
			configMaps: []lynqv1.TResource{scenarioConfigMap("test-config", scenarioNodeName+"-config",
				map[string]interface{}{"tenant-id": "{{ .uid }}", "missing-value": "{{ .nonExistentVar }}"})},
			wantAbsent:    []string{"test-node-config"},
			wantFailed:    1,
			wantRenderErr: 1,
		},
		{
			name:          "missing variable in spec.metadata.name",
			configMaps:    []lynqv1.TResource{badName},
			wantAbsent:    []string{"-config", "test-node-config"},
			wantFailed:    1,
			wantRenderErr: 1,
		},
		{
			name: "a sibling without the bad reference is still applied",
			configMaps: []lynqv1.TResource{
				scenarioConfigMap("bad-config", scenarioNodeName+"-bad", map[string]interface{}{"v": "{{ .nonExistentVar }}"}),
				scenarioConfigMap("good-config", scenarioNodeName+"-good", map[string]interface{}{"v": "{{ .uid }}"}),
			},
			wantAbsent:    []string{"test-node-bad"},
			wantPresent:   []string{"test-node-good"},
			wantReady:     1,
			wantFailed:    1,
			wantRenderErr: 1,
		},
		{
			name: "a dependent of the failed render is DependencySkipped",
			configMaps: []lynqv1.TResource{
				scenarioConfigMap("bad-config", scenarioNodeName+"-bad", map[string]interface{}{"v": "{{ .nonExistentVar }}"}),
				scenarioConfigMap("after-bad", scenarioNodeName+"-after", map[string]interface{}{"v": "x"}, "bad-config"),
			},
			wantAbsent:    []string{"test-node-bad", "test-node-after"},
			wantFailed:    1,
			wantSkipped:   1,
			wantRenderErr: 1,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// Given a LynqNode whose template references a variable the hub does not provide
			s := newNodeSpecScenario(t, lynqv1.LynqNodeSpec{ConfigMaps: tc.configMaps})

			// When it is reconciled
			node := s.reconcile()

			// Then the node is Degraded with failed resources
			assert.Equal(t, tc.wantFailed, node.Status.FailedResources)
			assert.Equal(t, tc.wantReady, node.Status.ReadyResources)
			assert.Equal(t, tc.wantSkipped, node.Status.SkippedResources)
			assertNodeCondition(t, node, ConditionTypeReady, metav1.ConditionFalse, ReasonResourcesFailed)
			assertNodeCondition(t, node, ConditionTypeDegraded, metav1.ConditionTrue, ReasonResourceFailures)
			degraded := conditionOf(node, ConditionTypeDegraded)
			assert.Contains(t, strings.ToLower(degraded.Message), "failed")

			// And the broken resource is not applied
			for _, name := range tc.wantAbsent {
				assert.Nil(t, s.configMap(name), "ConfigMap %q must not be created", name)
			}
			for _, name := range tc.wantPresent {
				assert.NotNil(t, s.configMap(name), "ConfigMap %q must be created", name)
			}

			// And the render error is reported as an event
			assert.Len(t, eventsWithReason(s.drainEvents(), "TemplateRenderError"), tc.wantRenderErr)
		})
	}
}
