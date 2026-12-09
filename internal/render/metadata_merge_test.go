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
	"maps"
	"testing"

	"sigs.k8s.io/yaml"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/template"
)

// TestNodeMergesSpecMetadataWithMetadataTemplates checks the exact labels and annotations of
// the rendered object: the ones written in spec.metadata, then labelsTemplate /
// annotationsTemplate, then Lynq's own keys (tracking labels, deletion policy), each winning
// over the one before.
func TestNodeMergesSpecMetadataWithMetadataTemplates(t *testing.T) {
	const (
		hubName  = "mysql-prod"
		hubNS    = "tenants"
		formName = "web-app"
		nodeName = "acme-web-app"
	)
	deleteAnn := map[string]string{AnnotationDeletionPolicy: string(lynqv1.DeletionPolicyDelete)}
	tracking := map[string]string{"lynq.sh/node": nodeName, "lynq.sh/node-namespace": hubNS}
	with := func(a, b map[string]string) map[string]string {
		out := maps.Clone(a)
		maps.Copy(out, b)
		return out
	}

	tests := []struct {
		name            string
		namespaceKind   bool // the resource goes in spec.namespaces, otherwise spec.configMaps
		resource        string
		wantLabels      map[string]string
		wantAnnotations map[string]string
	}{
		{
			name:          "Namespace keeps its spec labels next to the tracking labels",
			namespaceKind: true,
			resource: `
id: ns
nameTemplate: "{{ .uid }}-ns"
spec:
  apiVersion: v1
  kind: Namespace
  metadata:
    labels:
      node-id: "{{ .uid }}"
      team: platform`,
			wantLabels:      with(map[string]string{"node-id": "acme", "team": "platform"}, tracking),
			wantAnnotations: deleteAnn,
		},
		{
			name: "cross-namespace ConfigMap keeps its spec labels next to the tracking labels",
			resource: `
id: cross
nameTemplate: "{{ .uid }}-cross"
targetNamespace: "{{ .uid }}-ns"
spec:
  apiVersion: v1
  kind: ConfigMap
  metadata:
    labels: { node-id: "{{ .uid }}" }`,
			wantLabels:      with(map[string]string{"node-id": "acme"}, tracking),
			wantAnnotations: deleteAnn,
		},
		{
			name: "same-namespace ConfigMap merges spec labels with labelsTemplate",
			resource: `
id: same
nameTemplate: "{{ .uid }}-same"
labelsTemplate: { tier: "{{ .uid }}-web" }
spec:
  apiVersion: v1
  kind: ConfigMap
  metadata:
    labels: { node-id: "{{ .uid }}" }`,
			wantLabels:      map[string]string{"node-id": "acme", "tier": "acme-web"},
			wantAnnotations: deleteAnn,
		},
		{
			name: "labelsTemplate wins over a spec label with the same key",
			resource: `
id: precedence
nameTemplate: "{{ .uid }}-precedence"
labelsTemplate: { tier: template }
spec:
  apiVersion: v1
  kind: ConfigMap
  metadata:
    labels: { tier: spec }`,
			wantLabels:      map[string]string{"tier": "template"},
			wantAnnotations: deleteAnn,
		},
		{
			name:          "tracking labels win over a spec label or labelsTemplate that sets them",
			namespaceKind: true,
			resource: `
id: ns-override
nameTemplate: "{{ .uid }}-ns"
labelsTemplate: { lynq.sh/node-namespace: other }
spec:
  apiVersion: v1
  kind: Namespace
  metadata:
    labels: { lynq.sh/node: "{{ .uid }}" }`,
			wantLabels:      tracking,
			wantAnnotations: deleteAnn,
		},
		{
			name: "spec annotations are kept next to annotationsTemplate and the deletion policy",
			resource: `
id: annotated
nameTemplate: "{{ .uid }}-annotated"
deletionPolicy: Retain
annotationsTemplate: { owner: "{{ .uid }}" }
spec:
  apiVersion: v1
  kind: ConfigMap
  metadata:
    annotations:
      description: "config for {{ .uid }}"
      lynq.sh/deletion-policy: Delete`,
			wantAnnotations: map[string]string{
				"description":            "config for acme",
				"owner":                  "acme",
				AnnotationDeletionPolicy: string(lynqv1.DeletionPolicyRetain),
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var res lynqv1.TResource
			if err := yaml.Unmarshal([]byte(tt.resource), &res); err != nil {
				t.Fatal(err)
			}
			form := &lynqv1.LynqForm{}
			form.Name = formName
			form.Spec.HubID = hubName
			if tt.namespaceKind {
				form.Spec.Namespaces = []lynqv1.TResource{res}
			} else {
				form.Spec.ConfigMaps = []lynqv1.TResource{res}
			}
			hub := &lynqv1.LynqHub{}
			hub.Name, hub.Namespace = hubName, hubNS

			n := Node(template.NewEngine(), hub, form, Row{UID: "acme", Activate: "1"})
			if n.Error != "" {
				t.Fatalf("node error: %s", n.Error)
			}
			if len(n.Objects) != 1 || n.Objects[0].Error != "" {
				t.Fatalf("want 1 object without error, got %+v", n.Objects)
			}
			meta, _ := n.Objects[0].Manifest["metadata"].(map[string]any)

			gotLabels := stringMap(t, meta["labels"])
			if tt.wantLabels == nil {
				tt.wantLabels = map[string]string{}
			}
			if !maps.Equal(gotLabels, tt.wantLabels) {
				t.Errorf("labels = %v, want %v", gotLabels, tt.wantLabels)
			}
			if got := stringMap(t, meta["annotations"]); !maps.Equal(got, tt.wantAnnotations) {
				t.Errorf("annotations = %v, want %v", got, tt.wantAnnotations)
			}
		})
	}
}
