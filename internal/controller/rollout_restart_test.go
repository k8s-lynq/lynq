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
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	appsv1 "k8s.io/api/apps/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
)

// restartForm is a LynqForm with one Deployment per node and a serial rollout.
func restartForm() *lynqv1.LynqForm {
	return &lynqv1.LynqForm{
		ObjectMeta: metav1.ObjectMeta{Name: "api", Namespace: harnessNamespace},
		Spec: lynqv1.LynqFormSpec{
			HubID:   harnessHub,
			Rollout: &lynqv1.RolloutConfig{MaxSkew: 1, ProgressDeadlineSeconds: 600},
			Deployments: []lynqv1.TResource{{
				ID:           "app",
				NameTemplate: "{{ .uid }}-app",
				Spec: unstructured.Unstructured{Object: map[string]any{
					"apiVersion": "apps/v1", "kind": "Deployment",
					"spec": map[string]any{"template": map[string]any{"spec": map[string]any{
						"containers": []any{map[string]any{"name": "app", "image": "app:latest"}},
					}}},
				}},
			}},
		},
	}
}

// restartedAtOf is the restart annotation on the pod template of a node's Deployment.
func restartedAtOf(h *hubHarness, node string) string {
	n := h.getNode(node)
	v, _, _ := unstructured.NestedString(n.Spec.Deployments[0].Spec.Object,
		"spec", "template", "metadata", "annotations", lynqv1.AnnotationRestartedAt)
	return v
}

// Setting rollout.restartedAt, and nothing else, restarts every node's workloads as a LynqForm
// rollout: the hub stamps the new value on one node at a time under maxSkew=1 and admits the next
// only once the restarted node is Ready again.
func TestHubSync_RolloutRestartedAtIsPacedByMaxSkew(t *testing.T) {
	h := newHubHarness(t)
	require.NoError(t, appsv1.AddToScheme(h.scheme))
	h.createForm(restartForm())
	h.table.setRows(row("a", "1"), row("b", "1"))

	// The maxSkew check reads each node's Deployment: give every node a rolled-out one.
	one := int32(1)
	for _, name := range []string{"a-app", "b-app"} {
		d := &appsv1.Deployment{
			ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: harnessNamespace},
			Spec:       appsv1.DeploymentSpec{Replicas: &one},
		}
		require.NoError(t, h.client.Create(h.ctx, d))
		d.Status = appsv1.DeploymentStatus{ObservedGeneration: d.Generation, Replicas: 1,
			UpdatedReplicas: 1, ReadyReplicas: 1, AvailableReplicas: 1}
		require.NoError(t, h.client.Status().Update(h.ctx, d))
	}

	// Initial creation, one node per sync.
	for i := 0; i < 4 && (len(h.nodes()) < 2 || !allReady(h)); i++ {
		h.mustSync()
		for _, n := range h.nodes() {
			if !reachedReadyForCurrentSpec(&n) {
				h.markNode(n.Name, markReady)
			}
		}
	}
	h.mustSync() // records completion
	require.Len(t, h.nodes(), 2)
	assert.Empty(t, restartedAtOf(h, "a-api"))
	assert.Empty(t, restartedAtOf(h, "b-api"))

	// The Jenkins step: one patch of the LynqForm.
	form := h.getForm("api")
	form.Spec.Rollout.RestartedAt = "build-42"
	require.NoError(t, h.client.Update(h.ctx, form))

	h.mustSync()
	stamped := func() (names []string) {
		for _, n := range []string{"a-api", "b-api"} {
			if restartedAtOf(h, n) == "build-42" {
				names = append(names, n)
			}
		}
		return names
	}
	first := stamped()
	require.Len(t, first, 1, "maxSkew=1 admits one restart")

	h.mustSync()
	assert.Equal(t, first, stamped(), "the next node waits while the restarted one is not Ready")
	rollout := h.formRollout("api")
	require.NotNil(t, rollout)
	assert.Equal(t, lynqv1.RolloutPhaseInProgress, rollout.Phase)

	h.markNode(first[0], markReady)
	h.mustSync()
	assert.Len(t, stamped(), 2, "the restarted node is Ready: the next one is admitted")

	for _, n := range h.nodes() {
		if !reachedReadyForCurrentSpec(&n) {
			h.markNode(n.Name, markReady)
		}
	}
	h.mustSync()
	rollout = h.formRollout("api")
	require.NotNil(t, rollout)
	assert.Equal(t, lynqv1.RolloutPhaseComplete, rollout.Phase)
	assert.Equal(t, int32(2), rollout.ReadyUpdatedNodes)
}

func allReady(h *hubHarness) bool {
	for _, n := range h.nodes() {
		if !reachedReadyForCurrentSpec(&n) {
			return false
		}
	}
	return true
}
