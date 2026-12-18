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
	const hub = "hub-apps-customers"
	const form = "form-apps-web"
	const node = "node-apps-acme-web"
	const resource = "resource-apps-acme-web-frontend"
	const orphan = "orphan-apps-Service-old-web"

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

func topologyList(t *testing.T, object string) *unstructured.UnstructuredList {
	t.Helper()
	var item unstructured.Unstructured
	if err := item.UnmarshalJSON([]byte(object)); err != nil {
		t.Fatal(err)
	}
	return &unstructured.UnstructuredList{Items: []unstructured.Unstructured{item}}
}
