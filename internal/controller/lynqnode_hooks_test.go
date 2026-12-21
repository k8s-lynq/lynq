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
	"strings"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus/testutil"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	batchv1 "k8s.io/api/batch/v1"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/tools/record"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/metrics"
	"github.com/k8s-lynq/lynq/internal/render"
)

// hookJobSpec is a minimal Job a hook can run.
func hookJobSpec(command string) unstructured.Unstructured {
	return unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "batch/v1",
		"kind":       "Job",
		"spec": map[string]interface{}{
			"template": map[string]interface{}{
				"spec": map[string]interface{}{
					"restartPolicy": "Never",
					"containers": []interface{}{map[string]interface{}{
						"name":    "hook",
						"image":   "busybox",
						"command": []interface{}{"sh", "-c", command},
					}},
				},
			},
		},
	}}
}

func hookTestNode(hooks *lynqv1.LifecycleHooks) *lynqv1.LynqNode {
	return &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "acme-web",
			Namespace: "default",
			UID:       "node-uid-1",
			Annotations: map[string]string{
				"lynq.sh/hostOrUrl": "acme.example.com",
				"lynq.sh/activate":  "true",
				"lynq.sh/extra":     `{"plan":"basic"}`,
				"lynq.sh/hubId":     "hub",
			},
			Finalizers: []string{LynqNodeFinalizer},
		},
		Spec: lynqv1.LynqNodeSpec{
			UID:         "acme",
			TemplateRef: "web",
			ConfigMaps: []lynqv1.TResource{{
				ID:           "cm",
				NameTemplate: "acme-cm",
				Spec: unstructured.Unstructured{Object: map[string]interface{}{
					"apiVersion": "v1", "kind": "ConfigMap", "data": map[string]interface{}{"k": "v"},
				}},
			}},
			Hooks: hooks,
		},
	}
}

type hookHarness struct {
	t        *testing.T
	ctx      context.Context
	c        client.Client
	r        *LynqNodeReconciler
	recorder *record.FakeRecorder
	key      client.ObjectKey
}

func newHookHarness(t *testing.T, objs ...client.Object) *hookHarness {
	t.Helper()
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))
	require.NoError(t, corev1.AddToScheme(scheme))
	require.NoError(t, batchv1.AddToScheme(scheme))
	c := fake.NewClientBuilder().WithScheme(scheme).
		WithObjects(objs...).
		WithStatusSubresource(&lynqv1.LynqNode{}, &batchv1.Job{}).
		Build()
	recorder := record.NewFakeRecorder(200)
	return &hookHarness{
		t:        t,
		ctx:      context.Background(),
		c:        c,
		r:        &LynqNodeReconciler{Client: c, Scheme: scheme, Recorder: recorder},
		recorder: recorder,
		key:      client.ObjectKey{Namespace: "default", Name: "acme-web"},
	}
}

func (h *hookHarness) node() *lynqv1.LynqNode {
	h.t.Helper()
	node := &lynqv1.LynqNode{}
	require.NoError(h.t, h.c.Get(h.ctx, h.key, node))
	return node
}

func (h *hookHarness) drive(afterApply, resourcesReady bool) applyHookVerdict {
	h.t.Helper()
	node := h.node()
	vars, err := nodeTemplateVariables(node)
	require.NoError(h.t, err)
	verdict, err := h.r.driveApplyHooks(h.ctx, node, vars, afterApply, resourcesReady)
	require.NoError(h.t, err)
	return verdict
}

func (h *hookHarness) jobs() []batchv1.Job {
	h.t.Helper()
	list := &batchv1.JobList{}
	require.NoError(h.t, h.c.List(h.ctx, list, client.InNamespace("default")))
	return list.Items
}

func (h *hookHarness) finishJob(name string, condType batchv1.JobConditionType, reason string) {
	h.t.Helper()
	job := &batchv1.Job{}
	require.NoError(h.t, h.c.Get(h.ctx, client.ObjectKey{Namespace: "default", Name: name}, job))
	now := metav1.Now()
	job.Status.Conditions = append(job.Status.Conditions, batchv1.JobCondition{
		Type: condType, Status: corev1.ConditionTrue, Reason: reason, LastTransitionTime: now,
	})
	if condType == batchv1.JobComplete {
		job.Status.CompletionTime = &now
	}
	require.NoError(h.t, h.c.Status().Update(h.ctx, job))
}

