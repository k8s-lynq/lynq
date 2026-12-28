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
	"encoding/json"
	"fmt"
	"reflect"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/tools/record"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/datasource"
)

// TestShouldUpdateLynqNode_CorrectTemplateComparison verifies that
// shouldUpdateLynqNode uses the correct template for generation comparison.
// This prevents the bug where the wrong template was used for multi-template hubs.
func TestShouldUpdateLynqNode_CorrectTemplateComparison(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))

	// Create two templates with different generations
	templateA := &lynqv1.LynqForm{
		ObjectMeta: metav1.ObjectMeta{
			Name:       "template-a",
			Namespace:  "default",
			Generation: 5,
		},
		Spec: lynqv1.LynqFormSpec{
			HubID: "test-hub",
		},
	}

	templateB := &lynqv1.LynqForm{
		ObjectMeta: metav1.ObjectMeta{
			Name:       "template-b",
			Namespace:  "default",
			Generation: 10, // Different generation
		},
		Spec: lynqv1.LynqFormSpec{
			HubID: "test-hub",
		},
	}

	hub := &lynqv1.LynqHub{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "test-hub",
			Namespace: "default",
		},
	}

	// Create a node that references template-a with matching generation
	nodeForTemplateA := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "node1-template-a",
			Namespace: "default",
			Annotations: map[string]string{
				"lynq.sh/hostOrUrl":           "http://example.com",
				"lynq.sh/activate":            "true",
				"lynq.sh/extra":               "{}",
				"lynq.sh/template-generation": "5", // Matches template-a's generation
			},
		},
		Spec: lynqv1.LynqNodeSpec{
			TemplateRef: "template-a", // References template-a
			UID:         "node1",
		},
	}

	fakeClient := fake.NewClientBuilder().
		WithScheme(scheme).
		WithRuntimeObjects(hub, templateA, templateB, nodeForTemplateA).
		Build()

	r := &LynqHubReconciler{
		Client: fakeClient,
		Scheme: scheme,
	}

	ctx := context.Background()

	// The row data matches the node's current data
	row := datasource.NodeRow{
		UID:       "node1",
		HostOrURL: "http://example.com",
		Activate:  "true",
		Extra:     map[string]string{},
	}

	// Build template map (same as production code does)
	templateMap := map[string]*lynqv1.LynqForm{
		templateA.Name: templateA,
		templateB.Name: templateB,
	}

	// Should NOT need update because:
	// - Data is the same
	// - Template generation matches (5 == 5)
	// Before the fix, this would incorrectly return true if template-b (generation 10)
	// was checked instead of template-a (generation 5)
	needsUpdate := r.shouldUpdateLynqNode(ctx, hub, nodeForTemplateA, row, templateMap)

	assert.False(t, needsUpdate,
		"Node should NOT need update when data and template generation match. "+
			"The fix ensures we compare against the correct template (template-a with generation 5), "+
			"not the first template in the list (which might be template-b with generation 10)")
}

