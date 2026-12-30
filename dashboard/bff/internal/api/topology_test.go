package api

import (
	"reflect"
	"slices"
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

func TestParseAppliedResource(t *testing.T) {
	tests := []struct {
		name  string
		input string
		want  *AppliedResource
	}{
		{"namespaced resource", "Deployment/apps/web@frontend", &AppliedResource{Kind: "Deployment", Namespace: "apps", Name: "web", ID: "frontend"}},
		{"versioned manifest", "cert-manager.io/v1|Certificate/apps/tls@cert", &AppliedResource{Kind: "Certificate", Namespace: "apps", Name: "tls", ID: "cert", APIVersion: "cert-manager.io/v1"}},
		{"cluster-scoped resource", "Namespace//apps@tenant-ns", &AppliedResource{Kind: "Namespace", Name: "apps", ID: "tenant-ns"}},
		{"resource without ID", "Service/apps/web", &AppliedResource{Kind: "Service", Namespace: "apps", Name: "web"}},
		{"missing name segment", "Deployment/apps@frontend", nil},
		{"empty entry", "", nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := parseAppliedResource(tt.input); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("parseAppliedResource(%q) = %+v, want %+v", tt.input, got, tt.want)
			}
		})
	}
}

func TestBuildTopology(t *testing.T) {
	const hub = "hub-apps/customers"
	const form = "form-apps/web"
	const node = "node-apps/acme-web"
	const resource = "resource-apps/acme-web/frontend"
	const orphan = "orphan-apps/Service/old-web"

	hubs := topologyList(t, `{"kind":"LynqHub","metadata":{"name":"customers","namespace":"apps"},"status":{"conditions":[{"type":"Ready","status":"True"}],"desired":1,"ready":1}}`)
	forms := topologyList(t, `{"kind":"LynqForm","metadata":{"name":"web","namespace":"apps"},"spec":{"hubId":"customers","deployments":[{"id":"frontend","deletionPolicy":"Retain"}]}}`)
	nodes := topologyList(t, `{"kind":"LynqNode","metadata":{"name":"acme-web","namespace":"apps"},"spec":{"templateRef":"web"},"status":{"appliedResources":["Deployment/workloads/acme@frontend","invalid"],"skippedResources":1,"skippedResourceIds":["frontend"]}}`)
	orphans := topologyList(t, `{"kind":"Service","metadata":{"name":"old-web","namespace":"apps","labels":{"lynq.sh/node":"former-node"}}}`)
	empty := &unstructured.UnstructuredList{}

	tests := []struct {
		name                        string
		hubs, forms, nodes, orphans *unstructured.UnstructuredList
		wantIDs                     []string
		wantEdges                   []TopologyEdge
		check                       func(*testing.T, *TopologyData)
	}{
		{name: "no resources", hubs: empty, forms: empty, nodes: empty},
		{
			name: "linked resources and a disconnected orphan", hubs: hubs, forms: forms, nodes: nodes, orphans: orphans,
			wantIDs:   []string{hub, form, node, resource, orphan},
			wantEdges: []TopologyEdge{{Source: hub, Target: form}, {Source: form, Target: node}, {Source: node, Target: resource}},
			check: func(t *testing.T, graph *TopologyData) {
				gotHub, gotNode, gotResource, gotOrphan := graph.Nodes[0], graph.Nodes[2], graph.Nodes[3], graph.Nodes[4]
				if gotHub.Status != "ready" || gotHub.Metrics != (TopologyMetrics{Desired: 1, Ready: 1}) {
					t.Errorf("unexpected hub status or metrics: %+v", gotHub)
				}
				if !slices.Equal(gotNode.Children, []string{resource}) {
					t.Errorf("LynqNode children = %v, want %s", gotNode.Children, resource)
				}
				if gotResource.Namespace != "workloads" || gotResource.Status != "skipped" || gotResource.Metadata["deletionPolicy"] != "Retain" {
					t.Errorf("unexpected managed resource: %+v", gotResource)
				}
				if gotOrphan.Type != "orphan" || gotOrphan.Metadata["originalNode"] != "former-node" || len(gotOrphan.Children) != 0 {
					t.Errorf("unexpected orphan: %+v", gotOrphan)
				}
			},
		},
		{
			name: "a LynqNode whose LynqForm is gone, held by a delete hook, stays under its hub", hubs: hubs, forms: empty,
			nodes:     topologyList(t, `{"kind":"LynqNode","metadata":{"name":"acme-web","namespace":"apps","labels":{"lynq.sh/hub":"customers"}},"spec":{"templateRef":"web"}}`),
			wantIDs:   []string{hub, node},
			wantEdges: []TopologyEdge{{Source: hub, Target: node}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			graph := buildTopology(tt.hubs, tt.forms, tt.nodes, tt.orphans)
			var ids []string
			for _, n := range graph.Nodes {
				ids = append(ids, n.ID)
			}
			if !slices.Equal(ids, tt.wantIDs) || !slices.Equal(graph.Edges, tt.wantEdges) {
				t.Fatalf("got IDs %v and edges %v, want %v and %v", ids, graph.Edges, tt.wantIDs, tt.wantEdges)
			}
			if tt.check != nil {
				tt.check(t, graph)
			}
		})
	}
}