func (h *hookHarness) setAnnotation(key, value string) {
	h.t.Helper()
	node := h.node()
	node.Annotations[key] = value
	require.NoError(h.t, h.c.Update(h.ctx, node))
}

func (h *hookHarness) changeRow(plan string) {
	h.t.Helper()
	h.setAnnotation("lynq.sh/extra", `{"plan":"`+plan+`"}`)
}

func TestApplyHooks_NodeWithoutHooksIsUntouched(t *testing.T) {
	h := newHookHarness(t, hookTestNode(nil))
	jobLists := 0
	h.r.Client = interceptor.NewClient(h.c.(client.WithWatch), interceptor.Funcs{
		List: func(ctx context.Context, c client.WithWatch, list client.ObjectList, opts ...client.ListOption) error {
			if _, ok := list.(*batchv1.JobList); ok {
				jobLists++
			}
			return c.List(ctx, list, opts...)
		},
	})
	h.r.apiReader = h.r.Client
	rv := h.node().ResourceVersion

	verdict := h.drive(false, false)

	assert.False(t, verdict.active, "a node without apply hooks must not be gated")
	assert.Nil(t, h.node().Status.Hooks, "a node without apply hooks must not get hook status")
	assert.Equal(t, rv, h.node().ResourceVersion)
	assert.Zero(t, jobLists)
	assert.Empty(t, h.jobs())
}

func TestApplyHooks_RevisionGoesThroughPreApplyApplyAndPostApply(t *testing.T) {
	h := newHookHarness(t, hookTestNode(&lynqv1.LifecycleHooks{
		PreApply:  []lynqv1.THook{{ID: "migrate", Spec: hookJobSpec("migrate")}},
		PostApply: []lynqv1.THook{{ID: "smoke", Spec: hookJobSpec("smoke")}},
	}))

	// Given a new revision, record the preApply Job name before creating the Job.
	verdict := h.drive(false, false)
	require.True(t, verdict.active)
	assert.False(t, verdict.allowApply, "nothing is applied while preApply runs")
	assert.True(t, verdict.running)
	hs := h.node().Status.Hooks
	require.NotNil(t, hs)
	assert.Equal(t, lynqv1.HookPhasePreApply, hs.Phase)
	require.NotNil(t, hs.Current)
	migrateJob := hs.Current.Job
	require.Nil(t, hs.Current.StartedAt)
	require.Empty(t, h.jobs())
	require.False(t, h.drive(false, false).allowApply)
	jobs := h.jobs()
	require.Len(t, jobs, 1)
	assert.Equal(t, migrateJob, jobs[0].Name)
	assert.Equal(t, "migrate", jobs[0].Labels[render.LabelHookID])
	assert.True(t, metav1.IsControlledBy(&jobs[0], h.node()), "apply hook Jobs are owned by the node")
	require.NotNil(t, jobs[0].Spec.ActiveDeadlineSeconds)
	assert.Equal(t, int64(600), *jobs[0].Spec.ActiveDeadlineSeconds, "timeoutSeconds becomes activeDeadlineSeconds")

	// Polling a running Job writes nothing and creates nothing.
	rv := h.node().ResourceVersion
	h.drive(false, false)
	assert.Equal(t, rv, h.node().ResourceVersion, "an unchanged hook phase must not write")
	assert.Len(t, h.jobs(), 1)

	// When the migration succeeds, the revision may be applied.
	h.finishJob(migrateJob, batchv1.JobComplete, "")
	verdict = h.drive(false, false)
	assert.True(t, verdict.allowApply)
	assert.False(t, verdict.ready, "not Ready before postApply")
	assert.Equal(t, lynqv1.HookPhaseApplying, h.node().Status.Hooks.Phase)

	// Resources not Ready yet: postApply does not start.
	verdict = h.drive(true, false)
	assert.True(t, verdict.allowApply)
	assert.Len(t, h.jobs(), 1)

	// Resources Ready: postApply is recorded and starts on the following reconcile.
	verdict = h.drive(true, true)
	assert.True(t, verdict.allowApply, "a running postApply keeps the revision applied")
	assert.False(t, verdict.ready)
	hs = h.node().Status.Hooks
	assert.Equal(t, lynqv1.HookPhasePostApply, hs.Phase)
	smokeJob := hs.Current.Job
	require.Nil(t, hs.Current.StartedAt)
	require.Len(t, h.jobs(), 1)
	require.False(t, h.drive(true, true).ready)

	// postApply succeeds: the revision is Synced and the node may be Ready.
	h.finishJob(smokeJob, batchv1.JobComplete, "")
	verdict = h.drive(true, true)
	assert.True(t, verdict.ready)
	hs = h.node().Status.Hooks
	assert.Equal(t, lynqv1.HookPhaseSynced, hs.Phase)
	assert.Equal(t, hs.Revision, hs.CompletedRevision)
	assert.Nil(t, hs.Current)

	// A later reconcile of the same revision (force-reapply, drift) runs no hook.
	rv = h.node().ResourceVersion
	verdict = h.drive(true, true)
	assert.True(t, verdict.ready)
	assert.Equal(t, rv, h.node().ResourceVersion)
	assert.Len(t, h.jobs(), 2)
}

