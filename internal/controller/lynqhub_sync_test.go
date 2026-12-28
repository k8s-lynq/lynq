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
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus/testutil"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/datasource"
	"github.com/k8s-lynq/lynq/internal/metrics"
)

// LynqHub sync behavior, driven by hub syncs over a fake datasource table (hub_harness_test.go).
// These replace the kind E2E scenarios that only exercised the hub: which LynqNodes exist for
// which rows and forms, what the hub reports, and how maxSkew paces a rollout.

// syncStep is one change to the world followed by one hub sync.
type syncStep struct {
	desc  string
	rows  []tableRow // the full table after this step
	forms []string   // the forms referencing the hub after this step; nil keeps them

	wantNodes       []string
	wantDesired     int32
	wantReferencing int32
}

func TestHubSync_RowAndFormTransitions(t *testing.T) {
	tests := []struct {
		name  string
		forms []string
		steps []syncStep
	}{
		{
			name:  "a new row creates its node and raises desired",
			forms: []string{"f"},
			steps: []syncStep{
				{desc: "one row", rows: []tableRow{row("a", "1")}, wantNodes: []string{"a-f"}, wantDesired: 1, wantReferencing: 1},
				{desc: "row added", rows: []tableRow{row("a", "1"), row("b", "1")}, wantNodes: []string{"a-f", "b-f"}, wantDesired: 2, wantReferencing: 1},
			},
		},
		{
			name:  "activate set to false deletes the node and desired drops to 0",
			forms: []string{"f"},
			steps: []syncStep{
				{desc: "active", rows: []tableRow{row("a", "1")}, wantNodes: []string{"a-f"}, wantDesired: 1, wantReferencing: 1},
				{desc: "deactivated", rows: []tableRow{row("a", "0")}, wantNodes: []string{}, wantDesired: 0, wantReferencing: 1},
			},
		},
		{
			name:  "a deleted row deletes its node",
			forms: []string{"f"},
			steps: []syncStep{
				{desc: "row present", rows: []tableRow{row("a", "1")}, wantNodes: []string{"a-f"}, wantDesired: 1, wantReferencing: 1},
				{desc: "row deleted", rows: nil, wantNodes: []string{}, wantDesired: 0, wantReferencing: 1},
			},
		},
		{
			name:  "with several rows only the deactivated row's node goes",
			forms: []string{"f"},
			steps: []syncStep{
				{desc: "three active", rows: []tableRow{row("u1", "1"), row("u2", "1"), row("u3", "1")}, wantNodes: []string{"u1-f", "u2-f", "u3-f"}, wantDesired: 3, wantReferencing: 1},
				{desc: "u2 deactivated", rows: []tableRow{row("u1", "1"), row("u2", "0"), row("u3", "1")}, wantNodes: []string{"u1-f", "u3-f"}, wantDesired: 2, wantReferencing: 1},
			},
		},
		{
			name:  "reactivating a row recreates its node",
			forms: []string{"f"},
			steps: []syncStep{
				{desc: "active", rows: []tableRow{row("a", "1")}, wantNodes: []string{"a-f"}, wantDesired: 1, wantReferencing: 1},
				{desc: "deactivated", rows: []tableRow{row("a", "0")}, wantNodes: []string{}, wantDesired: 0, wantReferencing: 1},
				{desc: "reactivated", rows: []tableRow{row("a", "1")}, wantNodes: []string{"a-f"}, wantDesired: 1, wantReferencing: 1},
			},
		},
		{
			name:  "with two forms a deactivated row removes the node of each form",
			forms: []string{"web", "worker"},
			steps: []syncStep{
				{desc: "two rows", rows: []tableRow{row("a", "1"), row("b", "1")}, wantNodes: []string{"a-web", "a-worker", "b-web", "b-worker"}, wantDesired: 4, wantReferencing: 2},
				{desc: "a deactivated", rows: []tableRow{row("a", "0"), row("b", "1")}, wantNodes: []string{"b-web", "b-worker"}, wantDesired: 2, wantReferencing: 2},
			},
		},
		{
			name:  "with two forms a deleted row removes the node of each form",
			forms: []string{"web", "worker"},
			steps: []syncStep{
				{desc: "one row", rows: []tableRow{row("a", "1")}, wantNodes: []string{"a-web", "a-worker"}, wantDesired: 2, wantReferencing: 2},
				{desc: "row deleted", rows: nil, wantNodes: []string{}, wantDesired: 0, wantReferencing: 2},
			},
		},
		{
			name:  "two forms over two rows make four nodes named {uid}-{form}",
			forms: []string{"web-tier", "worker-tier"},
			steps: []syncStep{
				{
					desc: "two rows", rows: []tableRow{row("tenant-alpha", "1"), row("tenant-beta", "1")},
					wantNodes:   []string{"tenant-alpha-web-tier", "tenant-alpha-worker-tier", "tenant-beta-web-tier", "tenant-beta-worker-tier"},
					wantDesired: 4, wantReferencing: 2,
				},
			},
		},
		{
			name:  "removing a form deletes only its nodes and referencingTemplates drops to 1",
			forms: []string{"web", "worker"},
			steps: []syncStep{
				{desc: "two forms", rows: []tableRow{row("a", "1"), row("b", "1")}, wantNodes: []string{"a-web", "a-worker", "b-web", "b-worker"}, wantDesired: 4, wantReferencing: 2},
				{desc: "worker removed", rows: []tableRow{row("a", "1"), row("b", "1")}, forms: []string{"web"}, wantNodes: []string{"a-web", "b-web"}, wantDesired: 2, wantReferencing: 1},
			},
		},
		{
			name:  "adding a form creates its nodes for every active row",
			forms: []string{"web"},
			steps: []syncStep{
				{desc: "one form", rows: []tableRow{row("a", "1"), row("b", "0")}, wantNodes: []string{"a-web"}, wantDesired: 1, wantReferencing: 1},
				{desc: "worker added", rows: []tableRow{row("a", "1"), row("b", "0")}, forms: []string{"web", "worker"}, wantNodes: []string{"a-web", "a-worker"}, wantDesired: 2, wantReferencing: 2},
			},
		},
		{
			name:  "deleting the only form deletes its nodes; recreating it recreates them",
			forms: []string{"f"},
			steps: []syncStep{
				{desc: "form present", rows: []tableRow{row("a", "1")}, wantNodes: []string{"a-f"}, wantDesired: 1, wantReferencing: 1},
				{desc: "form deleted", rows: []tableRow{row("a", "1")}, forms: []string{}, wantNodes: []string{}, wantDesired: 0, wantReferencing: 0},
				{desc: "form recreated", rows: []tableRow{row("a", "1")}, forms: []string{"f"}, wantNodes: []string{"a-f"}, wantDesired: 1, wantReferencing: 1},
			},
		},
		{
			name:  "only truthy activate values make nodes",
			forms: []string{"f"},
			steps: []syncStep{
				{
					desc: "truthy and falsy rows",
					rows: []tableRow{
						row("t-1", "1"), row("t-true", "true"), row("t-true-upper", "TRUE"), row("t-true-title", "True"),
						row("t-yes", "yes"), row("t-yes-upper", "YES"), row("t-yes-title", "Yes"),
						row("f-0", "0"), row("f-false", "false"), row("f-empty", ""), row("f-no", "no"),
						row("f-on", "on"), row("f-space", " true"), {"id": "f-null"},
					},
					wantNodes:   []string{"t-1-f", "t-true-f", "t-true-title-f", "t-true-upper-f", "t-yes-f", "t-yes-title-f", "t-yes-upper-f"},
					wantDesired: 7, wantReferencing: 1,
				},
			},
		},
		{
			name:  "changing one truthy value to another keeps the node",
			forms: []string{"f"},
			steps: []syncStep{
				{desc: "activate=1", rows: []tableRow{row("a", "1")}, wantNodes: []string{"a-f"}, wantDesired: 1, wantReferencing: 1},
				{desc: "activate=yes", rows: []tableRow{row("a", "yes")}, wantNodes: []string{"a-f"}, wantDesired: 1, wantReferencing: 1},
			},
		},
		{
			name:  "an empty table makes no nodes",
			forms: []string{"f"},
			steps: []syncStep{
				{desc: "empty", rows: nil, wantNodes: []string{}, wantDesired: 0, wantReferencing: 1},
			},
		},
		{
			name:  "no form references the hub: rows make no nodes",
			forms: nil,
			steps: []syncStep{
				{desc: "rows, no form", rows: []tableRow{row("a", "1")}, wantNodes: []string{}, wantDesired: 0, wantReferencing: 0},
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h := newHubHarness(t)
			h.setForms(tt.forms...)

			for _, step := range tt.steps {
				h.table.setRows(step.rows...)
				if step.forms != nil {
					h.setForms(step.forms...)
				}
				h.mustSync()

				assert.Equal(t, step.wantNodes, h.nodeNames(), "step %q: nodes", step.desc)
				hub := h.getHub()
				assert.Equal(t, step.wantDesired, hub.Status.Desired, "step %q: status.desired", step.desc)
				assert.Equal(t, step.wantReferencing, hub.Status.ReferencingTemplates, "step %q: status.referencingTemplates", step.desc)
				assert.True(t, meta.IsStatusConditionTrue(hub.Status.Conditions, "Ready"), "step %q: hub Ready", step.desc)
				for _, n := range h.nodes() {
					assert.Equal(t, harnessHub, n.Labels["lynq.sh/hub"], "step %q: %s hub label", step.desc, n.Name)
					assert.Equal(t, n.Spec.UID+"-"+n.Spec.TemplateRef, n.Name, "step %q: node name is {uid}-{form}", step.desc)
				}
			}
		})
	}
}

