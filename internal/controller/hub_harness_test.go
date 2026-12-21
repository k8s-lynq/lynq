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
	"fmt"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	apiequality "k8s.io/apimachinery/pkg/api/equality"
	"k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/tools/record"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/datasource"
	"github.com/k8s-lynq/lynq/internal/datasource/query"
	"github.com/k8s-lynq/lynq/internal/metrics"
	"github.com/k8s-lynq/lynq/internal/render"
	"github.com/k8s-lynq/lynq/internal/template"
)

func TestHubSync_CountsOnlyDesiredNodes(t *testing.T) {
	h := newHubHarness(t)
	h.setForms("f")
	h.table.setRows(row("valid", "1"), row("duplicate-ready", "1"), row("duplicate-failed", "1"))
	h.mustSync()
	for _, name := range []string{"valid-f", "duplicate-ready-f"} {
		h.markNode(name, markReady)
	}
	h.markNode("duplicate-failed-f", markFailed)
	h.mustSync()
	require.Equal(t, int32(2), h.getHub().Status.Ready)
	require.Equal(t, int32(1), h.getHub().Status.Failed)

	h.table.setRows(row("valid", "1"), row("duplicate-ready", "1"), row("duplicate-ready", "1"),
		row("duplicate-failed", "1"), row("duplicate-failed", "1"))
	h.mustSync()
	require.ElementsMatch(t, []string{"duplicate-failed-f", "duplicate-ready-f", "valid-f"}, h.nodeNames())
	got := h.getHub().Status
	require.Equal(t, int32(1), got.Desired)
	require.Equal(t, int32(1), got.Ready)
	require.Zero(t, got.Failed)

	valid := h.getNode("valid-f")
	valid.Finalizers = []string{LynqNodeFinalizer}
	require.NoError(t, h.client.Update(h.ctx, valid))
	require.NoError(t, h.client.Delete(h.ctx, valid))
	h.mustSync()
	got = h.getHub().Status
	require.Equal(t, int32(1), got.Desired)
	require.Zero(t, got.Ready)
	require.Zero(t, got.Failed)
}

func TestHubSync_RejectsLynqNodeNameCollisions(t *testing.T) {
	for _, tt := range []struct {
		name         string
		occupantHub  string
		rows         []tableRow
		wantNames    []string
		wantDesired  int32
		wantMessages []string
	}{
		{
			name:      "both pairs with the same desired name are skipped",
			rows:      []tableRow{row("acme", "true"), row("acme-api", "true")},
			wantNames: []string{"acme-api-api-web", "acme-web"}, wantDesired: 2,
			wantMessages: []string{`UID "acme" for LynqForm "api-web"`, `UID "acme-api" for LynqForm "web"`, `duplicate LynqNode name "acme-api-web"`},
		},
		{
			name:        "an existing node is kept when its pair collides",
			occupantHub: harnessHub,
			rows:        []tableRow{row("acme", "true"), row("acme-api", "true")},
			wantNames:   []string{"acme-api-api-web", "acme-api-web", "acme-web"}, wantDesired: 2,
			wantMessages: []string{`UID "acme" for LynqForm "api-web"`, `UID "acme-api" for LynqForm "web"`},
		},
		{
			name:        "a name occupied by another hub is reported and excluded",
			occupantHub: "other",
			rows:        []tableRow{row("acme", "true")},
			wantNames:   []string{"acme-api-web", "acme-web"}, wantDesired: 1,
			wantMessages: []string{`UID "acme" for LynqForm "api-web"`, `LynqNode name "acme-api-web" is already used`, `hub label "other"`},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			h := newHubHarness(t)
			h.setForms("api-web", "web")
			const name = "acme-api-web"
			var before *lynqv1.LynqNode
			if tt.occupantHub != "" {
				hub := h.getHub()
				hub.Name = tt.occupantHub
				require.NoError(t, h.hub.createLynqNode(h.ctx, hub, h.getForm("web"), datasource.NodeRow{UID: "acme-api", Activate: "1"}))
				before = h.getNode(name)
			}
			h.table.setRows(tt.rows...)

			events := h.mustSync()

			require.Equal(t, tt.wantNames, h.nodeNames())
			require.Equal(t, tt.wantDesired, h.getHub().Status.Desired)
			require.Len(t, events, 1)
			require.Contains(t, events[0], "Warning InvalidDatasourceRows")
			for _, message := range tt.wantMessages {
				require.Contains(t, events[0], message)
			}
			if before != nil {
				require.Equal(t, before, h.getNode(name))
			}
		})
	}
}

