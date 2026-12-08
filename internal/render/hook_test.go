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

package render

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/template"
)

func testHook(command string) lynqv1.THook {
	return lynqv1.THook{ID: "drop-branch", Spec: unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "batch/v1",
		"kind":       "Job",
		"metadata":   map[string]interface{}{"labels": map[string]interface{}{"team": "{{ .uid }}"}},
		"spec": map[string]interface{}{
			"template": map[string]interface{}{"spec": map[string]interface{}{
				"restartPolicy": "Never",
				"containers": []interface{}{map[string]interface{}{
					"name": "hook", "image": "busybox", "args": []interface{}{command},
				}},
			}},
		},
	}}}
}

func TestRevision_ChangesWithRowValuesAndApplyHooksOnly(t *testing.T) {
	spec := &lynqv1.LynqNodeSpec{UID: "acme", TemplateRef: "web", Hooks: &lynqv1.LifecycleHooks{
		PreApply:   []lynqv1.THook{testHook("migrate")},
		PostDelete: []lynqv1.THook{testHook("drop")},
	}}
	in := NodeRevisionInputs{Spec: spec, Activate: "true", Extra: `{"plan":"basic"}`, HubID: "hub"}
	base := Revision(in)

	assert.Equal(t, base, Revision(in), "the same inputs give the same revision")

	changedRow := in
	changedRow.Extra = `{"plan":"pro"}`
	assert.NotEqual(t, base, Revision(changedRow), "a data-only update is a new revision")

	editedDelete := in
	editedDelete.Spec = spec.DeepCopy()
	editedDelete.Spec.Hooks.PostDelete[0] = testHook("drop --force")
	assert.Equal(t, base, Revision(editedDelete), "a delete hook edit is not a new revision")

	editedApply := in
	editedApply.Spec = spec.DeepCopy()
	editedApply.Spec.Hooks.PreApply[0] = testHook("migrate --v2")
	assert.NotEqual(t, base, Revision(editedApply))
}

func TestHookJob_RendersTheJobLynqCreates(t *testing.T) {
	vars := HookVariables(template.Variables{"uid": "acme"}, lynqv1.HookStagePostDelete, "drop-branch", "abcdef0123456789", "deactivated")
	hook := testHook("drop {{ .uid }} ({{ .deleteReason }}, {{ .hook.stage }})")

	job, err := HookJob(template.NewEngine(), hook, lynqv1.HookStagePostDelete, vars, "acme-web-postdelete-drop-branch-abcdef01",
		"abcdef0123456789", "acme-web", "tenants")
	require.NoError(t, err)

	assert.Equal(t, "acme-web-postdelete-drop-branch-abcdef01", job.GetName())
	assert.Equal(t, "tenants", job.GetNamespace())
	assert.Equal(t, map[string]string{
		"team":                 "acme",
		LabelHookNode:          "acme-web",
		LabelHookNodeNamespace: "tenants",
		LabelHookStage:         "postdelete",
		LabelHookID:            "drop-branch",
		LabelHookRevision:      "abcdef01",
	}, job.GetLabels())
	args, _, _ := unstructured.NestedSlice(job.Object, "spec", "template", "spec", "containers")
	assert.Equal(t, []interface{}{"drop acme (deactivated, PostDelete)"}, args[0].(map[string]interface{})["args"])
	deadline, _, _ := unstructured.NestedInt64(job.Object, "spec", "activeDeadlineSeconds")
	assert.Equal(t, int64(DefaultHookTimeoutSeconds), deadline)
	ttl, found, _ := unstructured.NestedInt64(job.Object, "spec", "ttlSecondsAfterFinished")
	assert.True(t, found, "a delete hook Job has no owner, so it must expire")
	assert.Equal(t, int64(3600), ttl)
}

func TestHookJob_KeepsTheJobsOwnDeadlineAndRejectsOtherKinds(t *testing.T) {
	hook := testHook("migrate")
	require.NoError(t, unstructured.SetNestedField(hook.Spec.Object, int64(42), "spec", "activeDeadlineSeconds"))
	job, err := HookJob(template.NewEngine(), hook, lynqv1.HookStagePreApply,
		HookVariables(template.Variables{"uid": "acme"}, lynqv1.HookStagePreApply, "drop-branch", "r", ""), "n", "r", "node", "ns")
	require.NoError(t, err)
	deadline, _, _ := unstructured.NestedInt64(job.Object, "spec", "activeDeadlineSeconds")
	assert.Equal(t, int64(42), deadline)
	_, found, _ := unstructured.NestedInt64(job.Object, "spec", "ttlSecondsAfterFinished")
	assert.False(t, found, "an apply hook Job is owned by the node and collected with it")

	hook.Spec.SetKind("Pod")
	_, err = HookJob(template.NewEngine(), hook, lynqv1.HookStagePreApply, template.Variables{}, "n", "r", "node", "ns")
	assert.Error(t, err)
}