func TestHubSync_DeletionEvents(t *testing.T) {
	tests := []struct {
		name       string
		before     []tableRow
		after      []tableRow
		wantEvents []string
	}{
		{
			name:       "deactivated row: NodeDeleting then NodeDeleted",
			before:     []tableRow{row("a", "1")},
			after:      []tableRow{row("a", "0")},
			wantEvents: []string{"NodeDeleting", "NodeDeleted"},
		},
		{
			name:       "unchanged rows: no deletion event",
			before:     []tableRow{row("a", "1")},
			after:      []tableRow{row("a", "1")},
			wantEvents: nil,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h := newHubHarness(t)
			h.setForms("f")
			h.table.setRows(tt.before...)
			h.mustSync()

			h.table.setRows(tt.after...)
			events := h.mustSync()

			var got []string
			for _, e := range events {
				if strings.Contains(e, " NodeDeleted ") {
					assert.Contains(t, e, "Requested deletion of LynqNode")
				}
				for _, reason := range []string{"NodeDeleting", "NodeDeleted", "NodeDeletionFailed"} {
					if strings.Contains(e, " "+reason+" ") {
						got = append(got, reason)
					}
				}
			}
			assert.Equal(t, tt.wantEvents, got)
		})
	}
}

func TestHubSync_SkipsTerminatingNodesAndAggregatesDeleteFailures(t *testing.T) {
	h := newHubHarness(t)
	h.setForms("f")
	h.table.setRows(row("terminating", "1"), row("a", "1"), row("b", "1"))
	h.mustSync()

	terminating := h.getNode("terminating-f")
	terminating.Finalizers = []string{LynqNodeFinalizer}
	require.NoError(t, h.client.Update(h.ctx, terminating))
	require.NoError(t, h.client.Delete(h.ctx, terminating))
	require.False(t, h.getNode(terminating.Name).DeletionTimestamp.IsZero())

	h.hub.Client = interceptor.NewClient(h.client.(client.WithWatch), interceptor.Funcs{
		Delete: func(_ context.Context, _ client.WithWatch, obj client.Object, _ ...client.DeleteOption) error {
			assert.NotEqual(t, terminating.Name, obj.GetName(), "a terminating node needs no delete request")
			return errors.New("temporary API failure")
		},
	})
	h.table.setRows()
	events := h.mustSync()
	var warnings []string
	for _, e := range events {
		assert.NotContains(t, e, terminating.Name)
		assert.NotContains(t, e, " NodeDeleted ")
		if strings.HasPrefix(e, "Warning NodeDeletionFailed ") {
			warnings = append(warnings, e)
		}
	}
	require.Len(t, warnings, 1)
	assert.Contains(t, warnings[0], "Failed to request deletion of 2 LynqNodes")
	assert.Equal(t, []string{"a-f", "b-f", "terminating-f"}, h.nodeNames())
}