// =============================================================================
// Fake datasource
// =============================================================================

// fakeTable is the datasource table a hubHarness syncs from. Tests edit its rows between hub
// syncs the way the E2E suite edited the MySQL table.
//
// QueryRows runs the real query plan (internal/datasource/query) and the real activate rule
// (render.IsActive) over the rows, so column mapping, NULL handling and truthy conversion are the
// adapters' own. A mapped column the table lacks fails the query, as SQL does.
type fakeTable struct {
	mu         sync.Mutex
	columns    map[string]bool
	rows       []map[string]*string
	queryErr   error
	factoryErr error
	queries    int
}

func newFakeTable(columns ...string) *fakeTable {
	t := &fakeTable{columns: map[string]bool{}}
	for _, c := range columns {
		t.columns[c] = true
	}
	return t
}

// tableRow is one row: column → value. A column that is absent reads as SQL NULL.
type tableRow map[string]string

// row builds an {id, active} row, the shape of the E2E suite's test table.
func row(id, active string) tableRow { return tableRow{"id": id, "active": active} }

// setRows replaces the table contents.
func (t *fakeTable) setRows(rows ...tableRow) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.rows = nil
	for _, r := range rows {
		stored := map[string]*string{}
		for k, v := range r {
			stored[k] = &v
		}
		t.rows = append(t.rows, stored)
	}
}

func (t *fakeTable) addColumn(name string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.columns[name] = true
}

func (t *fakeTable) setQueryErr(err error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.queryErr = err
}

func (t *fakeTable) setFactoryErr(err error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.factoryErr = err
}

// factory is the datasource.Pool constructor: every hub reads this table.
func (t *fakeTable) factory(datasource.SourceType, datasource.Config) (datasource.Datasource, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.factoryErr != nil {
		return nil, t.factoryErr
	}
	return &fakeDatasource{table: t}, nil
}

type fakeDatasource struct{ table *fakeTable }

// QueryRows is what the LynqHub controller calls: the active rows, plus the UIDs of the
// inactive ones it uses to record a deactivated row's delete reason.
func (d *fakeDatasource) QueryRows(ctx context.Context, cfg datasource.QueryConfig) (datasource.QueryResult, error) {
	t := d.table
	t.mu.Lock()
	defer t.mu.Unlock()
	t.queries++
	if _, ok := ctx.Deadline(); !ok {
		return datasource.QueryResult{}, fmt.Errorf("query issued without a deadline")
	}
	if t.queryErr != nil {
		return datasource.QueryResult{}, t.queryErr
	}
	plan := query.NewPlan(query.Mappings{
		Table:     cfg.Table,
		UID:       cfg.ValueMappings.UID,
		HostOrURL: cfg.ValueMappings.HostOrURL,
		Activate:  cfg.ValueMappings.Activate,
		Extra:     cfg.ExtraMappings,
	})
	for _, col := range plan.Columns() {
		if !t.columns[col] {
			return datasource.QueryResult{}, fmt.Errorf("failed to query nodes: Error 1054 (42S22): Unknown column '%s' in 'field list'", col)
		}
	}
	var out datasource.QueryResult
	for _, stored := range t.rows {
		values := make([]*string, len(plan.Columns()))
		for i, col := range plan.Columns() {
			values[i] = stored[col]
		}
		r := plan.Row(values)
		if render.IsActive(r.Activate) {
			out.Active = append(out.Active, datasource.NodeRow{UID: r.UID, HostOrURL: r.HostOrURL, Activate: r.Activate, Extra: r.Extra})
		} else {
			out.InactiveUIDs = append(out.InactiveUIDs, r.UID)
		}
	}
	return out, nil
}

func (d *fakeDatasource) Close() error { return nil }

// =============================================================================
// Hub harness
// =============================================================================

const (
	harnessNamespace = "default"
	harnessHub       = "sync-hub"
)