// TestShouldUpdateLynqNode_DetectsDataChanges verifies that data changes
// are correctly detected and trigger updates.
func TestShouldUpdateLynqNode_DetectsDataChanges(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))

	template := &lynqv1.LynqForm{
		ObjectMeta: metav1.ObjectMeta{
			Name:       "test-template",
			Namespace:  "default",
			Generation: 1,
		},
		Spec: lynqv1.LynqFormSpec{
			HubID: "test-hub",
		},
	}

	hub := &lynqv1.LynqHub{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "test-hub",
			Namespace: "default",
		},
	}

	tests := []struct {
		name         string
		nodeData     map[string]string
		rowData      datasource.NodeRow
		expectUpdate bool
		description  string
	}{
		{
			name: "should detect hostOrUrl change",
			nodeData: map[string]string{
				"lynq.sh/hostOrUrl":           "http://old.com",
				"lynq.sh/activate":            "true",
				"lynq.sh/extra":               "{}",
				"lynq.sh/template-generation": "1",
			},
			rowData: datasource.NodeRow{
				UID:       "node1",
				HostOrURL: "http://new.com", // Changed
				Activate:  "true",
				Extra:     map[string]string{},
			},
			expectUpdate: true,
			description:  "HostOrURL change should trigger update",
		},
		{
			name: "should detect activate change",
			nodeData: map[string]string{
				"lynq.sh/hostOrUrl":           "http://example.com",
				"lynq.sh/activate":            "true",
				"lynq.sh/extra":               "{}",
				"lynq.sh/template-generation": "1",
			},
			rowData: datasource.NodeRow{
				UID:       "node1",
				HostOrURL: "http://example.com",
				Activate:  "false", // Changed
				Extra:     map[string]string{},
			},
			expectUpdate: true,
			description:  "Activate change should trigger update",
		},
		{
			name: "should detect extra values change",
			nodeData: map[string]string{
				"lynq.sh/hostOrUrl":           "http://example.com",
				"lynq.sh/activate":            "true",
				"lynq.sh/extra":               `{"key":"old"}`,
				"lynq.sh/template-generation": "1",
			},
			rowData: datasource.NodeRow{
				UID:       "node1",
				HostOrURL: "http://example.com",
				Activate:  "true",
				Extra:     map[string]string{"key": "new"}, // Changed
			},
			expectUpdate: true,
			description:  "Extra values change should trigger update",
		},
		{
			name: "should NOT update when all data matches",
			nodeData: map[string]string{
				"lynq.sh/hostOrUrl":           "http://example.com",
				"lynq.sh/activate":            "true",
				"lynq.sh/extra":               `{"key":"value"}`,
				"lynq.sh/template-generation": "1",
			},
			rowData: datasource.NodeRow{
				UID:       "node1",
				HostOrURL: "http://example.com",
				Activate:  "true",
				Extra:     map[string]string{"key": "value"}, // Same
			},
			expectUpdate: false,
			description:  "No change should NOT trigger update",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			node := &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Name:        "test-node",
					Namespace:   "default",
					Annotations: tt.nodeData,
				},
				Spec: lynqv1.LynqNodeSpec{
					TemplateRef: "test-template",
					UID:         "node1",
				},
			}

			fakeClient := fake.NewClientBuilder().
				WithScheme(scheme).
				WithRuntimeObjects(hub, template, node).
				Build()

			r := &LynqHubReconciler{
				Client: fakeClient,
				Scheme: scheme,
			}

			ctx := context.Background()
			templateMap := map[string]*lynqv1.LynqForm{template.Name: template}
			needsUpdate := r.shouldUpdateLynqNode(ctx, hub, node, tt.rowData, templateMap)

			assert.Equal(t, tt.expectUpdate, needsUpdate, tt.description)
		})
	}
}

// TestShouldUpdateLynqNode_DetectsTemplateGenerationChange verifies that
// template generation changes are correctly detected.
func TestShouldUpdateLynqNode_DetectsTemplateGenerationChange(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))

	// Template with updated generation
	template := &lynqv1.LynqForm{
		ObjectMeta: metav1.ObjectMeta{
			Name:       "test-template",
			Namespace:  "default",
			Generation: 5, // Updated generation
		},
		Spec: lynqv1.LynqFormSpec{
			HubID: "test-hub",
		},
	}

	hub := &lynqv1.LynqHub{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "test-hub",
			Namespace: "default",
		},
	}

	// Node still has old template generation
	extraJSON, _ := json.Marshal(map[string]string{})
	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "test-node",
			Namespace: "default",
			Annotations: map[string]string{
				"lynq.sh/hostOrUrl":           "http://example.com",
				"lynq.sh/activate":            "true",
				"lynq.sh/extra":               string(extraJSON),
				"lynq.sh/template-generation": "3", // Old generation
			},
		},
		Spec: lynqv1.LynqNodeSpec{
			TemplateRef: "test-template",
			UID:         "node1",
		},
	}

	fakeClient := fake.NewClientBuilder().
		WithScheme(scheme).
		WithRuntimeObjects(hub, template, node).
		Build()

	r := &LynqHubReconciler{
		Client: fakeClient,
		Scheme: scheme,
	}

	ctx := context.Background()
	row := datasource.NodeRow{
		UID:       "node1",
		HostOrURL: "http://example.com",
		Activate:  "true",
		Extra:     map[string]string{},
	}

	templateMap := map[string]*lynqv1.LynqForm{template.Name: template}
	needsUpdate := r.shouldUpdateLynqNode(ctx, hub, node, row, templateMap)

	assert.True(t, needsUpdate,
		"Template generation change (3 -> 5) should trigger update")
}