func TestApplyHooks_FailedPreApplyHoldsTheRevisionUntilRetried(t *testing.T) {
	h := newHookHarness(t, hookTestNode(&lynqv1.LifecycleHooks{
		PreApply: []lynqv1.THook{{ID: "migrate", Spec: hookJobSpec("migrate")}},
	}))
	h.drive(false, false)
	h.drive(false, false)
	firstJob := h.node().Status.Hooks.Current.Job

	// When the migration fails, the revision is never applied and the node is failed.
	h.finishJob(firstJob, batchv1.JobFailed, "BackoffLimitExceeded")
	verdict := h.drive(false, false)
	assert.False(t, verdict.allowApply)
	assert.True(t, verdict.failed)
	assert.Equal(t, lynqv1.HookPhaseFailed, h.node().Status.Hooks.Phase)
	assert.Equal(t, 1.0, testutil.ToFloat64(metrics.LynqNodeHookFailed.WithLabelValues("acme-web", "default", "preapply", "migrate")))

	// Lynq does not retry an apply hook by itself.
	h.drive(false, false)
	assert.Len(t, h.jobs(), 1)

	// A retry request re-runs it as attempt 2.
	h.setAnnotation(lynqv1.AnnotationRetryHooks, "1")
	verdict = h.drive(false, false)
	assert.False(t, verdict.failed)
	hs := h.node().Status.Hooks
	assert.Equal(t, lynqv1.HookPhasePreApply, hs.Phase)
	assert.Equal(t, int32(2), hs.Current.Attempt)
	assert.Equal(t, "1", hs.RetryToken)
	assert.NotEqual(t, firstJob, hs.Current.Job)
	assert.Equal(t, 0.0, testutil.ToFloat64(metrics.LynqNodeHookFailed.WithLabelValues("acme-web", "default", "preapply", "migrate")))

	// The same token is not acted on twice.
	h.drive(false, false)
	h.finishJob(hs.Current.Job, batchv1.JobFailed, "BackoffLimitExceeded")
	h.drive(false, false)
	h.drive(false, false)
	assert.Equal(t, lynqv1.HookPhaseFailed, h.node().Status.Hooks.Phase)
}

func TestApplyHooks_FinishedJobRemovedByTTLIsNotRecreated(t *testing.T) {
	spec := hookJobSpec("migrate")
	require.NoError(t, unstructured.SetNestedField(spec.Object, int64(0), "spec", "ttlSecondsAfterFinished"))
	h := newHookHarness(t, hookTestNode(&lynqv1.LifecycleHooks{
		PreApply: []lynqv1.THook{{ID: "migrate", Spec: spec}},
	}))
	h.r.apiReader = h.c
	stale := h.node()
	h.drive(false, false)
	h.drive(false, false)
	jobs := h.jobs()
	require.Len(t, jobs, 1)
	require.NotNil(t, h.node().Status.Hooks.Current.StartedAt)

	h.finishJob(jobs[0].Name, batchv1.JobComplete, "")
	require.NoError(t, h.c.Delete(h.ctx, &jobs[0]))

	vars, err := nodeTemplateVariables(stale)
	require.NoError(t, err)
	staleVerdict, err := h.r.driveApplyHooks(h.ctx, stale, vars, false, false)
	require.NoError(t, err)
	require.True(t, staleVerdict.stale)
	require.Empty(t, h.jobs())
	require.NotNil(t, h.node().Status.Hooks.Current.StartedAt)

	verdict := h.drive(false, false)
	assert.Empty(t, h.jobs())
	assert.True(t, verdict.failed)
	assert.Contains(t, h.node().Status.Hooks.Message, "missing")
	h.drive(false, false)
	assert.Empty(t, h.jobs())
}