// hubHarness runs the LynqHub controller's Reconcile against a fake API server and a fakeTable.
//
// The fake API server bumps metadata.generation on a spec change (LynqNode, LynqForm), as the
// real one does, so "the LynqNode controller has not observed this update yet" is visible to the
// maxSkew count. Nothing runs the LynqNode controller: tests play its part with markNode, and the
// garbage collector's with collectOrphans.
type hubHarness struct {
	t        *testing.T
	ctx      context.Context
	scheme   *runtime.Scheme
	client   client.Client
	recorder *record.FakeRecorder
	table    *fakeTable
	hub      *LynqHubReconciler
	formR    *LynqFormReconciler
	hubUID   int
}

func newHubHarness(t *testing.T) *hubHarness {
	t.Helper()
	h := &hubHarness{
		t:        t,
		ctx:      context.Background(),
		scheme:   runtime.NewScheme(),
		recorder: record.NewFakeRecorder(10000),
		table:    newFakeTable("id", "active"),
	}
	require.NoError(t, lynqv1.AddToScheme(h.scheme))
	t.Cleanup(func() {
		for _, m := range []interface{ DeleteLabelValues(...string) bool }{metrics.HubDesired, metrics.HubReady, metrics.HubFailed} {
			m.DeleteLabelValues(harnessHub, harnessNamespace)
		}
	})

	h.client = fake.NewClientBuilder().
		WithScheme(h.scheme).
		WithIndex(&lynqv1.LynqNode{}, nodeTemplateRefField, nodeTemplateRefIndex).
		WithStatusSubresource(&lynqv1.LynqHub{}, &lynqv1.LynqForm{}, &lynqv1.LynqNode{}).
		WithInterceptorFuncs(interceptor.Funcs{
			Create: func(ctx context.Context, c client.WithWatch, obj client.Object, opts ...client.CreateOption) error {
				if obj.GetGeneration() == 0 {
					obj.SetGeneration(1)
				}
				return c.Create(ctx, obj, opts...)
			},
			Update: func(ctx context.Context, c client.WithWatch, obj client.Object, opts ...client.UpdateOption) error {
				stored, ok := obj.DeepCopyObject().(client.Object)
				if !ok {
					return fmt.Errorf("unexpected object %T", obj)
				}
				if err := c.Get(ctx, client.ObjectKeyFromObject(obj), stored); err != nil {
					return err
				}
				gen := stored.GetGeneration()
				if !apiequality.Semantic.DeepEqual(specOf(stored), specOf(obj)) {
					gen++
				}
				obj.SetGeneration(gen)
				return c.Update(ctx, obj, opts...)
			},
		}).
		Build()

	pool := datasource.NewPoolWithFactory(h.table.factory)
	t.Cleanup(pool.CloseAll)
	h.hub = &LynqHubReconciler{Client: h.client, Scheme: h.scheme, Recorder: h.recorder, DatasourcePool: pool}
	h.formR = &LynqFormReconciler{Client: h.client, Scheme: h.scheme, Recorder: h.recorder}
	h.createHub(nil)
	return h
}

// specOf is the part of an object whose change moves metadata.generation.
func specOf(obj client.Object) any {
	switch o := obj.(type) {
	case *lynqv1.LynqNode:
		return o.Spec
	case *lynqv1.LynqForm:
		return o.Spec
	case *lynqv1.LynqHub:
		return o.Spec
	default:
		return nil
	}
}

// createHub creates the harness hub (MySQL source, uid=id, activate=active) with a fresh UID.
func (h *hubHarness) createHub(extra map[string]string) {
	h.t.Helper()
	h.hubUID++
	hub := &lynqv1.LynqHub{
		ObjectMeta: metav1.ObjectMeta{
			Name: harnessHub, Namespace: harnessNamespace,
			UID: types.UID(fmt.Sprintf("hub-uid-%d", h.hubUID)),
		},
		Spec: lynqv1.LynqHubSpec{
			Source: lynqv1.DataSource{
				Type:         lynqv1.SourceTypeMySQL,
				SyncInterval: "30s",
				MySQL:        &lynqv1.MySQLSource{Host: "mysql", Port: 3306, Username: "lynq", Database: "lynq", Table: "nodes"},
			},
			ValueMappings:      lynqv1.ValueMappings{UID: "id", Activate: "active"},
			ExtraValueMappings: extra,
		},
	}
	require.NoError(h.t, h.client.Create(h.ctx, hub))
}