// TestShouldUpdateLynqNode_MultiTemplateScenario is a comprehensive test
// for the multi-template hub scenario that was causing the original bug.
func TestShouldUpdateLynqNode_MultiTemplateScenario(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))

	hub := &lynqv1.LynqHub{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "multi-template-hub",
			Namespace: "default",
		},
	}

	// Two templates with very different generations
	webTemplate := &lynqv1.LynqForm{
		ObjectMeta: metav1.ObjectMeta{
			Name:       "web-template",
			Namespace:  "default",
			Generation: 3,
		},
		Spec: lynqv1.LynqFormSpec{
			HubID: "multi-template-hub",
		},
	}

	workerTemplate := &lynqv1.LynqForm{
		ObjectMeta: metav1.ObjectMeta{
			Name:       "worker-template",
			Namespace:  "default",
			Generation: 15, // Much higher generation
		},
		Spec: lynqv1.LynqFormSpec{
			HubID: "multi-template-hub",
		},
	}

	// Nodes for different templates
	extraJSON, _ := json.Marshal(map[string]string{})

	webNode := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "tenant1-web-template",
			Namespace: "default",
			Annotations: map[string]string{
				"lynq.sh/hostOrUrl":           "http://tenant1.com",
				"lynq.sh/activate":            "true",
				"lynq.sh/extra":               string(extraJSON),
				"lynq.sh/template-generation": "3", // Matches web-template
			},
		},
		Spec: lynqv1.LynqNodeSpec{
			TemplateRef: "web-template",
			UID:         "tenant1",
		},
	}

	workerNode := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:      "tenant1-worker-template",
			Namespace: "default",
			Annotations: map[string]string{
				"lynq.sh/hostOrUrl":           "http://tenant1.com",
				"lynq.sh/activate":            "true",
				"lynq.sh/extra":               string(extraJSON),
				"lynq.sh/template-generation": "15", // Matches worker-template
			},
		},
		Spec: lynqv1.LynqNodeSpec{
			TemplateRef: "worker-template",
			UID:         "tenant1",
		},
	}

	fakeClient := fake.NewClientBuilder().
		WithScheme(scheme).
		WithRuntimeObjects(hub, webTemplate, workerTemplate, webNode, workerNode).
		Build()

	r := &LynqHubReconciler{
		Client: fakeClient,
		Scheme: scheme,
	}

	ctx := context.Background()
	row := datasource.NodeRow{
		UID:       "tenant1",
		HostOrURL: "http://tenant1.com",
		Activate:  "true",
		Extra:     map[string]string{},
	}

	templateMap := map[string]*lynqv1.LynqForm{
		webTemplate.Name:    webTemplate,
		workerTemplate.Name: workerTemplate,
	}

	t.Run("web node should not need update when web template unchanged", func(t *testing.T) {
		needsUpdate := r.shouldUpdateLynqNode(ctx, hub, webNode, row, templateMap)
		assert.False(t, needsUpdate,
			"Web node should NOT need update. "+
				"Before fix: would incorrectly compare against worker-template (gen 15) "+
				"instead of web-template (gen 3), causing unnecessary update")
	})

	t.Run("worker node should not need update when worker template unchanged", func(t *testing.T) {
		needsUpdate := r.shouldUpdateLynqNode(ctx, hub, workerNode, row, templateMap)
		assert.False(t, needsUpdate,
			"Worker node should NOT need update when its template generation matches")
	})

	t.Run("web node should need update when web template changes", func(t *testing.T) {
		// Simulate template update
		updatedWebTemplate := webTemplate.DeepCopy()
		updatedWebTemplate.Generation = 4
		updatedTemplateMap := map[string]*lynqv1.LynqForm{
			updatedWebTemplate.Name: updatedWebTemplate,
			workerTemplate.Name:     workerTemplate,
		}

		fakeClient := fake.NewClientBuilder().
			WithScheme(scheme).
			WithRuntimeObjects(hub, updatedWebTemplate, workerTemplate, webNode, workerNode).
			Build()
		r := &LynqHubReconciler{Client: fakeClient, Scheme: scheme}

		needsUpdate := r.shouldUpdateLynqNode(ctx, hub, webNode, row, updatedTemplateMap)
		assert.True(t, needsUpdate,
			"Web node SHOULD need update when web-template generation changes (3 -> 4)")
	})
}