func TestApplyHooks_TemplateErrorFailsTheHookInsteadOfRetryingForever(t *testing.T) {
	h := newHookHarness(t, hookTestNode(&lynqv1.LifecycleHooks{
		PreApply: []lynqv1.THook{{ID: "migrate", Spec: hookJobSpec("migrate {{ .noSuchColumn }}")}},
	}))

	// The recorded hook fails when rendered, without creating a Job.
	h.drive(false, false)
	verdict := h.drive(false, false)

	assert.False(t, verdict.allowApply)
	assert.True(t, verdict.failed, "a hook that cannot be rendered degrades the node like a failed Job")
	assert.Empty(t, h.jobs())
	hs := h.node().Status.Hooks
	assert.Equal(t, lynqv1.HookPhaseFailed, hs.Phase)
	assert.Contains(t, hs.Message, hookResultRenderError)
	assert.Contains(t, drainEvents(h.recorder), "could not be rendered")
	assert.Equal(t, 1.0, testutil.ToFloat64(metrics.LynqNodeHookFailed.WithLabelValues("acme-web", "default", "preapply", "migrate")))
}

func TestDeleteHooks_TemplateErrorIsRetriedWithBackoff(t *testing.T) {
	h := newHookHarness(t, deletingNode(&lynqv1.LifecycleHooks{
		PostDelete: []lynqv1.THook{{ID: "drop", Spec: hookJobSpec("drop {{ .noSuchColumn }}")}},
	}))

	done, requeue := h.driveDelete(func(context.Context) error { return nil })

	assert.False(t, done, "the finalizer stays while the delete hook cannot run")
	assert.Equal(t, deleteHookBackoffBase, requeue)
	assert.Empty(t, h.jobs())
}

func TestApplyHooks_TimeoutIsReportedAsTimedOut(t *testing.T) {
	h := newHookHarness(t, hookTestNode(&lynqv1.LifecycleHooks{
		PreApply: []lynqv1.THook{{ID: "migrate", Spec: hookJobSpec("sleep 9999"), TimeoutSeconds: 5}},
	}))
	h.drive(false, false)
	h.drive(false, false)
	job := h.node().Status.Hooks.Current.Job

	h.finishJob(job, batchv1.JobFailed, batchv1.JobReasonDeadlineExceeded)
	verdict := h.drive(false, false)

	assert.True(t, verdict.failed)
	assert.Contains(t, h.node().Status.Hooks.Message, "timeout")
	assert.Contains(t, drainEvents(h.recorder), "HookTimedOut")
}

func TestApplyHooks_IgnoredFailureLetsTheRevisionThrough(t *testing.T) {
	h := newHookHarness(t, hookTestNode(&lynqv1.LifecycleHooks{
		PreApply: []lynqv1.THook{{ID: "warm-cache", Spec: hookJobSpec("warm"), FailurePolicy: lynqv1.HookFailurePolicyIgnore}},
	}))
	h.drive(false, false)
	h.drive(false, false)
	h.finishJob(h.node().Status.Hooks.Current.Job, batchv1.JobFailed, "BackoffLimitExceeded")

	verdict := h.drive(false, false)

	assert.True(t, verdict.allowApply)
	assert.False(t, verdict.failed)
	assert.Equal(t, lynqv1.HookPhaseApplying, h.node().Status.Hooks.Phase)
}

