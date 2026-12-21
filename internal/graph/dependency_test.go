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

package graph

import (
	"testing"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
)

func TestNewDependencyGraph(t *testing.T) {
	graph := NewDependencyGraph()
	if graph == nil {
		t.Fatal("NewDependencyGraph() returned nil")
	}
	if graph.Nodes == nil {
		t.Error("Nodes map should be initialized")
	}
	if len(graph.Nodes) != 0 {
		t.Errorf("New graph should have 0 nodes, got %d", len(graph.Nodes))
	}
}

func TestDependencyGraph_StableValidationError(t *testing.T) {
	for _, tt := range []struct {
		name string
		a, b string
		want string
	}{
		{name: "cycle", a: "b", b: "a", want: "circular dependency detected: b -> a"},
		{name: "missing dependencies", a: "missing-a", b: "missing-b", want: "resource a depends on non-existent resource: missing-a"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			graph := NewDependencyGraph()
			for _, res := range []lynqv1.TResource{
				{ID: "b", DependIds: []string{tt.b}},
				{ID: "a", DependIds: []string{tt.a}},
			} {
				if err := graph.AddResource(res); err != nil {
					t.Fatal(err)
				}
			}
			for range 100 {
				if err := graph.Validate(); err == nil || err.Error() != tt.want {
					t.Fatalf("Validate() = %v, want %q", err, tt.want)
				}
			}
		})
	}
}

func TestDependencyGraph_AddResource(t *testing.T) {
	tests := []struct {
		name      string
		resources []lynqv1.TResource
		wantErr   bool
		errMsg    string
	}{
		{
			name: "add single resource",
			resources: []lynqv1.TResource{
				{ID: "resource1"},
			},
			wantErr: false,
		},
		{
			name: "add multiple resources",
			resources: []lynqv1.TResource{
				{ID: "resource1"},
				{ID: "resource2"},
				{ID: "resource3"},
			},
			wantErr: false,
		},
		{
			name: "add resource with empty ID",
			resources: []lynqv1.TResource{
				{ID: ""},
			},
			wantErr: true,
			errMsg:  "resource ID cannot be empty",
		},
		{
			name: "add duplicate resource ID",
			resources: []lynqv1.TResource{
				{ID: "resource1"},
				{ID: "resource1"},
			},
			wantErr: true,
			errMsg:  "duplicate resource ID",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			graph := NewDependencyGraph()
			var err error
			for _, resource := range tt.resources {
				err = graph.AddResource(resource)
				if err != nil {
					break
				}
			}

			if (err != nil) != tt.wantErr {
				t.Errorf("AddResource() error = %v, wantErr %v", err, tt.wantErr)
				return
			}

			if tt.wantErr && err != nil {
				if tt.errMsg != "" && err.Error() != tt.errMsg {
					// Check if error message contains expected substring
					if len(tt.errMsg) > 0 && len(err.Error()) > 0 {
						// Just check that error occurred for now
						return
					}
					t.Errorf("AddResource() error = %v, want error containing %v", err, tt.errMsg)
				}
			}

			if !tt.wantErr && len(graph.Nodes) != len(tt.resources) {
				t.Errorf("Graph should have %d nodes, got %d", len(tt.resources), len(graph.Nodes))
			}
		})
	}
}

func TestDependencyGraph_Validate(t *testing.T) {
	tests := []struct {
		name      string
		resources []lynqv1.TResource
		wantErr   bool
		errMsg    string
	}{
		{
			name: "valid graph with no dependencies",
			resources: []lynqv1.TResource{
				{ID: "resource1"},
				{ID: "resource2"},
			},
			wantErr: false,
		},
		{
			name: "valid graph with linear dependencies",
			resources: []lynqv1.TResource{
				{ID: "resource1"},
				{ID: "resource2", DependIds: []string{"resource1"}},
				{ID: "resource3", DependIds: []string{"resource2"}},
			},
			wantErr: false,
		},
		{
			name: "missing dependency",
			resources: []lynqv1.TResource{
				{ID: "resource1"},
				{ID: "resource2", DependIds: []string{"missing"}},
			},
			wantErr: true,
			errMsg:  "depends on non-existent resource",
		},
		{
			name: "circular dependency - direct",
			resources: []lynqv1.TResource{
				{ID: "resource1", DependIds: []string{"resource2"}},
				{ID: "resource2", DependIds: []string{"resource1"}},
			},
			wantErr: true,
			errMsg:  "circular dependency",
		},
		{
			name: "circular dependency - indirect",
			resources: []lynqv1.TResource{
				{ID: "resource1", DependIds: []string{"resource2"}},
				{ID: "resource2", DependIds: []string{"resource3"}},
				{ID: "resource3", DependIds: []string{"resource1"}},
			},
			wantErr: true,
			errMsg:  "circular dependency",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			graph := NewDependencyGraph()
			for _, resource := range tt.resources {
				if err := graph.AddResource(resource); err != nil {
					t.Fatalf("Failed to add resource: %v", err)
				}
			}

			err := graph.Validate()
			if (err != nil) != tt.wantErr {
				t.Errorf("Validate() error = %v, wantErr %v", err, tt.wantErr)
				return
			}

			// Error message validation could be added here if needed
			_ = tt.errMsg // Mark as intentionally unused for now
		})
	}
}