// updateLynqNode tells why it updated a node: a LynqForm change wins over a row change, and extra
// values alone emit nothing, or a busy column would flood the namespace with events.
func TestUpdateLynqNode_EventSelection(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))
	hub := &lynqv1.LynqHub{ObjectMeta: metav1.ObjectMeta{Name: "hub", Namespace: "default"}}

	for _, tt := range []struct {
		name       string
		generation int64
		hostOrURL  string
		plan       string
		wantEvent  string
	}{
		{name: "form changed", generation: 2, hostOrURL: "http://old.example", plan: "basic", wantEvent: "TemplateApplied"},
		{name: "form and row changed", generation: 2, hostOrURL: "http://new.example", plan: "basic", wantEvent: "TemplateApplied"},
		{name: "row changed", generation: 1, hostOrURL: "http://new.example", plan: "basic", wantEvent: "DataUpdated"},
		{name: "only extra values changed", generation: 1, hostOrURL: "http://old.example", plan: "pro"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			// Given a LynqNode written for generation 1 of its LynqForm
			form := &lynqv1.LynqForm{
				ObjectMeta: metav1.ObjectMeta{Name: "web", Namespace: "default", Generation: tt.generation},
				Spec:       lynqv1.LynqFormSpec{HubID: "hub"},
			}
			node := &lynqv1.LynqNode{ObjectMeta: metav1.ObjectMeta{Name: "acme-web", Namespace: "default", Annotations: map[string]string{
				"lynq.sh/hostOrUrl":           "http://old.example",
				"lynq.sh/activate":            "1",
				"lynq.sh/extra":               `{"plan":"basic"}`,
				"lynq.sh/template-generation": "1",
			}}}
			recorder := record.NewFakeRecorder(10)
			c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(node).Build()
			r := &LynqHubReconciler{Client: c, Scheme: scheme, Recorder: recorder}

			// When the hub updates it
			row := datasource.NodeRow{UID: "acme", HostOrURL: tt.hostOrURL, Activate: "1", Extra: map[string]string{"plan": tt.plan}}
			require.NoError(t, r.updateLynqNode(context.Background(), hub, form, node, row))

			// Then exactly the matching event is emitted, and the new row is stored either way
			if tt.wantEvent == "" {
				assert.Empty(t, recorder.Events)
			} else {
				require.Len(t, recorder.Events, 1)
				assert.Contains(t, <-recorder.Events, " "+tt.wantEvent+" ")
			}
			got := &lynqv1.LynqNode{}
			require.NoError(t, c.Get(context.Background(), client.ObjectKeyFromObject(node), got))
			assert.Equal(t, fmt.Sprintf(`{"plan":%q}`, tt.plan), got.Annotations["lynq.sh/extra"])
		})
	}
}

// configMapSpec is a ConfigMap resource body: the fake client round-trips objects through JSON,
// which needs a kind.
var configMapSpec = unstructured.Unstructured{Object: map[string]interface{}{"apiVersion": "v1", "kind": "ConfigMap"}}