func TestApplyHooks_RunningHookIsNotInterruptedByANewRevision(t *testing.T) {
	h := newHookHarness(t, hookTestNode(&lynqv1.LifecycleHooks{
		PreApply: []lynqv1.THook{
			{ID: "migrate", Spec: hookJobSpec("migrate")},
			{ID: "seed", Spec: hookJobSpec("seed")},
		},
	}))
	h.drive(false, false)
	h.drive(false, false)
	oldRevision := h.node().Status.Hooks.Revision
	oldJob := h.node().Status.Hooks.Current.Job

	// Given a row update while the first revision's migration runs.
	h.changeRow("pro")
	verdict := h.drive(false, false)
	assert.False(t, verdict.allowApply, "neither revision is applied while the old migration runs")
	assert.Equal(t, oldRevision, h.node().Status.Hooks.Revision)
	assert.Len(t, h.jobs(), 1, "the old Job is not killed or replaced")

	// When the old migration finishes, the new revision starts from its own first hook; the old
	// revision's second hook never runs and the old revision is never applied.
	h.finishJob(oldJob, batchv1.JobComplete, "")
	verdict = h.drive(false, false)
	assert.False(t, verdict.allowApply)
	h.drive(false, false)
	hs := h.node().Status.Hooks
	assert.NotEqual(t, oldRevision, hs.Revision)
	assert.Equal(t, lynqv1.HookPhasePreApply, hs.Phase)
	assert.Equal(t, "migrate", hs.Current.ID)
	for _, job := range h.jobs() {
		assert.NotEqual(t, "seed", job.Labels[render.LabelHookID], "the superseded revision's next hook must not start")
	}
}

func TestApplyHooks_RemovingRunningHookWaitsForItsJob(t *testing.T) {
	for _, tc := range []struct {
		name        string
		replacement *lynqv1.LifecycleHooks
		finish      batchv1.JobConditionType
		lostStatus  bool
	}{
		{
			name: "replacement waits and runs once under the new revision",
			replacement: &lynqv1.LifecycleHooks{
				PreApply: []lynqv1.THook{{ID: "seed", Spec: hookJobSpec("seed")}},
			},
			finish: batchv1.JobComplete,
		},
		{
			name:   "removing all apply hooks still holds resources until the old Job fails",
			finish: batchv1.JobFailed,
		},
		{
			name: "replacement waits when the old Job start was never recorded",
			replacement: &lynqv1.LifecycleHooks{
				PreApply: []lynqv1.THook{{ID: "seed", Spec: hookJobSpec("seed")}},
			},
			finish:     batchv1.JobComplete,
			lostStatus: true,
		},
		{
			name:       "removing all hooks waits when the old Job start was never recorded",
			finish:     batchv1.JobFailed,
			lostStatus: true,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newHookHarness(t, hookTestNode(&lynqv1.LifecycleHooks{
				PreApply: []lynqv1.THook{{ID: "migrate", Spec: hookJobSpec("migrate")}},
			}))
			require.True(t, h.drive(false, false).running)
			node := h.node()
			oldRevision := node.Status.Hooks.Revision
			oldJob := node.Status.Hooks.Current.Job

			if tc.lostStatus {
				h.r.Client = interceptor.NewClient(h.c.(client.WithWatch), interceptor.Funcs{
					SubResourcePatch: func(context.Context, client.Client, string, client.Object, client.Patch, ...client.SubResourcePatchOption) error {
						return errors.NewServiceUnavailable("lost hook start status")
					},
				})
				vars, err := nodeTemplateVariables(node)
				require.NoError(t, err)
				_, err = h.r.driveApplyHooks(h.ctx, node, vars, false, false)
				require.ErrorContains(t, err, "lost hook start status")
				h.r.Client = h.c
				h.r.apiReader = h.c
				require.Nil(t, h.node().Status.Hooks.Current.StartedAt)
			} else {
				require.True(t, h.drive(false, false).running)
			}
			node = h.node()
			node.Spec.Hooks = tc.replacement
			newRevision := nodeRevision(node)
			require.NotEqual(t, oldRevision, newRevision)
			require.NoError(t, h.c.Update(h.ctx, node))

			verdict := h.drive(false, false)
			require.True(t, verdict.active && verdict.running && !verdict.allowApply)
			assert.Equal(t, oldRevision, h.node().Status.Hooks.Revision)
			require.Len(t, h.jobs(), 1)
			assert.Equal(t, oldJob, h.jobs()[0].Name)

			h.finishJob(oldJob, tc.finish, "")
			verdict = h.drive(false, false)
			if tc.replacement == nil {
				assert.False(t, verdict.active, "resources are no longer gated after the old Job terminates")
				assert.Nil(t, h.node().Status.Hooks.Current)
				assert.Len(t, h.jobs(), 1)
				return
			}

			require.True(t, verdict.running && !verdict.allowApply)
			require.True(t, h.drive(false, false).running)
			run := h.node().Status.Hooks.Current
			require.NotNil(t, run)
			wantJob := render.HookJobName(node.Name, lynqv1.HookStagePreApply, "seed", newRevision, 1)
			require.Equal(t, wantJob, run.Job)
			h.finishJob(wantJob, batchv1.JobComplete, "")
			require.True(t, h.drive(false, false).allowApply)
			require.True(t, h.drive(true, true).ready)
			assert.True(t, h.drive(false, false).ready)
			assert.Len(t, h.jobs(), 2)
			assert.Equal(t, 1, strings.Count(drainEvents(h.recorder), "hook 'seed' started"))
		})
	}
}