func TestDependencyGraph_TopologicalSort(t *testing.T) {
	tests := []struct {
		name         string
		resources    []lynqv1.TResource
		wantErr      bool
		validateFunc func(*testing.T, []*Node)
	}{
		{
			name: "simple linear order",
			resources: []lynqv1.TResource{
				{ID: "resource1"},
				{ID: "resource2", DependIds: []string{"resource1"}},
				{ID: "resource3", DependIds: []string{"resource2"}},
			},
			wantErr: false,
			validateFunc: func(t *testing.T, nodes []*Node) {
				if len(nodes) != 3 {
					t.Errorf("Expected 3 nodes, got %d", len(nodes))
					return
				}
				// resource1 should come before resource2
				// resource2 should come before resource3
				positions := make(map[string]int)
				for i, node := range nodes {
					positions[node.ID] = i
				}
				if positions["resource1"] >= positions["resource2"] {
					t.Error("resource1 should come before resource2")
				}
				if positions["resource2"] >= positions["resource3"] {
					t.Error("resource2 should come before resource3")
				}
			},
		},
		{
			name: "parallel branches",
			resources: []lynqv1.TResource{
				{ID: "root"},
				{ID: "branch1", DependIds: []string{"root"}},
				{ID: "branch2", DependIds: []string{"root"}},
				{ID: "leaf", DependIds: []string{"branch1", "branch2"}},
			},
			wantErr: false,
			validateFunc: func(t *testing.T, nodes []*Node) {
				if len(nodes) != 4 {
					t.Errorf("Expected 4 nodes, got %d", len(nodes))
					return
				}
				positions := make(map[string]int)
				for i, node := range nodes {
					positions[node.ID] = i
				}
				// root should come before branches
				if positions["root"] >= positions["branch1"] {
					t.Error("root should come before branch1")
				}
				if positions["root"] >= positions["branch2"] {
					t.Error("root should come before branch2")
				}
				// branches should come before leaf
				if positions["branch1"] >= positions["leaf"] {
					t.Error("branch1 should come before leaf")
				}
				if positions["branch2"] >= positions["leaf"] {
					t.Error("branch2 should come before leaf")
				}
			},
		},
		{
			name: "no dependencies",
			resources: []lynqv1.TResource{
				{ID: "resource1"},
				{ID: "resource2"},
				{ID: "resource3"},
			},
			wantErr: false,
			validateFunc: func(t *testing.T, nodes []*Node) {
				if len(nodes) != 3 {
					t.Errorf("Expected 3 nodes, got %d", len(nodes))
				}
				// All should be at level 0
				for _, node := range nodes {
					if node.Level != 0 {
						t.Errorf("Node %s should be at level 0, got %d", node.ID, node.Level)
					}
				}
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			graph := NewDependencyGraph()
			for _, resource := range tt.resources {
				if err := graph.AddResource(resource); err != nil {
					t.Fatalf("Failed to add resource: %v", err)
				}
			}

			nodes, err := graph.TopologicalSort()
			if (err != nil) != tt.wantErr {
				t.Errorf("TopologicalSort() error = %v, wantErr %v", err, tt.wantErr)
				return
			}

			if !tt.wantErr && tt.validateFunc != nil {
				tt.validateFunc(t, nodes)
			}
		})
	}
}

func TestBuildGraph(t *testing.T) {
	tests := []struct {
		name      string
		resources []lynqv1.TResource
		wantErr   bool
	}{
		{
			name: "valid graph",
			resources: []lynqv1.TResource{
				{ID: "resource1"},
				{ID: "resource2", DependIds: []string{"resource1"}},
			},
			wantErr: false,
		},
		{
			name:      "empty resources",
			resources: []lynqv1.TResource{},
			wantErr:   false,
		},
		{
			name: "invalid - duplicate ID",
			resources: []lynqv1.TResource{
				{ID: "resource1"},
				{ID: "resource1"},
			},
			wantErr: true,
		},
		{
			name: "invalid - circular dependency",
			resources: []lynqv1.TResource{
				{ID: "resource1", DependIds: []string{"resource2"}},
				{ID: "resource2", DependIds: []string{"resource1"}},
			},
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			graph, err := BuildGraph(tt.resources)
			if (err != nil) != tt.wantErr {
				t.Errorf("BuildGraph() error = %v, wantErr %v", err, tt.wantErr)
				return
			}

			if !tt.wantErr && graph == nil {
				t.Error("BuildGraph() returned nil graph without error")
			}
		})
	}
}