// A LynqNode written before targetNamespace was rendered stores the template. syncExistingNode must
// write the rendered namespace even when maxSkew admits no update: the nodes this repairs are not
// Ready because of the stale namespace, so they hold the very slots an update would need. The
// repair must not move the node's rollout annotations either.
func TestSyncExistingNode_RepairsUnrenderedTargetNamespaceDespiteMaxSkew(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))

	form := &lynqv1.LynqForm{
		ObjectMeta: metav1.ObjectMeta{Name: "web", Namespace: "default", Generation: 2},
		Spec: lynqv1.LynqFormSpec{
			HubID:   "hub",
			Rollout: &lynqv1.RolloutConfig{MaxSkew: 1},
			ConfigMaps: []lynqv1.TResource{{
				ID: "cm", NameTemplate: "{{ .uid }}-cm", TargetNamespace: "{{ .uid }}-ns", Spec: configMapSpec,
			}},
		},
	}
	hub := &lynqv1.LynqHub{ObjectMeta: metav1.ObjectMeta{Name: "hub", Namespace: "default"}}
	extraJSON, _ := json.Marshal(map[string]string{})
	annotations := map[string]string{
		"lynq.sh/hostOrUrl":            "",
		"lynq.sh/activate":             "1",
		"lynq.sh/extra":                string(extraJSON),
		"lynq.sh/template-generation":  "2",
		"lynq.sh/rollout-update-start": "2026-01-01T00:00:00Z",
	}
	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{Name: "acme-web", Namespace: "default", Annotations: annotations},
		Spec: lynqv1.LynqNodeSpec{
			TemplateRef: "web",
			UID:         "acme",
			ConfigMaps: []lynqv1.TResource{{
				ID: "cm", NameTemplate: "acme-cm", TargetNamespace: "{{ .uid }}-ns", Spec: configMapSpec,
			}},
		},
	}
	c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(hub, form, node).Build()
	r := &LynqHubReconciler{Client: c, Scheme: scheme}
	row := datasource.NodeRow{UID: "acme", Activate: "1", Extra: map[string]string{}}
	admitted := false
	admit := func() bool { admitted = true; return false } // every maxSkew slot is taken

	r.syncExistingNode(context.Background(), hub, form, node, row, map[string]*lynqv1.LynqForm{"web": form}, admit)

	got := &lynqv1.LynqNode{}
	require.NoError(t, c.Get(context.Background(), client.ObjectKeyFromObject(node), got))
	assert.Equal(t, "acme-ns", got.Spec.ConfigMaps[0].TargetNamespace)
	assert.False(t, admitted, "a repair is not an update and must not ask for a maxSkew slot")
	assert.Equal(t, annotations["lynq.sh/rollout-update-start"], got.Annotations["lynq.sh/rollout-update-start"])
	assert.Equal(t, "2", got.Annotations["lynq.sh/template-generation"])
}

// A stale node whose row also changed needs an update that maxSkew throttles. The repair must not
// wait behind it: stale nodes hold the slots, so it would never come.
func TestSyncExistingNode_RepairsUnrenderedTargetNamespaceOfAThrottledUpdate(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))

	form := &lynqv1.LynqForm{
		ObjectMeta: metav1.ObjectMeta{Name: "web", Namespace: "default", Generation: 2},
		Spec: lynqv1.LynqFormSpec{
			HubID:   "hub",
			Rollout: &lynqv1.RolloutConfig{MaxSkew: 1},
			ConfigMaps: []lynqv1.TResource{{
				ID: "cm", NameTemplate: "{{ .uid }}-cm", TargetNamespace: "{{ .uid }}-ns", Spec: configMapSpec,
			}},
		},
	}
	hub := &lynqv1.LynqHub{ObjectMeta: metav1.ObjectMeta{Name: "hub", Namespace: "default"}}
	extraJSON, _ := json.Marshal(map[string]string{})
	annotations := map[string]string{
		"lynq.sh/hostOrUrl":            "",
		"lynq.sh/activate":             "1",
		"lynq.sh/extra":                string(extraJSON),
		"lynq.sh/template-generation":  "2",
		"lynq.sh/rollout-update-start": "2026-01-01T00:00:00Z",
	}
	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{Name: "acme-web", Namespace: "default", Annotations: annotations},
		Spec: lynqv1.LynqNodeSpec{
			TemplateRef: "web",
			UID:         "acme",
			ConfigMaps: []lynqv1.TResource{{
				ID: "cm", NameTemplate: "acme-cm", TargetNamespace: "{{ .uid }}-ns", Spec: configMapSpec,
			}},
		},
	}
	c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(hub, form, node).Build()
	r := &LynqHubReconciler{Client: c, Scheme: scheme}
	row := datasource.NodeRow{UID: "acme", Activate: "1", Extra: map[string]string{"plan": "pro"}} // the row changed too
	admitted := false
	admit := func() bool { admitted = true; return false } // every maxSkew slot is taken

	outcome := r.syncExistingNode(context.Background(), hub, form, node, row, map[string]*lynqv1.LynqForm{"web": form}, admit)
	assert.Equal(t, existingNodeThrottled, outcome, "the row update itself still waits for a slot")

	got := &lynqv1.LynqNode{}
	require.NoError(t, c.Get(context.Background(), client.ObjectKeyFromObject(node), got))
	assert.Equal(t, "acme-ns", got.Spec.ConfigMaps[0].TargetNamespace)
	assert.True(t, admitted, "the row update asks for a slot")
	assert.Equal(t, annotations["lynq.sh/rollout-update-start"], got.Annotations["lynq.sh/rollout-update-start"])
	assert.Equal(t, "2", got.Annotations["lynq.sh/template-generation"])
}