// The hub counts ready and failed nodes with classifyNode, from the nodes it listed at the start
// of the sync. Progressing nodes are in neither count.
func TestHubSync_StatusCounts(t *testing.T) {
	conflicted := func(n *lynqv1.LynqNode) {
		markNotReady(n)
		n.Status.Conditions = append(n.Status.Conditions, metav1.Condition{Type: ConditionTypeConflicted, Status: metav1.ConditionTrue, Reason: "ResourceConflicts"})
	}
	all := []string{"tenant-alpha-web-tier", "tenant-alpha-worker-tier", "tenant-beta-web-tier", "tenant-beta-worker-tier"}

	tests := []struct {
		name        string
		marks       map[string]func(*lynqv1.LynqNode) // nodes not listed stay unreconciled
		wantReady   int32
		wantFailed  int32
		wantDesired int32
	}{
		{name: "all four Ready", marks: map[string]func(*lynqv1.LynqNode){all[0]: markReady, all[1]: markReady, all[2]: markReady, all[3]: markReady}, wantReady: 4, wantDesired: 4},
		{name: "none reconciled yet", marks: nil, wantReady: 0, wantFailed: 0, wantDesired: 4},
		{name: "one failed", marks: map[string]func(*lynqv1.LynqNode){all[0]: markReady, all[1]: markReady, all[2]: markReady, all[3]: markFailed}, wantReady: 3, wantFailed: 1, wantDesired: 4},
		{name: "one rolling out is neither ready nor failed", marks: map[string]func(*lynqv1.LynqNode){all[0]: markReady, all[1]: markReady, all[2]: markReady, all[3]: markNotReady}, wantReady: 3, wantDesired: 4},
		{name: "one conflicted counts as failed", marks: map[string]func(*lynqv1.LynqNode){all[0]: markReady, all[1]: conflicted, all[2]: markReady, all[3]: markReady}, wantReady: 3, wantFailed: 1, wantDesired: 4},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h := newHubHarness(t)
			h.setForms("web-tier", "worker-tier")
			h.table.setRows(row("tenant-alpha", "1"), row("tenant-beta", "1"))
			h.mustSync()
			require.Equal(t, all, h.nodeNames())

			for name, mark := range tt.marks {
				h.markNode(name, mark)
			}
			h.mustSync()

			hub := h.getHub()
			assert.Equal(t, int32(2), hub.Status.ReferencingTemplates)
			assert.Equal(t, tt.wantDesired, hub.Status.Desired)
			assert.Equal(t, tt.wantReady, hub.Status.Ready)
			assert.Equal(t, tt.wantFailed, hub.Status.Failed)
		})
	}
}