func TestTopologyUsesNamespacedFormPoliciesAndCounts(t *testing.T) {
	empty := &unstructured.UnstructuredList{}
	forms := topologyList(t,
		`{"kind":"LynqForm","metadata":{"name":"app","namespace":"prod"},"spec":{"deployments":[{"id":"web","deletionPolicy":"Retain"},{"id":"worker"}]},"status":{"totalNodes":2,"conditions":[{"type":"Applied","status":"False"}],"rollout":{"phase":"Failed"}}}`,
		`{"kind":"LynqForm","metadata":{"name":"app","namespace":"dev"},"spec":{"deployments":[{"id":"web","deletionPolicy":"Delete"}],"namespaces":[{"id":"ns","deletionPolicy":"Retain"}]},"status":{"totalNodes":1,"readyNodes":1,"conditions":[{"type":"Applied","status":"True"}]}}`,
	)
	nodes := topologyList(t,
		`{"kind":"LynqNode","metadata":{"name":"tenant","namespace":"prod"},"spec":{"templateRef":"app"},"status":{"conditions":[{"type":"Ready","status":"True"},{"type":"Degraded","status":"True"}],"appliedResources":["Deployment/workloads/web@web","Deployment/workloads/worker@worker"]}}`,
		`{"kind":"LynqNode","metadata":{"name":"new-tenant","namespace":"prod"},"spec":{"templateRef":"app"},"status":{"conditions":[{"type":"Ready","status":"False"}]}}`,
		`{"kind":"LynqNode","metadata":{"name":"tenant","namespace":"dev"},"spec":{"templateRef":"app"},"status":{"conditions":[{"type":"Ready","status":"True"}],"appliedResources":["Deployment/workloads/dev-web@web","Namespace//workloads@ns"]}}`,
	)
	graph := buildTopology(empty, forms, nodes, nil)
	byID := make(map[string]TopologyNode)
	for _, node := range graph.Nodes {
		byID[node.ID] = node
	}
	for _, want := range []TopologyNode{
		{ID: "form-prod/app", Status: "failed", Children: []string{"node-prod/tenant", "node-prod/new-tenant"}, Metrics: TopologyMetrics{Desired: 2, Failed: 1}},
		{ID: "form-dev/app", Status: "ready", Children: []string{"node-dev/tenant"}, Metrics: TopologyMetrics{Desired: 1, Ready: 1}},
		{ID: "node-prod/tenant", Status: "failed", Children: []string{"resource-prod/tenant/web", "resource-prod/tenant/worker"}},
		{ID: "node-prod/new-tenant", Status: "pending"},
	} {
		got := byID[want.ID]
		if got.Status != want.Status || got.Metrics != want.Metrics || !slices.Equal(got.Children, want.Children) {
			t.Errorf("%s: got %+v, want status %s, metrics %+v and children %v", want.ID, got, want.Status, want.Metrics, want.Children)
		}
	}
	for id, want := range map[string]string{"resource-prod/tenant/web": "Retain", "resource-dev/tenant/web": "Delete", "resource-dev/tenant/ns": "Retain"} {
		if got := byID[id].Metadata["deletionPolicy"]; got != want {
			t.Errorf("%s deletionPolicy = %v, want %s", id, got, want)
		}
	}
}