// staleTargetNamespaces renders the stored template with the node's own stored variables, so it
// names where the object was applied, and leaves alone what it cannot render or what keeps braces.
func TestStaleTargetNamespaces(t *testing.T) {
	repair := func(source, stored string, extra map[string]string) map[string]string {
		extraJSON, _ := json.Marshal(extra)
		node := &lynqv1.LynqNode{
			ObjectMeta: metav1.ObjectMeta{Annotations: map[string]string{
				"lynq.sh/activate": "1",
				"lynq.sh/extra":    string(extraJSON),
			}},
			Spec: lynqv1.LynqNodeSpec{UID: "acme", TemplateRef: "web", ConfigMaps: []lynqv1.TResource{{
				ID: "cm", NameTemplate: "acme-cm", TargetNamespace: stored,
			}}},
		}
		form := &lynqv1.LynqForm{Spec: lynqv1.LynqFormSpec{ConfigMaps: []lynqv1.TResource{{
			ID: "cm", TargetNamespace: source,
		}}}}
		return staleTargetNamespaces(node, form)
	}

	assert.Equal(t, map[string]string{"cm": "acme-ns"}, repair("{{ .uid }}-ns", "{{ .uid }}-ns", nil))
	assert.Equal(t, map[string]string{"cm": "acme-ns"}, repair("{{ .host }}-ns", "{{ .host }}-ns", nil),
		"an empty hostOrUrl falls back to the uid, as when the object was applied")
	assert.Equal(t, map[string]string{"cm": "free-ns"}, repair("{{ .plan }}-ns", "{{ .plan }}-ns", map[string]string{"plan": "free"}),
		"the stored row values, not the current row: a row change is an update and waits for maxSkew")
	assert.Empty(t, repair("{{ .uid }}-ns", "acme-ns", nil), "already rendered")
	assert.Empty(t, repair("{{ .missing }}", "{{ .missing }}", nil), "render fails")
	assert.Empty(t, repair("{{ .ns }}", "{{ .ns }}", map[string]string{"ns": ""}), "renders empty")
	assert.Empty(t, repair("{{ .ns }}", "{{ .ns }}", map[string]string{"ns": "{{a}}"}), "the rendered value has braces")
	assert.Empty(t, repair("{{ .ns }}", "{{ .uid }}", map[string]string{"ns": "{{ .uid }}"}), "row values are not namespace templates")
	assert.Empty(t, repair("{{ .uid }}-new-ns", "{{ .uid }}-ns", nil),
		"a stale namespace from an older LynqForm waits for the update admitted by maxSkew")
}

// resourceLists must cover every resource list of a LynqNodeSpec, each once, or a repair would
// miss a kind.
func TestResourceListsCoverEveryResourceKind(t *testing.T) {
	var spec lynqv1.LynqNodeSpec
	for _, list := range resourceLists(&spec) {
		*list = append(*list, lynqv1.TResource{ID: "x"})
	}
	v := reflect.ValueOf(spec)
	resourceType := reflect.TypeOf([]lynqv1.TResource{})
	for i := 0; i < v.NumField(); i++ {
		if v.Field(i).Type() == resourceType {
			assert.Equal(t, 1, v.Field(i).Len(), "spec.%s", v.Type().Field(i).Name)
		}
	}
}