func TestApplyHooks_RemovingHookBeforeItsJobIsCreatedLetsResourcesApply(t *testing.T) {
	h := newHookHarness(t, hookTestNode(&lynqv1.LifecycleHooks{
		PreApply: []lynqv1.THook{{ID: "migrate", Spec: hookJobSpec("migrate")}},
	}))
	h.r.apiReader = h.c
	require.True(t, h.drive(false, false).running)
	node := h.node()
	require.NotEmpty(t, node.Status.Hooks.Current.Job)
	require.Empty(t, h.jobs())

	node.Spec.Hooks = nil
	require.NoError(t, h.c.Update(h.ctx, node))

	assert.False(t, h.drive(false, false).active)
	assert.Nil(t, h.node().Status.Hooks.Current)
	assert.Empty(t, h.jobs())
}

func TestApplyHooks_NewRevisionAfterFailureStartsOver(t *testing.T) {
	h := newHookHarness(t, hookTestNode(&lynqv1.LifecycleHooks{
		PreApply: []lynqv1.THook{{ID: "migrate", Spec: hookJobSpec("migrate")}},
	}))
	h.drive(false, false)
	h.drive(false, false)
	h.finishJob(h.node().Status.Hooks.Current.Job, batchv1.JobFailed, "BackoffLimitExceeded")
	h.drive(false, false)
	require.Equal(t, lynqv1.HookPhaseFailed, h.node().Status.Hooks.Phase)

	h.changeRow("pro")
	verdict := h.drive(false, false)

	assert.False(t, verdict.failed, "a new revision is the fix path")
	assert.Equal(t, lynqv1.HookPhasePreApply, h.node().Status.Hooks.Phase)
	assert.Equal(t, 0.0, testutil.ToFloat64(metrics.LynqNodeHookFailed.WithLabelValues("acme-web", "default", "preapply", "migrate")))
}

func TestApplyHooks_DeleteHookChangeDoesNotChangeTheRevision(t *testing.T) {
	node := hookTestNode(&lynqv1.LifecycleHooks{
		PreApply:   []lynqv1.THook{{ID: "migrate", Spec: hookJobSpec("migrate")}},
		PostDelete: []lynqv1.THook{{ID: "drop", Spec: hookJobSpec("drop v1")}},
	})
	before := nodeRevision(node)

	node.Spec.Hooks.PostDelete[0].Spec = hookJobSpec("drop v2")
	assert.Equal(t, before, nodeRevision(node), "editing a delete hook must not re-run apply hooks")

	node.Spec.Hooks.PreApply[0].Spec = hookJobSpec("migrate v2")
	assert.NotEqual(t, before, nodeRevision(node), "editing an apply hook is a new revision")
}

// --- delete hooks ---

func (h *hookHarness) driveDelete(cleanup func(context.Context) error) (bool, time.Duration) {
	h.t.Helper()
	done, requeue, err := h.r.driveDeleteHooks(h.ctx, h.node(), cleanup)
	require.NoError(h.t, err)
	return done, requeue
}

func deletingNode(hooks *lynqv1.LifecycleHooks) *lynqv1.LynqNode {
	node := hookTestNode(hooks)
	now := metav1.Now()
	node.DeletionTimestamp = &now
	node.Annotations[lynqv1.AnnotationDeleteReason] = lynqv1.DeleteReasonDeactivated
	node.Status.AppliedResources = []string{"ConfigMap/default/acme-cm@cm"}
	return node
}

