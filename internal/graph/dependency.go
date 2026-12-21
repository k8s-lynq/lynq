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
	"fmt"
	"maps"
	"slices"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
)

// Node represents a resource in the dependency graph
type Node struct {
	Resource   lynqv1.TResource
	ID         string
	DependsOn  []string
	Level      int // Depth in the graph (0 = no dependencies)
	IsResolved bool
}

// DependencyGraph represents a directed acyclic graph of resource dependencies
type DependencyGraph struct {
	Nodes map[string]*Node
}

// NewDependencyGraph creates a new dependency graph
func NewDependencyGraph() *DependencyGraph {
	return &DependencyGraph{
		Nodes: make(map[string]*Node),
	}
}

// DuplicateResourceIDError identifies an ID used by more than one resource.
type DuplicateResourceIDError string

func (id DuplicateResourceIDError) Error() string {
	return "duplicate resource ID: " + string(id)
}

// AddResource adds a resource to the graph
func (g *DependencyGraph) AddResource(resource lynqv1.TResource) error {
	if resource.ID == "" {
		return fmt.Errorf("resource ID cannot be empty")
	}

	if _, exists := g.Nodes[resource.ID]; exists {
		return DuplicateResourceIDError(resource.ID)
	}

	node := &Node{
		Resource:  resource,
		ID:        resource.ID,
		DependsOn: resource.DependIds,
		Level:     0,
	}

	g.Nodes[resource.ID] = node
	return nil
}

// Validate validates the dependency graph
func (g *DependencyGraph) Validate() error {
	return g.validate(slices.Sorted(maps.Keys(g.Nodes)))
}

func (g *DependencyGraph) validate(ids []string) error {
	// Check that all dependencies exist
	for _, id := range ids {
		for _, depID := range g.Nodes[id].DependsOn {
			if _, exists := g.Nodes[depID]; !exists {
				return fmt.Errorf("resource %s depends on non-existent resource: %s", id, depID)
			}
		}
	}

	return g.detectCycles(ids)
}

// CycleError identifies an edge that closes a dependency cycle.
type CycleError struct {
	From, To string
}

func (err CycleError) Error() string {
	return fmt.Sprintf("circular dependency detected: %s -> %s", err.From, err.To)
}

// detectCycles detects circular dependencies using DFS
func (g *DependencyGraph) detectCycles(ids []string) error {
	visited := make(map[string]bool)
	recStack := make(map[string]bool)

	for _, id := range ids {
		if err := g.dfsCheckCycle(id, visited, recStack); err != nil {
			return err
		}
	}

	return nil
}

// dfsCheckCycle performs depth-first search to detect cycles
func (g *DependencyGraph) dfsCheckCycle(id string, visited, recStack map[string]bool) error {
	visited[id] = true
	recStack[id] = true

	node := g.Nodes[id]
	for _, depID := range node.DependsOn {
		if !visited[depID] {
			if err := g.dfsCheckCycle(depID, visited, recStack); err != nil {
				return err
			}
		} else if recStack[depID] {
			return CycleError{From: id, To: depID}
		}
	}

	recStack[id] = false
	return nil
}

// TopologicalSort returns resources in dependency order
func (g *DependencyGraph) TopologicalSort() ([]*Node, error) {
	// Stable order keeps dependency errors and skipped resource IDs from rewriting status.
	ids := slices.Sorted(maps.Keys(g.Nodes))
	if err := g.validate(ids); err != nil {
		return nil, err
	}

	// Calculate levels (depth in the graph)
	g.calculateLevels()

	// Collect and sort nodes
	var result []*Node
	processed := make(map[string]bool)

	// Process nodes level by level
	maxLevel := g.getMaxLevel()
	for level := 0; level <= maxLevel; level++ {
		for _, id := range ids {
			node := g.Nodes[id]
			if node.Level == level && !processed[node.ID] {
				result = append(result, node)
				processed[node.ID] = true
			}
		}
	}

	return result, nil
}

// calculateLevels assigns levels to nodes based on their dependencies
func (g *DependencyGraph) calculateLevels() {
	// Initialize all levels to 0
	for _, node := range g.Nodes {
		node.Level = 0
		node.IsResolved = false
	}

	// Keep iterating until all nodes are resolved
	maxIterations := len(g.Nodes) + 1
	for iteration := 0; iteration < maxIterations; iteration++ {
		allResolved := true

		for _, node := range g.Nodes {
			if node.IsResolved {
				continue
			}

			// Check if all dependencies are resolved
			maxDepLevel := 0
			allDepsResolved := true

			for _, depID := range node.DependsOn {
				depNode := g.Nodes[depID]
				if !depNode.IsResolved {
					allDepsResolved = false
					break
				}
				if depNode.Level >= maxDepLevel {
					maxDepLevel = depNode.Level + 1
				}
			}

			if allDepsResolved {
				node.Level = maxDepLevel
				node.IsResolved = true
			} else {
				allResolved = false
			}
		}

		if allResolved {
			break
		}
	}
}

// getMaxLevel returns the maximum level in the graph
func (g *DependencyGraph) getMaxLevel() int {
	maxLevel := 0
	for _, node := range g.Nodes {
		if node.Level > maxLevel {
			maxLevel = node.Level
		}
	}
	return maxLevel
}

// BuildGraph builds a dependency graph from a list of resources
func BuildGraph(resources []lynqv1.TResource) (*DependencyGraph, error) {
	graph := NewDependencyGraph()

	for _, resource := range resources {
		if err := graph.AddResource(resource); err != nil {
			return nil, err
		}
	}

	if err := graph.Validate(); err != nil {
		return nil, err
	}

	return graph, nil
}