// Keys recorded before targetNamespace was resolved name a template as their namespace. No object
// lives there, so orphan cleanup must not send API calls for them.
func TestFindOrphanedResourcesSkipsTemplateNamespaceKeys(t *testing.T) {
	r := &LynqNodeReconciler{}
	previous := []string{
		"ConfigMap/{{ .uid }}-ns/acme-cm@cm",
		"ConfigMap/default/old-cm@old",
		"ConfigMap/acme-ns/acme-cm@cm",
	}
	current := map[string]bool{"ConfigMap/acme-ns/acme-cm@cm": true}
	assert.Equal(t, []string{"ConfigMap/default/old-cm@old"}, r.findOrphanedResources(previous, current))
}

// An admitted update that fails must not skip the repair: a node whose update keeps failing would
// otherwise keep its stale namespace and its maxSkew slot.
func TestSyncExistingNode_RepairsWhenTheAdmittedUpdateFails(t *testing.T) {
	scheme := runtime.NewScheme()
	require.NoError(t, lynqv1.AddToScheme(scheme))

	form := &lynqv1.LynqForm{
		ObjectMeta: metav1.ObjectMeta{Name: "web", Namespace: "default", Generation: 3},
		Spec: lynqv1.LynqFormSpec{
			HubID: "hub",
			ConfigMaps: []lynqv1.TResource{{
				// The new generation does not render: updateLynqNode fails.
				ID: "cm", NameTemplate: "{{ .missing }}-cm", TargetNamespace: "{{ .uid }}-ns", Spec: configMapSpec,
			}},
		},
	}
	hub := &lynqv1.LynqHub{ObjectMeta: metav1.ObjectMeta{Name: "hub", Namespace: "default"}}
	extraJSON, _ := json.Marshal(map[string]string{})
	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{Name: "acme-web", Namespace: "default", Annotations: map[string]string{
			"lynq.sh/hostOrUrl":           "",
			"lynq.sh/activate":            "1",
			"lynq.sh/extra":               string(extraJSON),
			"lynq.sh/template-generation": "2",
		}},
		Spec: lynqv1.LynqNodeSpec{
			TemplateRef: "web",
			UID:         "acme",
			ConfigMaps: []lynqv1.TResource{{
				ID: "cm", NameTemplate: "acme-cm", TargetNamespace: "{{ .uid }}-ns", Spec: configMapSpec,
			}},
		},
	}
	c := fake.NewClientBuilder().WithScheme(scheme).WithObjects(hub, form, node).Build()
	r := &LynqHubReconciler{Client: c, Scheme: scheme, Recorder: record.NewFakeRecorder(10)}
	row := datasource.NodeRow{UID: "acme", Activate: "1", Extra: map[string]string{}}

	outcome := r.syncExistingNode(context.Background(), hub, form, node, row,
		map[string]*lynqv1.LynqForm{"web": form}, func() bool { return true })

	assert.Equal(t, existingNodeUnchanged, outcome)
	got := &lynqv1.LynqNode{}
	require.NoError(t, c.Get(context.Background(), client.ObjectKeyFromObject(node), got))
	assert.Equal(t, "acme-ns", got.Spec.ConfigMaps[0].TargetNamespace)
	assert.Equal(t, "2", got.Annotations["lynq.sh/template-generation"], "the failed update changed nothing else")
}

// Old applied-resource keys with a template namespace are rewritten to where the object was
// applied, so a resource removed in the same update is cleaned up in its real namespace.
func TestRenderTemplateKeys(t *testing.T) {
	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{Annotations: map[string]string{"lynq.sh/activate": "1"}},
		Spec:       lynqv1.LynqNodeSpec{UID: "acme", TemplateRef: "web"},
	}
	got := renderTemplateKeys(node, []string{
		"ConfigMap/{{ .uid }}-ns/acme-cm@cm",
		"ConfigMap/default/plain@p",
		"ConfigMap/{{ .missing }}/x@x",
	})
	assert.Equal(t, []string{
		"ConfigMap/acme-ns/acme-cm@cm",
		"ConfigMap/default/plain@p",
		"ConfigMap/{{ .missing }}/x@x",
	}, got)
}