func TestDeleteHooks_RunAroundCleanupBeforeTheFinalizerGoes(t *testing.T) {
	node := deletingNode(&lynqv1.LifecycleHooks{
		PreDelete:  []lynqv1.THook{{ID: "backup", Spec: hookJobSpec("backup {{ .deleteReason }}")}},
		PostDelete: []lynqv1.THook{{ID: "drop-branch", Spec: hookJobSpec("drop {{ .uid }}")}},
	})
	h := newHookHarness(t, node, &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: "default"}})
	cleanups := 0
	cleanup := func(context.Context) error { cleanups++; return nil }

	// preDelete runs first; nothing is cleaned up yet.
	done, _ := h.driveDelete(cleanup)
	assert.False(t, done)
	assert.Equal(t, 0, cleanups)
	hs := h.node().Status.Hooks
	assert.Equal(t, lynqv1.HookPhasePreDelete, hs.Phase)
	backup := &batchv1.Job{}
	require.NoError(t, h.c.Get(h.ctx, client.ObjectKey{Namespace: "default", Name: hs.Current.Job}, backup))
	assert.Empty(t, backup.OwnerReferences, "delete hook Jobs must survive foreground deletion of the node")
	require.NotNil(t, backup.Spec.TTLSecondsAfterFinished)
	assert.Equal(t, []string{"sh", "-c", "backup deactivated"}, backup.Spec.Template.Spec.Containers[0].Command,
		".deleteReason carries the hub's reason")

	// preDelete done: cleanup runs once, then postDelete starts.
	h.finishJob(hs.Current.Job, batchv1.JobComplete, "")
	done, _ = h.driveDelete(cleanup)
	assert.False(t, done)
	assert.Equal(t, 1, cleanups)
	hs = h.node().Status.Hooks
	assert.Equal(t, lynqv1.HookPhasePostDelete, hs.Phase)

	// While postDelete runs, the cleanup does not run again.
	h.driveDelete(cleanup)
	assert.Equal(t, 1, cleanups)

	h.finishJob(hs.Current.Job, batchv1.JobComplete, "")
	done, _ = h.driveDelete(cleanup)
	assert.True(t, done, "the finalizer may go once postDelete succeeded")
}

func TestDeleteHooks_FailedHookIsRetriedAfterBackoff(t *testing.T) {
	node := deletingNode(&lynqv1.LifecycleHooks{
		PostDelete: []lynqv1.THook{{ID: "drop-branch", Spec: hookJobSpec("drop")}},
	})
	h := newHookHarness(t, node, &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: "default"}})
	cleanup := func(context.Context) error { return nil }

	h.driveDelete(cleanup) // cleanup + postDelete attempt 1
	first := h.node().Status.Hooks.Current.Job
	h.finishJob(first, batchv1.JobFailed, "BackoffLimitExceeded")

	done, requeue := h.driveDelete(cleanup)
	assert.False(t, done, "a failed delete hook holds the finalizer")
	assert.InDelta(t, deleteHookBackoffBase.Seconds(), requeue.Seconds(), 1)
	assert.Len(t, h.jobs(), 1, "no new attempt before the backoff elapsed")

	// Once the backoff elapsed, attempt 2 starts.
	n := h.node()
	past := metav1.NewTime(time.Now().Add(-time.Minute))
	n.Status.Hooks.Current.FinishedAt = &past
	require.NoError(t, h.c.Status().Update(h.ctx, n))
	done, _ = h.driveDelete(cleanup)
	assert.False(t, done)
	assert.Equal(t, int32(2), h.node().Status.Hooks.Current.Attempt)
	assert.Len(t, h.jobs(), 2)
}

func TestDeleteHooks_AreSkipped(t *testing.T) {
	hooks := &lynqv1.LifecycleHooks{PostDelete: []lynqv1.THook{{ID: "drop-branch", Spec: hookJobSpec("drop")}}}
	tests := []struct {
		name  string
		setup func(node *lynqv1.LynqNode, ns *corev1.Namespace)
	}{
		{
			name: "when the node never applied anything",
			setup: func(node *lynqv1.LynqNode, _ *corev1.Namespace) {
				node.Status.AppliedResources = nil
			},
		},
		{
			name: "when lynq.sh/skip-hooks is true",
			setup: func(node *lynqv1.LynqNode, _ *corev1.Namespace) {
				node.Annotations[lynqv1.AnnotationSkipHooks] = "true"
			},
		},
		{
			name: "when the namespace is terminating",
			setup: func(_ *lynqv1.LynqNode, ns *corev1.Namespace) {
				now := metav1.Now()
				ns.DeletionTimestamp = &now
				ns.Finalizers = []string{"kubernetes"}
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			node := deletingNode(hooks)
			ns := &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: "default"}}
			tt.setup(node, ns)
			h := newHookHarness(t, node, ns)
			cleanups := 0

			done, _ := h.driveDelete(func(context.Context) error { cleanups++; return nil })

			assert.True(t, done)
			assert.Equal(t, 1, cleanups, "resources are still cleaned up")
			assert.Empty(t, h.jobs())
			assert.Contains(t, drainEvents(h.recorder), "HookSkipped")
		})
	}
}