func (h *hubHarness) getHub() *lynqv1.LynqHub {
	h.t.Helper()
	hub := &lynqv1.LynqHub{}
	require.NoError(h.t, h.client.Get(h.ctx, types.NamespacedName{Namespace: harnessNamespace, Name: harnessHub}, hub))
	return hub
}

// setExtraMappings changes the hub's extraValueMappings.
func (h *hubHarness) setExtraMappings(extra map[string]string) {
	h.t.Helper()
	hub := h.getHub()
	hub.Spec.ExtraValueMappings = extra
	require.NoError(h.t, h.client.Update(h.ctx, hub))
}

// deleteHub deletes the hub the way kubectl does: the API server sets deletionTimestamp, the
// hub's finalizer runs on the next reconcile, and the garbage collector then removes the
// LynqNodes the hub owns.
func (h *hubHarness) deleteHub() {
	h.t.Helper()
	require.NoError(h.t, h.client.Delete(h.ctx, h.getHub()))
	_, err := h.hub.Reconcile(h.ctx, ctrl.Request{NamespacedName: types.NamespacedName{Namespace: harnessNamespace, Name: harnessHub}})
	require.NoError(h.t, err)
	err = h.client.Get(h.ctx, types.NamespacedName{Namespace: harnessNamespace, Name: harnessHub}, &lynqv1.LynqHub{})
	require.True(h.t, errors.IsNotFound(err), "the hub's finalizer must be released: %v", err)
	h.collectOrphans()
}

// collectOrphans plays the Kubernetes garbage collector: LynqNodes whose controller owner no
// longer exists are deleted.
func (h *hubHarness) collectOrphans() {
	h.t.Helper()
	live := map[types.UID]bool{}
	hubs := &lynqv1.LynqHubList{}
	require.NoError(h.t, h.client.List(h.ctx, hubs))
	for _, hub := range hubs.Items {
		live[hub.UID] = true
	}
	for _, node := range h.nodes() {
		if owner := metav1.GetControllerOf(&node); owner != nil && !live[owner.UID] {
			require.NoError(h.t, client.IgnoreNotFound(h.client.Delete(h.ctx, &node)))
		}
	}
}

// configMapForm is the LynqForm the E2E suite used: one ConfigMap per node carrying a tier
// label of the form's name and the given data.
func configMapForm(name string, data map[string]string) *lynqv1.LynqForm {
	if data == nil {
		data = map[string]string{"tier": name}
	}
	dataField := map[string]any{}
	for k, v := range data {
		dataField[k] = v
	}
	return &lynqv1.LynqForm{
		ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: harnessNamespace},
		Spec: lynqv1.LynqFormSpec{
			HubID: harnessHub,
			ConfigMaps: []lynqv1.TResource{{
				ID:           "config",
				NameTemplate: "{{ .uid }}-" + name + "-config",
				Spec: unstructured.Unstructured{Object: map[string]any{
					"apiVersion": "v1", "kind": "ConfigMap", "data": dataField,
				}},
			}},
		},
	}
}

func (h *hubHarness) createForm(form *lynqv1.LynqForm) {
	h.t.Helper()
	require.NoError(h.t, h.client.Create(h.ctx, form))
}

func (h *hubHarness) getForm(name string) *lynqv1.LynqForm {
	h.t.Helper()
	form := &lynqv1.LynqForm{}
	require.NoError(h.t, h.client.Get(h.ctx, types.NamespacedName{Namespace: harnessNamespace, Name: name}, form))
	return form
}

func (h *hubHarness) deleteForm(name string) {
	h.t.Helper()
	require.NoError(h.t, h.client.Delete(h.ctx, h.getForm(name)))
}

// setForms makes exactly the named configMapForms reference the hub, creating and deleting forms.
func (h *hubHarness) setForms(names ...string) {
	h.t.Helper()
	want := map[string]bool{}
	for _, n := range names {
		want[n] = true
	}
	forms := &lynqv1.LynqFormList{}
	require.NoError(h.t, h.client.List(h.ctx, forms, client.InNamespace(harnessNamespace)))
	for i := range forms.Items {
		if f := &forms.Items[i]; !want[f.Name] {
			require.NoError(h.t, h.client.Delete(h.ctx, f))
		} else {
			delete(want, f.Name)
		}
	}
	for _, n := range names {
		if want[n] {
			h.createForm(configMapForm(n, nil))
		}
	}
}