// Each node carries its form's resources, rendered for its row.
func TestHubSync_EachNodeRendersItsFormsResources(t *testing.T) {
	h := newHubHarness(t)
	h.setForms("web-tier", "worker-tier")
	h.table.setRows(row("tenant-alpha", "1"), row("tenant-beta", "1"))
	h.mustSync()

	tests := []struct {
		node, wantName, wantTier string
	}{
		{"tenant-alpha-web-tier", "tenant-alpha-web-tier-config", "web-tier"},
		{"tenant-alpha-worker-tier", "tenant-alpha-worker-tier-config", "worker-tier"},
		{"tenant-beta-web-tier", "tenant-beta-web-tier-config", "web-tier"},
		{"tenant-beta-worker-tier", "tenant-beta-worker-tier-config", "worker-tier"},
	}
	for _, tt := range tests {
		t.Run(tt.node, func(t *testing.T) {
			cm := h.renderConfigMap(tt.node)
			assert.Equal(t, tt.wantName, cm.GetName())
			tier, _, _ := unstructured.NestedString(cm.Object, "data", "tier")
			assert.Equal(t, tt.wantTier, tier)
		})
	}
}

// The hub half of "delete a LynqForm or LynqHub, then recreate it": the nodes go, and come back
// carrying the recreated object's content. What happens to the retained resources is the LynqNode
// controller's part.
func TestHubSync_DeleteThenRecreate(t *testing.T) {
	tests := []struct {
		name     string
		recreate func(h *hubHarness)
	}{
		{
			name: "LynqForm deleted then recreated with new content",
			recreate: func(h *hubHarness) {
				h.deleteForm("readopt")
				h.mustSync()
				assert.Empty(t, h.nodeNames(), "the node must go with its form")
				assert.Equal(t, int32(0), h.getHub().Status.Desired)

				h.createForm(configMapForm("readopt", map[string]string{"key": "updated-value"}))
			},
		},
		{
			name: "LynqHub deleted then recreated with its form",
			recreate: func(h *hubHarness) {
				oldHubUID := h.getHub().UID
				h.deleteForm("readopt")
				h.deleteHub()
				assert.Empty(t, h.nodeNames(), "the nodes the hub owned must go with it")

				h.createHub(nil)
				require.NotEqual(t, oldHubUID, h.getHub().UID)
				h.createForm(configMapForm("readopt", map[string]string{"key": "updated-value"}))
			},
		},
		{
			name: "LynqHub deleted and recreated while its form stays",
			recreate: func(h *hubHarness) {
				h.deleteHub()
				assert.Empty(t, h.nodeNames())

				h.createHub(nil)
				form := h.getForm("readopt")
				form.Spec = configMapForm("readopt", map[string]string{"key": "updated-value"}).Spec
				require.NoError(t, h.client.Update(h.ctx, form))
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h := newHubHarness(t)
			h.createForm(configMapForm("readopt", map[string]string{"key": "original-value"}))
			h.table.setRows(row("test-uid", "1"))
			h.mustSync()
			require.Equal(t, []string{"test-uid-readopt"}, h.nodeNames())
			assertOwnedByHub(t, h, "test-uid-readopt")

			tt.recreate(h)
			h.mustSync()

			require.Equal(t, []string{"test-uid-readopt"}, h.nodeNames(), "the node must be recreated")
			assertOwnedByHub(t, h, "test-uid-readopt")
			key, _, _ := unstructured.NestedString(h.renderConfigMap("test-uid-readopt").Object, "data", "key")
			assert.Equal(t, "updated-value", key, "the recreated node carries the recreated form's content")
			assert.Equal(t, int32(1), h.getHub().Status.Desired)
		})
	}
}

// assertOwnedByHub checks the node is controlled by the current hub, which is what makes
// Kubernetes delete it with the hub.
func assertOwnedByHub(t *testing.T, h *hubHarness, name string) {
	t.Helper()
	owner := metav1.GetControllerOf(h.getNode(name))
	require.NotNil(t, owner, "%s must have a controller owner", name)
	assert.Equal(t, "LynqHub", owner.Kind)
	assert.Equal(t, h.getHub().UID, owner.UID)
}

func TestHubSync_ExtraValueMappings(t *testing.T) {
	planForm := func() *lynqv1.LynqForm {
		f := configMapForm("extra-form", map[string]string{"tenant-id": "{{ .uid }}", "plan": "{{ .planId }}"})
		f.Spec.ConfigMaps[0].NameTemplate = "{{ .uid }}-{{ .planId | default \"basic\" }}"
		return f
	}

	tests := []struct {
		name      string
		rows      []tableRow
		update    []tableRow // when set, a second sync over these rows
		wantExtra string
		wantPlan  string
		wantName  string
	}{
		{
			name:      "plan_id=premium reaches the node and its rendered ConfigMap",
			rows:      []tableRow{{"id": "extra-tenant", "active": "1", "plan_id": "premium"}},
			wantExtra: `{"planId":"premium"}`, wantPlan: "premium", wantName: "extra-tenant-premium",
		},
		{
			name:      "a NULL plan_id renders as empty and the name template's default applies",
			rows:      []tableRow{{"id": "extra-tenant", "active": "1"}},
			wantExtra: `{"planId":""}`, wantPlan: "", wantName: "extra-tenant-basic",
		},
		{
			name:      "a changed plan_id updates the node in place",
			rows:      []tableRow{{"id": "extra-tenant", "active": "1", "plan_id": "premium"}},
			update:    []tableRow{{"id": "extra-tenant", "active": "1", "plan_id": "enterprise"}},
			wantExtra: `{"planId":"enterprise"}`, wantPlan: "enterprise", wantName: "extra-tenant-enterprise",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h := newHubHarness(t)
			h.table.addColumn("plan_id")
			h.setExtraMappings(map[string]string{"planId": "plan_id"})
			h.createForm(planForm())
			h.table.setRows(tt.rows...)
			h.mustSync()
			if tt.update != nil {
				h.table.setRows(tt.update...)
				h.mustSync()
			}

			require.Equal(t, []string{"extra-tenant-extra-form"}, h.nodeNames())
			node := h.getNode("extra-tenant-extra-form")
			assert.JSONEq(t, tt.wantExtra, node.Annotations["lynq.sh/extra"])
			assert.Equal(t, tt.wantName, node.Spec.ConfigMaps[0].NameTemplate, "the hub resolves metadata templates with the extra values")

			cm := h.renderConfigMap(node.Name)
			plan, _, _ := unstructured.NestedString(cm.Object, "data", "plan")
			tenant, _, _ := unstructured.NestedString(cm.Object, "data", "tenant-id")
			assert.Equal(t, tt.wantPlan, plan)
			assert.Equal(t, "extra-tenant", tenant)
		})
	}
}