func TestHookJobName_StaysWithinLabelLimit(t *testing.T) {
	long := "a-very-long-customer-identifier-that-goes-on-and-on-web-application"
	name := render.HookJobName(long, lynqv1.HookStagePostDelete, "drop-branch", "0123456789abcdef", 3)
	assert.LessOrEqual(t, len(name), 63)
	assert.NotEqual(t, name, render.HookJobName(long, lynqv1.HookStagePostDelete, "drop-branch", "0123456789abcdef", 4),
		"attempts must get different names after shortening")
}

func drainEvents(recorder *record.FakeRecorder) string {
	var all string
	for {
		select {
		case e := <-recorder.Events:
			all += e + "\n"
		default:
			return all
		}
	}
}

// --- hub delete reason ---

func TestHubRecordsDeleteReasonBeforeDeleting(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))
	node := hookTestNode(nil)
	c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(node).Build()
	r := &LynqHubReconciler{Client: c, Scheme: scheme}

	live := &lynqv1.LynqNode{}
	require.NoError(t, c.Get(context.Background(), client.ObjectKeyFromObject(node), live))
	require.NoError(t, r.deleteLynqNodeWithReason(context.Background(), live, lynqv1.DeleteReasonDeactivated))

	after := &lynqv1.LynqNode{}
	err := c.Get(context.Background(), client.ObjectKeyFromObject(node), after)
	require.False(t, errors.IsNotFound(err), "the finalizer keeps the node while it is cleaned up")
	assert.False(t, after.DeletionTimestamp.IsZero(), "the node is deleted")
	assert.Equal(t, lynqv1.DeleteReasonDeactivated, after.Annotations[lynqv1.AnnotationDeleteReason])
}

func TestNodeDeleteReason(t *testing.T) {
	forms := map[string]*lynqv1.LynqForm{"web": {}}
	inactive := map[string]struct{}{"globex": {}}
	tests := []struct {
		name, form, uid, want string
	}{
		{"the form no longer references the hub", "worker", "acme", lynqv1.DeleteReasonFormUnlinked},
		{"the row is still there but inactive", "web", "globex", lynqv1.DeleteReasonDeactivated},
		{"the row is gone", "web", "acme", lynqv1.DeleteReasonRowDeleted},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, nodeDeleteReason(tt.form, tt.uid, forms, inactive))
		})
	}
}

func TestApplyHooks_StaleNodeDoesNotRecordAFinishedHookTwice(t *testing.T) {
	h := newHookHarness(t, hookTestNode(&lynqv1.LifecycleHooks{
		PostApply: []lynqv1.THook{{ID: "smoke", Spec: hookJobSpec("smoke")}},
	}))
	h.drive(false, false)
	h.drive(true, true)
	h.drive(true, true)
	smokeJob := h.node().Status.Hooks.Current.Job
	succeeded := metrics.HookRunsTotal.WithLabelValues("default", "postapply", "smoke", hookResultSucceeded)
	before := testutil.ToFloat64(succeeded)

	// Given a cache that still shows the smoke run in flight after it was recorded,
	stale := h.node()
	h.finishJob(smokeJob, batchv1.JobComplete, "")
	drainEvents(h.recorder)
	require.True(t, h.drive(true, true).ready)

	// when a reconcile reads that stale node,
	vars, err := nodeTemplateVariables(stale)
	require.NoError(t, err)
	verdict, err := h.r.driveApplyHooks(h.ctx, stale, vars, true, true)
	require.NoError(t, err)

	// then it reaches the same verdict, but the success is counted and announced once.
	assert.True(t, verdict.ready)
	assert.Equal(t, before+1, testutil.ToFloat64(succeeded))
	assert.Equal(t, 1, strings.Count(drainEvents(h.recorder), "HookSucceeded"))
}
