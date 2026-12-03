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
	"encoding/json"
	"fmt"
	"sort"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/graph"
	"github.com/k8s-lynq/lynq/internal/template"
)

// Row is one datasource row after the LynqHub's value mappings are applied.
type Row struct {
	UID       string            `json:"uid"`
	HostOrURL string            `json:"hostOrUrl,omitempty"`
	Activate  string            `json:"activate"`
	Extra     map[string]string `json:"extra,omitempty"`
}

// RowFromRecord maps a record (column → value) through a LynqHub's valueMappings and
// extraValueMappings, as the datasource adapters do. A missing column reads as "".
func RowFromRecord(hub *lynqv1.LynqHub, record map[string]string) Row {
	m := hub.Spec.ValueMappings
	row := Row{UID: record[m.UID], Activate: record[m.Activate], Extra: map[string]string{}}
	if m.HostOrURL != "" {
		row.HostOrURL = record[m.HostOrURL]
	}
	for variable, column := range hub.Spec.ExtraValueMappings {
		row.Extra[variable] = record[column]
	}
	return row
}

// FailedDependency returns the first of a resource's dependencies (dependsOn, in graph order) that
// failed, and whether the resource is skipped because of it: skipOnDependencyFailure, default
// true. A skipped resource counts as failed for its own dependents. Shared by the LynqNode
// controller (on apply failures and timeouts) and Node (on render failures).
func FailedDependency(resource lynqv1.TResource, dependsOn []string, failed map[string]bool) (dependency string, skip bool) {
	for _, id := range dependsOn {
		if failed[id] {
			return id, resource.SkipOnDependencyFailure == nil || *resource.SkipOnDependencyFailure
		}
	}
	return "", false
}

// Rendered is one rendered resource of a LynqNode.
type Rendered struct {
	ID        string         `json:"id"`
	Kind      string         `json:"kind"`
	Name      string         `json:"name"`
	Namespace string         `json:"namespace"`
	DependIDs []string       `json:"dependIds,omitempty"`
	Manifest  map[string]any `json:"manifest,omitempty"`
	Error     string         `json:"error,omitempty"`
	// SkippedFor names the dependency whose failure makes the LynqNode controller skip this
	// resource (skipOnDependencyFailure, default true). The manifest is still shown.
	SkippedFor string `json:"skippedFor,omitempty"`
	// ProceedsDespite names a failed dependency this resource is created anyway despite
	// (skipOnDependencyFailure: false).
	ProceedsDespite string `json:"proceedsDespite,omitempty"`
}

// NodeResult is what Lynq would create for one active row and one LynqForm.
type NodeResult struct {
	Name      string `json:"name"`
	Namespace string `json:"namespace"`
	UID       string `json:"uid"`
	Form      string `json:"form"`
	// Objects in the order the LynqNode controller applies them (dependency order).
	Objects []Rendered `json:"objects"`
	// Levels groups resource IDs by dependency depth: level 0 has no dependencies.
	Levels [][]string `json:"levels,omitempty"`
	// Error is set when the node cannot be rendered at all (metadata template error, invalid or
	// cyclic dependencies). A single resource's spec error is on that Object instead.
	Error string `json:"error,omitempty"`
}

// Result is the outcome of rendering a hub's rows through its LynqForms.
type Result struct {
	// Inactive lists the uids of rows that get no LynqNode.
	Inactive []string     `json:"inactive"`
	Nodes    []NodeResult `json:"nodes"`
}

// Hub renders every active row through every LynqForm that references the hub, as the LynqHub
// and LynqNode controllers would. Nodes are ordered by row, then by form.
func Hub(hub *lynqv1.LynqHub, forms []*lynqv1.LynqForm, records []map[string]string) Result {
	rows := make([]Row, len(records))
	for i, record := range records {
		rows[i] = RowFromRecord(hub, record)
	}
	return HubRows(hub, forms, rows)
}

// HubRows is Hub for rows already read through the hub's mappings (internal/datasource/query).
func HubRows(hub *lynqv1.LynqHub, forms []*lynqv1.LynqForm, rows []Row) Result {
	engine := template.NewEngine()
	res := Result{Inactive: []string{}, Nodes: []NodeResult{}}
	for _, row := range rows {
		if !IsActive(row.Activate) {
			res.Inactive = append(res.Inactive, row.UID)
			continue
		}
		for _, form := range forms {
			if form.Spec.HubID != hub.Name {
				continue
			}
			res.Nodes = append(res.Nodes, Node(engine, hub, form, row))
		}
	}
	return res
}

// Node renders one row through one LynqForm.
func Node(engine *template.Engine, hub *lynqv1.LynqHub, form *lynqv1.LynqForm, row Row) NodeResult {
	out := NodeResult{
		Name:      NodeName(row.UID, form.Name),
		Namespace: hub.Namespace,
		UID:       row.UID,
		Form:      form.Name,
		Objects:   []Rendered{},
	}

	spec, err := ResolveForm(engine, form, HubVariables(row.UID, row.HostOrURL, row.Activate, row.Extra, hub.Name, form.Name))
	if err != nil {
		out.Error = err.Error()
		return out
	}

	// The LynqNode controller rebuilds its variables from what the hub stored: the extra values
	// round-trip through JSON in the lynq.sh/extra annotation.
	extra := map[string]string{}
	if b, err := json.Marshal(row.Extra); err == nil {
		_ = json.Unmarshal(b, &extra)
	}
	vars := NodeVariables(row.UID, row.HostOrURL, row.Activate, extra, hub.Name, form.Name)

	resources := Resources(spec)
	g, err := graph.BuildGraph(resources)
	if err != nil {
		out.Error = fmt.Sprintf("dependency graph: %v", err)
		return out
	}
	ordered, err := g.TopologicalSort()
	if err != nil {
		out.Error = fmt.Sprintf("dependency graph: %v", err)
		return out
	}

	byLevel := map[int][]string{}
	maxLevel := 0
	failed := map[string]bool{}
	for _, n := range ordered {
		byLevel[n.Level] = append(byLevel[n.Level], n.ID)
		if n.Level > maxLevel {
			maxLevel = n.Level
		}

		o := Rendered{ID: n.ID, DependIDs: n.Resource.DependIds}
		if dep, skip := FailedDependency(n.Resource, n.DependsOn, failed); dep != "" {
			if skip {
				o.SkippedFor = dep
				failed[n.ID] = true
			} else {
				o.ProceedsDespite = dep
			}
		}
		obj, err := Object(engine, n.Resource, vars, out.Name, out.Namespace)
		if err != nil {
			o.Kind = n.Resource.Spec.GetKind()
			o.Name = n.Resource.NameTemplate
			o.Error = err.Error()
			failed[n.ID] = true
		} else {
			o.Kind, o.Name, o.Namespace, o.Manifest = obj.GetKind(), obj.GetName(), obj.GetNamespace(), obj.Object
		}
		out.Objects = append(out.Objects, o)
	}
	for l := 0; l <= maxLevel && len(ordered) > 0; l++ {
		ids := byLevel[l]
		sort.Strings(ids)
		out.Levels = append(out.Levels, ids)
	}
	return out
}