// A sync whose query fails must neither create nor delete nodes: an unreachable database is not
// an empty table. The hub reports the failure and recovers on the next good sync.
func TestHubSync_QueryErrors(t *testing.T) {
	tests := []struct {
		name      string
		existing  []tableRow // synced successfully before the failure
		breakIt   func(h *hubHarness)
		fixIt     func(h *hubHarness)
		wantInErr string
	}{
		{
			name: "uid column does not exist",
			breakIt: func(h *hubHarness) {
				hub := h.getHub()
				hub.Spec.ValueMappings.UID = "nonexistent_column"
				require.NoError(h.t, h.client.Update(h.ctx, hub))
			},
			fixIt: func(h *hubHarness) {
				hub := h.getHub()
				hub.Spec.ValueMappings.UID = "id"
				require.NoError(h.t, h.client.Update(h.ctx, hub))
			},
			wantInErr: "Unknown column 'nonexistent_column'",
		},
		{
			name:     "uid column missing while nodes exist: nothing is deleted",
			existing: []tableRow{row("a", "1"), row("b", "1")},
			breakIt: func(h *hubHarness) {
				hub := h.getHub()
				hub.Spec.ValueMappings.UID = "nonexistent_column"
				require.NoError(h.t, h.client.Update(h.ctx, hub))
			},
			fixIt: func(h *hubHarness) {
				hub := h.getHub()
				hub.Spec.ValueMappings.UID = "id"
				require.NoError(h.t, h.client.Update(h.ctx, hub))
			},
			wantInErr: "Unknown column 'nonexistent_column'",
		},
		{
			name:      "extra mapping column missing",
			existing:  []tableRow{row("a", "1")},
			breakIt:   func(h *hubHarness) { h.setExtraMappings(map[string]string{"planId": "plan_id"}) },
			fixIt:     func(h *hubHarness) { h.table.addColumn("plan_id") },
			wantInErr: "Unknown column 'plan_id'",
		},
		{
			name:      "connection lost mid-query",
			existing:  []tableRow{row("a", "1")},
			breakIt:   func(h *hubHarness) { h.table.setQueryErr(errors.New("dial tcp 10.0.0.1:3306: i/o timeout")) },
			fixIt:     func(h *hubHarness) { h.table.setQueryErr(nil) },
			wantInErr: "i/o timeout",
		},
		{
			name:     "datasource cannot be constructed",
			existing: []tableRow{row("a", "1")},
			breakIt: func(h *hubHarness) {
				// A changed connection setting rebuilds the pooled datasource, which now fails.
				h.table.setFactoryErr(errors.New("failed to ping MySQL: connection refused"))
				hub := h.getHub()
				hub.Spec.Source.MySQL.Host = "mysql-moved"
				require.NoError(h.t, h.client.Update(h.ctx, hub))
			},
			fixIt:     func(h *hubHarness) { h.table.setFactoryErr(nil) },
			wantInErr: "failed to create datasource",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h := newHubHarness(t)
			h.setForms("f")
			h.table.setRows(tt.existing...)
			h.mustSync()
			before := h.nodeNames()
			require.Len(t, before, len(tt.existing))
			var wantFailed int32
			if len(before) > 0 {
				h.markNode(before[0], markFailed)
				wantFailed = 1
			}
			if len(before) > 1 {
				h.markNode(before[1], markReady)
			}
			h.mustSync()
			beforeStatus := h.getHub().Status
			require.Equal(t, wantFailed, beforeStatus.Failed)
			beforeMetrics := testutil.ToFloat64(metrics.HubFailed.WithLabelValues(harnessHub, harnessNamespace))
			// More rows arrive, so a sync that went through would create nodes.
			h.table.setRows(append(append([]tableRow{}, tt.existing...), row("new", "1"))...)

			tt.breakIt(h)
			events, result, err := h.sync()

			require.NoError(t, err)
			assert.Equal(t, 30*time.Second, result.RequeueAfter)
			assert.Equal(t, before, h.nodeNames(), "a failed query must not create or delete nodes")
			hub := h.getHub()
			assert.Equal(t, beforeStatus.Desired, hub.Status.Desired)
			assert.Equal(t, beforeStatus.Ready, hub.Status.Ready)
			assert.Equal(t, beforeStatus.Failed, hub.Status.Failed)
			assert.Equal(t, beforeStatus.ReferencingTemplates, hub.Status.ReferencingTemplates)
			assert.Equal(t, beforeStatus.ObservedGeneration, hub.Status.ObservedGeneration)
			assert.Equal(t, beforeMetrics, testutil.ToFloat64(metrics.HubFailed.WithLabelValues(harnessHub, harnessNamespace)))
			ready := meta.FindStatusCondition(hub.Status.Conditions, "Ready")
			require.NotNil(t, ready)
			assert.Equal(t, metav1.ConditionFalse, ready.Status)
			assert.Equal(t, "DatabaseConnectionFailed", ready.Reason)
			require.Len(t, events, 1)
			assert.Contains(t, events[0], "Warning DatabaseQueryFailed")
			assert.Contains(t, events[0], tt.wantInErr)
			h.mustSync()
			assert.Equal(t, hub.ResourceVersion, h.getHub().ResourceVersion, "repeated outages must not rewrite hub status")

			tt.fixIt(h)
			h.mustSync()
			want := append(append([]string{}, before...), "new-f")
			assert.ElementsMatch(t, want, h.nodeNames(), "the next good sync catches up")
			hub = h.getHub()
			assert.True(t, meta.IsStatusConditionTrue(hub.Status.Conditions, "Ready"))
			assert.Equal(t, int32(len(want)), hub.Status.Desired)
		})
	}
}

