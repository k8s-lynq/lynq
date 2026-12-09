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
	"testing"

	"sigs.k8s.io/yaml"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/template"
)

// TestNodeInjectsContextVariablesAndMetadataTemplates renders one ConfigMap per row through
// Node, the path the LynqHub and LynqNode controllers share. It replaces the "Template
// variables" and "labelsTemplate and annotationsTemplate" E2E scenarios, which read the
// applied ConfigMap back with kubectl.
func TestNodeInjectsContextVariablesAndMetadataTemplates(t *testing.T) {
	const (
		hubName  = "mysql-prod"
		hubNS    = "tenants"
		formName = "web-app"
		uid      = "acme"
	)

	tests := []struct {
		name            string
		resource        string // one configMaps entry, YAML
		row             Row
		wantName        string
		wantNamespace   string
		wantData        map[string]string
		wantLabels      map[string]string
		wantAnnotations map[string]string
	}{
		{
			name: "hubId, templateRef, uid and activate in spec data",
			resource: `
id: context-config
nameTemplate: "{{ .uid }}-context"
spec:
  apiVersion: v1
  kind: ConfigMap
  data:
    hub-id: "{{ .hubId }}"
    template-ref: "{{ .templateRef }}"
    uid: "{{ .uid }}"
    activate: "{{ .activate }}"`,
			row:           Row{UID: uid, Activate: "true"},
			wantName:      "acme-context",
			wantNamespace: hubNS,
			wantData: map[string]string{
				"hub-id": hubName, "template-ref": formName, "uid": uid, "activate": "true",
			},
		},
		{
			name: "hubId and templateRef in nameTemplate",
			resource: `
id: named
nameTemplate: "{{ .hubId }}-{{ .templateRef }}-{{ .uid }}"
spec: { apiVersion: v1, kind: ConfigMap }`,
			row:           Row{UID: uid, Activate: "1"},
			wantName:      "mysql-prod-web-app-acme",
			wantNamespace: hubNS,
		},
		{
			name: "templated and static labels and annotations",
			resource: `
id: labeled-config
nameTemplate: "{{ .uid }}-labeled"
labelsTemplate:
  tenant-id: "{{ .uid }}"
  managed-by: "lynq"
annotationsTemplate:
  description: "Config for tenant {{ .uid }}"
  hub: "{{ .hubId }}"
spec:
  apiVersion: v1
  kind: ConfigMap
  data: { key: value }`,
			row:           Row{UID: uid, Activate: "1"},
			wantName:      "acme-labeled",
			wantNamespace: hubNS,
			wantData:      map[string]string{"key": "value"},
			wantLabels:    map[string]string{"tenant-id": uid, "managed-by": "lynq"},
			wantAnnotations: map[string]string{
				"description":            "Config for tenant acme",
				"hub":                    hubName,
				AnnotationDeletionPolicy: string(lynqv1.DeletionPolicyDelete),
			},
		},
		{
			name: "metadata templates use templateRef, sprig functions and extra values",
			resource: `
id: extra
nameTemplate: "{{ .uid }}-extra"
deletionPolicy: Retain
labelsTemplate:
  form: "{{ .templateRef }}"
  plan: "{{ .planId | upper }}"
annotationsTemplate:
  host: "{{ toHost .customerUrl }}"
spec: { apiVersion: v1, kind: ConfigMap }`,
			row: Row{UID: uid, Activate: "1", Extra: map[string]string{
				"planId": "gold", "customerUrl": "https://acme.example.com/path",
			}},
			wantName:      "acme-extra",
			wantNamespace: hubNS,
			wantLabels:    map[string]string{"form": formName, "plan": "GOLD"},
			wantAnnotations: map[string]string{
				"host":                   "acme.example.com",
				AnnotationDeletionPolicy: string(lynqv1.DeletionPolicyRetain),
			},
		},
		{
			name: "cross-namespace resource keeps templated labels next to tracking labels",
			resource: `
id: cross
nameTemplate: "{{ .uid }}-cross"
targetNamespace: "{{ .uid }}-ns"
labelsTemplate:
  tenant-id: "{{ .uid }}"
spec: { apiVersion: v1, kind: ConfigMap }`,
			row:           Row{UID: uid, Activate: "1"},
			wantName:      "acme-cross",
			wantNamespace: acmeNamespace,
			wantLabels: map[string]string{
				"tenant-id":              uid,
				"lynq.sh/node":           "acme-web-app",
				"lynq.sh/node-namespace": hubNS,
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
			form.Spec.ConfigMaps = []lynqv1.TResource{res}
			hub := &lynqv1.LynqHub{}
			hub.Name, hub.Namespace = hubName, hubNS

			n := Node(template.NewEngine(), hub, form, tt.row)
			if n.Error != "" {
				t.Fatalf("node error: %s", n.Error)
			}
			if len(n.Objects) != 1 {
				t.Fatalf("want 1 object, got %d", len(n.Objects))
			}
			o := n.Objects[0]
			if o.Error != "" {
				t.Fatalf("object error: %s", o.Error)
			}
			if o.Name != tt.wantName || o.Namespace != tt.wantNamespace {
				t.Errorf("got %s/%s, want %s/%s", o.Namespace, o.Name, tt.wantNamespace, tt.wantName)
			}

			assertSubset(t, "data", stringMap(t, o.Manifest["data"]), tt.wantData)
			meta, _ := o.Manifest["metadata"].(map[string]any)
			assertSubset(t, "labels", stringMap(t, meta["labels"]), tt.wantLabels)
			assertSubset(t, "annotations", stringMap(t, meta["annotations"]), tt.wantAnnotations)
		})
	}
}

// stringMap reads a map[string]string or map[string]any field of an unstructured object.
func stringMap(t *testing.T, v any) map[string]string {
	t.Helper()
	out := map[string]string{}
	switch m := v.(type) {
	case nil:
	case map[string]string:
		for k, s := range m {
			out[k] = s
		}
	case map[string]any:
		for k, s := range m {
			str, ok := s.(string)
			if !ok {
				t.Fatalf("value of %q is %T, want string", k, s)
			}
			out[k] = str
		}
	default:
		t.Fatalf("unexpected map type %T", v)
	}
	return out
}

func assertSubset(t *testing.T, what string, got, want map[string]string) {
	t.Helper()
	for k, w := range want {
		if g, ok := got[k]; !ok || g != w {
			t.Errorf("%s[%q] = %q (present=%v), want %q", what, k, g, ok, w)
		}
	}
}