// sync runs one hub sync as the controller would: Reconcile, repeated while it asks for an
// immediate requeue (the first reconcile only adds the finalizer). It returns the events
// recorded during the sync and Reconcile's result and error.
func (h *hubHarness) sync() ([]string, ctrl.Result, error) {
	h.t.Helper()
	req := ctrl.Request{NamespacedName: types.NamespacedName{Namespace: harnessNamespace, Name: harnessHub}}
	var err error
	var res ctrl.Result
	for i := 0; i < 3; i++ {
		res, err = h.hub.Reconcile(h.ctx, req)
		if err != nil || !res.Requeue { //nolint:staticcheck // Reconcile still returns Requeue
			break
		}
	}
	return h.events(), res, err
}

// mustSync is sync for a sync that must succeed.
func (h *hubHarness) mustSync() []string {
	h.t.Helper()
	events, _, err := h.sync()
	require.NoError(h.t, err)
	return events
}

func (h *hubHarness) events() []string {
	var out []string
	for {
		select {
		case e := <-h.recorder.Events:
			out = append(out, e)
		default:
			return out
		}
	}
}

func (h *hubHarness) nodes() []lynqv1.LynqNode {
	h.t.Helper()
	list := &lynqv1.LynqNodeList{}
	require.NoError(h.t, h.client.List(h.ctx, list, client.InNamespace(harnessNamespace)))
	return list.Items
}

// nodeNames are the LynqNodes' names, sorted.
func (h *hubHarness) nodeNames() []string {
	names := []string{}
	for _, n := range h.nodes() {
		names = append(names, n.Name)
	}
	sort.Strings(names)
	return names
}

func (h *hubHarness) getNode(name string) *lynqv1.LynqNode {
	h.t.Helper()
	node := &lynqv1.LynqNode{}
	require.NoError(h.t, h.client.Get(h.ctx, types.NamespacedName{Namespace: harnessNamespace, Name: name}, node))
	return node
}

// markNode plays the LynqNode controller: it reports the node's current spec as observed with
// the given status (markReady, markNotReady, markFailed). It also moves the node's update stamp a
// minute back, past the hub's few-second safety margin, as time passing would.
func (h *hubHarness) markNode(name string, mark func(*lynqv1.LynqNode)) {
	h.t.Helper()
	node := h.getNode(name)
	if node.Annotations[lynqv1.AnnotationRolloutUpdateStartTime] != "" {
		node.Annotations[lynqv1.AnnotationRolloutUpdateStartTime] = time.Now().Add(-time.Minute).Format(time.RFC3339Nano)
		require.NoError(h.t, h.client.Update(h.ctx, node))
		node = h.getNode(name)
	}
	mark(node)
	node.Status.ObservedGeneration = node.Generation
	require.NoError(h.t, h.client.Status().Update(h.ctx, node))
}

// renderConfigMap renders a node's ConfigMap as the LynqNode controller would apply it: the
// node's stored variables (nodeTemplateVariables) over its resolved resource (render.Object).
func (h *hubHarness) renderConfigMap(name string) *unstructured.Unstructured {
	h.t.Helper()
	node := h.getNode(name)
	require.Len(h.t, node.Spec.ConfigMaps, 1)
	vars, err := nodeTemplateVariables(node)
	require.NoError(h.t, err)
	obj, err := render.Object(template.SharedEngine(), node.Spec.ConfigMaps[0], vars, node.Name, node.Namespace)
	require.NoError(h.t, err)
	return obj
}

// formRollout runs the LynqForm controller's status pass and returns the rollout status.
func (h *hubHarness) formRollout(name string) *lynqv1.RolloutStatus {
	h.t.Helper()
	h.t.Cleanup(func() { deleteRolloutMetrics(name, harnessNamespace) })
	require.NoError(h.t, h.formR.updateStatus(h.ctx, h.getForm(name), nil))
	return h.getForm(name).Status.Rollout
}