// recordingDatasource keeps the settings the hub connects and queries with.
type recordingDatasource struct {
	sourceType datasource.SourceType
	config     datasource.Config
	query      datasource.QueryConfig
}

func (d *recordingDatasource) QueryRows(_ context.Context, cfg datasource.QueryConfig) (datasource.QueryResult, error) {
	d.query = cfg
	return datasource.QueryResult{}, nil
}

func (d *recordingDatasource) Close() error { return nil }

func TestQueryDatabase_ConnectsWithTheHubsSource(t *testing.T) {
	password := func(key string) *lynqv1.SecretRef { return &lynqv1.SecretRef{Name: "db", Key: key} }
	mysql := func(ref *lynqv1.SecretRef) lynqv1.DataSource {
		return lynqv1.DataSource{Type: lynqv1.SourceTypeMySQL, MySQL: &lynqv1.MySQLSource{
			Host: "my", Port: 3306, Username: "u", Database: "d", Table: "t", PasswordRef: ref}}
	}
	sqlite := func(file string) lynqv1.DataSource {
		return lynqv1.DataSource{Type: lynqv1.SourceTypeSQLite, SQLite: &lynqv1.SQLiteSource{File: file, Table: "t"}}
	}
	for _, tt := range []struct {
		name       string
		source     lynqv1.DataSource
		want       datasource.Config
		wantSchema string
		wantErr    string
	}{
		{name: "MySQL with a password", source: mysql(password("password")),
			want: datasource.Config{Host: "my", Port: 3306, Username: "u", Password: "s3cret", Database: "d"}},
		{name: "MySQL without a password", source: mysql(nil),
			want: datasource.Config{Host: "my", Port: 3306, Username: "u", Database: "d"}},
		{name: "a key the Secret does not have", source: mysql(password("other")), wantErr: `password key "other" missing from Secret "db"`},
		{name: "a Secret that does not exist", source: mysql(&lynqv1.SecretRef{Name: "gone", Key: "password"}), wantErr: "failed to get password secret"},
		{name: "PostgreSQL", source: lynqv1.DataSource{Type: lynqv1.SourceTypePostgreSQL, PostgreSQL: &lynqv1.PostgreSQLSource{
			Host: "pg", Port: 5432, Username: "u", Database: "d", Table: "t", Schema: "app", SSLMode: "verify-full", PasswordRef: password("password")}},
			want:       datasource.Config{Host: "pg", Port: 5432, Username: "u", Password: "s3cret", Database: "d", SSLMode: "verify-full"},
			wantSchema: "app"},
		{name: "SQLite reads from the hub's own namespace directory", source: sqlite("rows.db"),
			want: datasource.Config{Database: "/var/lib/lynq/sqlite/team-a/rows.db"}},
		{name: "SQLite outside that directory", source: sqlite("../team-b/rows.db"), wantErr: "invalid SQLite file"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			scheme := setupTestScheme(t)
			// The same Secret in another namespace must never be read.
			secret := func(namespace, value string) *corev1.Secret {
				return &corev1.Secret{ObjectMeta: metav1.ObjectMeta{Name: "db", Namespace: namespace}, Data: map[string][]byte{"password": []byte(value)}}
			}
			c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(secret("team-a", "s3cret"), secret("default", "wrong")).Build()
			var got *recordingDatasource
			pool := datasource.NewPoolWithFactory(func(sourceType datasource.SourceType, config datasource.Config) (datasource.Datasource, error) {
				got = &recordingDatasource{sourceType: sourceType, config: config}
				return got, nil
			})
			r := &LynqHubReconciler{Client: c, Scheme: scheme, DatasourcePool: pool}
			hub := &lynqv1.LynqHub{ObjectMeta: metav1.ObjectMeta{Name: "hub", Namespace: "team-a"}, Spec: lynqv1.LynqHubSpec{Source: tt.source}}

			_, err := r.queryDatabase(t.Context(), hub)

			if tt.wantErr != "" {
				require.ErrorContains(t, err, tt.wantErr)
				require.Nil(t, got, "nothing is connected to")
				return
			}
			require.NoError(t, err)
			assert.Equal(t, datasource.SourceType(tt.source.Type), got.sourceType)
			assert.Equal(t, tt.want, got.config)
			assert.Equal(t, "t", got.query.Table)
			assert.Equal(t, tt.wantSchema, got.query.Schema)
		})
	}
}