func TestTopologyIDsAreUnique(t *testing.T) {
	hubs := topologyList(t, `{"kind":"Test","metadata":{"namespace":"team","name":"a-prod"}}`, `{"kind":"Test","metadata":{"namespace":"team-a","name":"prod"}}`)
	nodes := topologyList(t,
		`{"kind":"LynqNode","metadata":{"namespace":"apps","name":"acme-web"},"status":{"appliedResources":["Deployment/apps/one@api-deploy"]}}`,
		`{"kind":"LynqNode","metadata":{"namespace":"apps","name":"acme-web-api"},"status":{"appliedResources":["Deployment/apps/two@deploy"]}}`)
	seen := make(map[string]string)
	for _, node := range buildTopology(hubs, hubs, nodes, nil).Nodes {
		name := node.Namespace + "/" + node.Name
		if other, ok := seen[node.ID]; ok {
			t.Errorf("%s and %s share the ID %s", other, name, node.ID)
		}
		seen[node.ID] = name
	}
}

func TestTopologyHealthClassification(t *testing.T) {
	for _, tt := range []struct {
		name, status, want string
		isForm             bool
	}{
		{name: "unreconciled node", status: `{}`, want: "pending"},
		{name: "rolling out node", status: `{"conditions":[{"type":"Ready","status":"False"},{"type":"Degraded","status":"False"}]}`, want: "pending"},
		{name: "ready node", status: `{"conditions":[{"type":"Ready","status":"True"}]}`, want: "ready"},
		{name: "conflicted node with stale Ready", status: `{"conditions":[{"type":"Ready","status":"True"},{"type":"Conflicted","status":"True"}]}`, want: "failed"},
		{name: "node with failed resources and stale Ready", status: `{"conditions":[{"type":"Ready","status":"True"}],"failedResources":1}`, want: "failed"},
		{name: "form with nodes still rolling out", status: `{"conditions":[{"type":"Applied","status":"False"}],"rollout":{"phase":"InProgress"}}`, want: "pending", isForm: true},
		{name: "form with no nodes", status: `{"conditions":[{"type":"Applied","status":"False"}]}`, want: "pending", isForm: true},
		{name: "form with a failed rollout and stale Applied", status: `{"conditions":[{"type":"Applied","status":"True"}],"rollout":{"phase":"Failed"}}`, want: "failed", isForm: true},
		{name: "invalid form with no rollout", status: `{"conditions":[{"type":"Valid","status":"False"}]}`, want: "failed", isForm: true},
		{name: "invalid form with stale Applied", status: `{"conditions":[{"type":"Applied","status":"True"},{"type":"Valid","status":"False"}]}`, want: "failed", isForm: true},
		{name: "valid applied form", status: `{"conditions":[{"type":"Valid","status":"True"},{"type":"Applied","status":"True"}]}`, want: "ready", isForm: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			kind := "LynqNode"
			if tt.isForm {
				kind = "LynqForm"
			}
			resources := topologyList(t, `{"kind":"`+kind+`","metadata":{"name":"app","namespace":"prod"},"status":`+tt.status+`}`)
			empty := &unstructured.UnstructuredList{}
			forms, nodes := empty, resources
			if tt.isForm {
				forms, nodes = resources, empty
			}
			graph := buildTopology(empty, forms, nodes, nil)
			if got := graph.Nodes[0].Status; got != tt.want {
				t.Errorf("status = %s, want %s", got, tt.want)
			}
		})
	}
}

func TestTopologyHubUsesReadyCondition(t *testing.T) {
	for _, tt := range []struct {
		conditions, want string
	}{
		{`[{"type":"Applied","status":"True"}]`, "pending"},
		{`[{"type":"Applied","status":"True"},{"type":"Ready","status":"False"}]`, "failed"},
	} {
		hubs := topologyList(t, `{"kind":"LynqHub","status":{"conditions":`+tt.conditions+`}}`)
		empty := &unstructured.UnstructuredList{}
		graph := buildTopology(hubs, empty, empty, nil)
		if got := graph.Nodes[0].Status; got != tt.want {
			t.Errorf("hub with %s: status = %s, want %s", tt.conditions, got, tt.want)
		}
	}
}

func topologyList(t *testing.T, objects ...string) *unstructured.UnstructuredList {
	t.Helper()
	list := &unstructured.UnstructuredList{}
	for _, object := range objects {
		var item unstructured.Unstructured
		if err := item.UnmarshalJSON([]byte(object)); err != nil {
			t.Fatal(err)
		}
		list.Items = append(list.Items, item)
	}
	return list
}