func TestHubSync_RejectsUnusableDatasourceRows(t *testing.T) {
	longUID := strings.Repeat("a", 64)
	tooLongWithForm := strings.Repeat("b", 62)
	tests := []struct {
		name     string
		rows     []tableRow
		rejected []string
	}{
		{
			name:     "invalid UIDs and generated names are skipped",
			rows:     []tableRow{{"active": "1"}, row("Upper", "1"), row("under_score", "1"), row(longUID, "1"), row(tooLongWithForm, "1")},
			rejected: []string{`UID ""`, `UID "Upper"`, `UID "under_score"`, fmt.Sprintf("UID %q", longUID), fmt.Sprintf("UID %q for LynqForm", tooLongWithForm)},
		},
		{
			name:     "all active copies of a duplicate UID are skipped",
			rows:     []tableRow{row("dup", "1"), row("dup", "true"), row("valid", "0")},
			rejected: []string{`UID "dup"`},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h := newHubHarness(t)
			h.setForms("f", "g")
			rows := append(tt.rows, row("valid", "1"))
			h.table.setRows(rows...)
			first := checkRejectedHubRows(t, h, tt.rejected)
			slices.Reverse(rows)
			h.table.setRows(rows...)
			assert.Equal(t, first, checkRejectedHubRows(t, h, tt.rejected))
		})
	}
}

func checkRejectedHubRows(t *testing.T, h *hubHarness, rejected []string) string {
	t.Helper()
	events := h.mustSync()
	assert.Equal(t, []string{"valid-f", "valid-g"}, h.nodeNames())
	assert.Equal(t, int32(2), h.getHub().Status.Desired)
	require.Len(t, events, 1)
	assert.Contains(t, events[0], "Warning InvalidDatasourceRows")
	for _, entry := range rejected {
		assert.Contains(t, events[0], entry)
	}
	return events[0]
}

func TestHubSync_KeepsExistingNodesForRejectedRows(t *testing.T) {
	longUID := strings.Repeat("a", 62)
	for _, tt := range []struct {
		name string
		uid  string
		rows []tableRow
	}{
		{name: "an existing UID becomes duplicated", uid: "tenant", rows: []tableRow{row("tenant", "true"), row("tenant", "yes")}},
		{name: "an existing name exceeds 63 characters", uid: longUID, rows: []tableRow{row(longUID, "true")}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			h := newHubHarness(t)
			h.setForms("f")
			// Seed the node that the hub could create before validating names and duplicates.
			require.NoError(t, h.hub.createLynqNode(h.ctx, h.getHub(), h.getForm("f"), datasource.NodeRow{UID: tt.uid, Activate: "1"}))
			name := tt.uid + "-f"
			before := h.getNode(name)
			h.table.setRows(append(tt.rows, row("valid", "1"))...)

			events := h.mustSync()
			require.Len(t, events, 1)
			assert.Contains(t, events[0], "Warning InvalidDatasourceRows")
			assert.ElementsMatch(t, []string{name, "valid-f"}, h.nodeNames())
			assert.Equal(t, before, h.getNode(name))
			assert.Equal(t, int32(1), h.getHub().Status.Desired)

			h.table.setRows(row("valid", "1"), row(tt.uid, "0"))
			h.mustSync()
			assert.Equal(t, []string{"valid-f"}, h.nodeNames())
		})
	}
}

func TestHubSync_MaxSkewLetsStuckNodeReuseItsSlot(t *testing.T) {
	h := newHubHarness(t)
	h.table.addColumn("image")
	h.setExtraMappings(map[string]string{"image": "image"})
	form := configMapForm("f", map[string]string{"image": "{{ .image }}"})
	form.Spec.Rollout = &lynqv1.RolloutConfig{MaxSkew: 1}
	h.createForm(form)

	h.table.setRows(tableRow{"id": "b", "active": "1", "image": "old"})
	h.mustSync()
	h.markNode("b-f", markReady)
	h.table.setRows(
		tableRow{"id": "a", "active": "1", "image": "bad"},
		tableRow{"id": "b", "active": "1", "image": "old"},
	)
	h.mustSync()
	h.markNode("a-f", markFailed)
	before := h.getNode("b-f")

	h.table.setRows(
		tableRow{"id": "a", "active": "1", "image": "fixed"},
		tableRow{"id": "b", "active": "1", "image": "new"},
	)
	h.mustSync()

	a := h.getNode("a-f")
	assert.JSONEq(t, `{"image":"fixed"}`, a.Annotations["lynq.sh/extra"])
	assert.Equal(t, "1", a.Annotations[lynqv1.AnnotationTemplateGeneration])
	assert.Equal(t, before, h.getNode("b-f"), "the other node must still wait for a slot")
}

// maxSkew paces both the initial creation and a LynqForm rollout across hub syncs. Between
// syncs, the test plays the LynqNode controller and reports every admitted node Ready.
func TestHubSync_MaxSkewSweep(t *testing.T) {
	tests := []struct {
		name    string
		maxSkew int32
		nodes   int
		// syncs each phase takes to admit every node: ceil(nodes / maxSkew), or 1 when unlimited
		wantSyncs int
	}{
		{name: "maxSkew=1 is serial", maxSkew: 1, nodes: 3, wantSyncs: 3},
		{name: "maxSkew=2 over 6 nodes", maxSkew: 2, nodes: 6, wantSyncs: 3},
		{name: "maxSkew=2 over an odd count", maxSkew: 2, nodes: 5, wantSyncs: 3},
		{name: "maxSkew larger than the node count", maxSkew: 5, nodes: 2, wantSyncs: 1},
		{name: "maxSkew=0 is unlimited", maxSkew: 0, nodes: 5, wantSyncs: 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h := newHubHarness(t)
			form := configMapForm("rollout-form", map[string]string{"version": "v1"})
			form.Spec.Rollout = &lynqv1.RolloutConfig{MaxSkew: tt.maxSkew, ProgressDeadlineSeconds: 600}
			h.createForm(form)
			var rows []tableRow
			for i := 1; i <= tt.nodes; i++ {
				rows = append(rows, row(fmt.Sprintf("rollout-node-%d", i), "1"))
			}
			h.table.setRows(rows...)

			limit := tt.maxSkew
			if limit == 0 {
				limit = int32(tt.nodes)
			}

			// runPhase syncs until every node carries the form's current generation, checking
			// after every sync that no more than maxSkew nodes are mid-update.
			runPhase := func(phase string) {
				t.Helper()
				gen := fmt.Sprintf("%d", h.getForm(form.Name).Generation)
				for sync := 1; ; sync++ {
					require.LessOrEqual(t, sync, tt.nodes+1, "%s: the rollout must finish", phase)
					h.mustSync()

					var updating, done []string
					for _, n := range h.nodes() {
						if n.Annotations[lynqv1.AnnotationTemplateGeneration] != gen {
							continue
						}
						if reachedReadyForCurrentSpec(&n) {
							done = append(done, n.Name)
						} else {
							updating = append(updating, n.Name)
						}
					}
					assert.LessOrEqual(t, int32(len(updating)), limit, "%s sync %d: updating %v", phase, sync, updating)
					if rollout := h.formRollout(form.Name); tt.maxSkew > 0 {
						require.NotNil(t, rollout)
						assert.LessOrEqual(t, rollout.UpdatingNodes, tt.maxSkew, "%s sync %d: status.rollout.updatingNodes", phase, sync)
					}
					if len(updating) == 0 && len(done) == tt.nodes {
						assert.Equal(t, tt.wantSyncs+1, sync, "%s: syncs to finish (the last one only records completion)", phase)
						return
					}
					if tt.maxSkew > 0 {
						// Every admitted node reports Ready before the next sync, so each sync
						// fills all maxSkew slots until the nodes run out.
						assert.Equal(t, min(int(limit), tt.nodes-len(done)), len(updating), "%s sync %d: slots filled", phase, sync)
					}
					for _, name := range updating {
						h.markNode(name, markReady)
					}
				}
			}

			runPhase("initial creation")
			require.Len(t, h.nodes(), tt.nodes)
			assertRolloutComplete(t, h, form.Name, tt.maxSkew, tt.nodes)

			// A template edit: new generation, new rendered content.
			edited := h.getForm(form.Name)
			edited.Spec.ConfigMaps = configMapForm(form.Name, map[string]string{"version": "v2"}).Spec.ConfigMaps
			require.NoError(t, h.client.Update(h.ctx, edited))
			require.Equal(t, int64(2), h.getForm(form.Name).Generation)

			runPhase("form generation change")
			for _, n := range h.nodes() {
				assert.Equal(t, "2", n.Annotations[lynqv1.AnnotationTemplateGeneration], n.Name)
				assert.Equal(t, "2", n.Annotations[lynqv1.AnnotationRolloutCompletedGeneration], "%s: completion recorded", n.Name)
				version, _, _ := unstructured.NestedString(h.renderConfigMap(n.Name).Object, "data", "version")
				assert.Equal(t, "v2", version, n.Name)
			}
			assertRolloutComplete(t, h, form.Name, tt.maxSkew, tt.nodes)
		})
	}
}

func assertRolloutComplete(t *testing.T, h *hubHarness, formName string, maxSkew int32, nodes int) {
	t.Helper()
	rollout := h.formRollout(formName)
	if maxSkew == 0 {
		assert.Nil(t, rollout, "rollout status is not tracked when maxSkew is 0")
		return
	}
	require.NotNil(t, rollout)
	assert.Equal(t, lynqv1.RolloutPhaseComplete, rollout.Phase)
	assert.Equal(t, int32(nodes), rollout.ReadyUpdatedNodes)
	assert.Equal(t, int32(0), rollout.UpdatingNodes)
}
