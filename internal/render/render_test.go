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
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"sigs.k8s.io/yaml"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/apply"
	"github.com/k8s-lynq/lynq/internal/template"
)

// acmeNamespace is what "{{ .uid }}-ns" and "{{ .host }}-ns" render to for the row acme.
const acmeNamespace = "acme-ns"

var update = flag.Bool("update", false, "rewrite testdata/*.golden.json")

func TestUnstructuredRendersNestedArrays(t *testing.T) {
	tests := []struct {
		name    string
		path    []string
		input   []interface{}
		want    []interface{}
		wantErr string
	}{
		{
			name:  "typed strings and objects at different depths",
			input: []interface{}{[]interface{}{"{{ .uid }}", "{{ .uid | int }}", []interface{}{map[string]interface{}{"name": "{{ .uid }}"}}, true}},
			want:  []interface{}{[]interface{}{"42", int64(42), []interface{}{map[string]interface{}{"name": "42"}}, true}},
		},
		{
			name:  "labels keep typed strings",
			path:  []string{"metadata", "labels"},
			input: []interface{}{[]interface{}{"{{ .uid | int }}"}},
			want:  []interface{}{[]interface{}{"42"}},
		},
		{
			name:    "error identifies nested indexes",
			input:   []interface{}{[]interface{}{nil, "{{ .missing }}"}},
			wantErr: `array field "values": item [0]: item [1]`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := Unstructured(map[string]interface{}{"values": tt.input}, template.NewEngine(), template.Variables{"uid": "42"}, "CustomKind", tt.path)
			if tt.wantErr != "" {
				require.ErrorContains(t, err, tt.wantErr)
				return
			}
			require.NoError(t, err)
			require.Equal(t, tt.want, got["values"])
		})
	}
}

func TestAnnotationDeletionPolicyMatchesApply(t *testing.T) {
	if AnnotationDeletionPolicy != apply.AnnotationDeletionPolicy {
		t.Fatalf("render.AnnotationDeletionPolicy %q != apply.AnnotationDeletionPolicy %q",
			AnnotationDeletionPolicy, apply.AnnotationDeletionPolicy)
	}
}

// customerWebRecords reads the seed rows from examples/customer-web/rows.sql as MySQL returns
// them (BOOLEAN as "1"/"0"), so the example has one source of truth.
func customerWebRecords(t *testing.T, sql string) []map[string]string {
	t.Helper()
	cols := regexp.MustCompile(`INSERT INTO \w+ \(([^)]+)\) VALUES`).FindStringSubmatch(sql)
	if cols == nil {
		t.Fatal("rows.sql: no INSERT column list")
	}
	names := strings.Split(strings.ReplaceAll(cols[1], " ", ""), ",")
	tuples := regexp.MustCompile(`\(\s*([^()]*?)\s*\)[,;]`).FindAllStringSubmatch(sql[strings.Index(sql, "VALUES"):], -1)
	records := make([]map[string]string, 0, len(tuples))
	for _, m := range tuples {
		values := strings.Split(m[1], ",")
		if len(values) != len(names) {
			t.Fatalf("rows.sql: %d values for %d columns in %q", len(values), len(names), m[1])
		}
		rec := map[string]string{}
		for i, v := range values {
			v = strings.Trim(strings.TrimSpace(v), "'")
			switch v {
			case "TRUE":
				v = "1"
			case "FALSE":
				v = "0"
			}
			rec[names[i]] = v
		}
		records = append(records, rec)
	}
	return records
}

func readYAML(t *testing.T, path string, into any) {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := yaml.Unmarshal(b, into); err != nil {
		t.Fatalf("%s: %v", path, err)
	}
}

// TestCustomerWebGolden renders examples/customer-web and compares it with
// testdata/customer-web.golden.json. The website playground runs the same inputs through the
// WebAssembly build and must produce the same JSON (website/scripts/check-wasm.mjs).
// Run `go test ./internal/render -update` after an intended change.
func TestCustomerWebGolden(t *testing.T) {
	dir := filepath.Join("..", "..", "examples", "customer-web")
	var hub lynqv1.LynqHub
	var form lynqv1.LynqForm
	readYAML(t, filepath.Join(dir, "lynqhub.yaml"), &hub)
	readYAML(t, filepath.Join(dir, "lynqform.yaml"), &form)
	hub.Namespace = "customers"
	sql, err := os.ReadFile(filepath.Join(dir, "rows.sql"))
	if err != nil {
		t.Fatal(err)
	}
	records := customerWebRecords(t, string(sql))

	got, err := json.MarshalIndent(Hub(&hub, []*lynqv1.LynqForm{&form}, records), "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	got = append(got, '\n')

	input, _ := json.MarshalIndent(map[string]any{"namespace": hub.Namespace, "records": records}, "", "  ")
	input = append(input, '\n')

	golden := filepath.Join("testdata", "customer-web.golden.json")
	inputFile := filepath.Join("testdata", "customer-web.input.json")
	if *update {
		if err := os.MkdirAll("testdata", 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(golden, got, 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(inputFile, input, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(golden)
	if err != nil {
		t.Fatalf("%v (run with -update to create it)", err)
	}
	if !bytes.Equal(got, want) {
		t.Errorf("rendered output differs from %s; run `go test ./internal/render -update` if intended\n%s", golden, got)
	}
	if wantInput, err := os.ReadFile(inputFile); err != nil || !bytes.Equal(input, wantInput) {
		t.Errorf("%s is stale; run `go test ./internal/render -update`", inputFile)
	}
}

func TestNodeReportsCycle(t *testing.T) {
	var form lynqv1.LynqForm
	if err := yaml.Unmarshal([]byte(`
metadata: { name: web }
spec:
  hubId: h
  configMaps:
    - id: a
      dependIds: [b]
      nameTemplate: "{{ .uid }}-a"
      spec: { apiVersion: v1, kind: ConfigMap }
    - id: b
      dependIds: [a]
      nameTemplate: "{{ .uid }}-b"
      spec: { apiVersion: v1, kind: ConfigMap }
`), &form); err != nil {
		t.Fatal(err)
	}
	hub := lynqv1.LynqHub{}
	hub.Name = "h"
	n := Node(template.NewEngine(), &hub, &form, Row{UID: "acme", Activate: "1"})
	if !strings.Contains(n.Error, "circular dependency") {
		t.Fatalf("want a circular dependency error, got %q", n.Error)
	}
}

func TestNodeReportsMissingVariablePerResource(t *testing.T) {
	var form lynqv1.LynqForm
	if err := yaml.Unmarshal([]byte(`
metadata: { name: web }
spec:
  hubId: h
  configMaps:
    - id: cm
      nameTemplate: "{{ .uid }}-cm"
      spec:
        apiVersion: v1
        kind: ConfigMap
        data: { plan: "{{ .plan }}" }
`), &form); err != nil {
		t.Fatal(err)
	}
	hub := lynqv1.LynqHub{}
	hub.Name = "h"
	n := Node(template.NewEngine(), &hub, &form, Row{UID: "acme", Activate: "1"})
	if n.Error != "" || len(n.Objects) != 1 || n.Objects[0].Error == "" {
		t.Fatalf("want one object with a render error, got %+v", n)
	}
}

func TestNodeSkipsDependentsOfAFailedResource(t *testing.T) {
	var form lynqv1.LynqForm
	if err := yaml.Unmarshal([]byte(`
metadata: { name: web }
spec:
  hubId: h
  configMaps:
    - id: broken
      nameTemplate: "{{ .uid }}-a"
      spec: { apiVersion: v1, kind: ConfigMap, data: { x: "{{ .missing }}" } }
    - id: skipped
      dependIds: [broken]
      nameTemplate: "{{ .uid }}-b"
      spec: { apiVersion: v1, kind: ConfigMap }
    - id: cascade
      dependIds: [skipped]
      nameTemplate: "{{ .uid }}-c"
      spec: { apiVersion: v1, kind: ConfigMap }
    - id: proceeds
      dependIds: [broken]
      skipOnDependencyFailure: false
      nameTemplate: "{{ .uid }}-d"
      spec: { apiVersion: v1, kind: ConfigMap }
`), &form); err != nil {
		t.Fatal(err)
	}
	hub := lynqv1.LynqHub{}
	hub.Name = "h"
	n := Node(template.NewEngine(), &hub, &form, Row{UID: "acme", Activate: "1"})
	got := map[string]Rendered{}
	for _, o := range n.Objects {
		got[o.ID] = o
	}
	if got["broken"].Error == "" {
		t.Errorf("broken: want a render error")
	}
	if got["skipped"].SkippedFor != "broken" {
		t.Errorf("skipped: SkippedFor = %q, want broken", got["skipped"].SkippedFor)
	}
	if got["cascade"].SkippedFor != "skipped" {
		t.Errorf("cascade: SkippedFor = %q, want skipped (a skip cascades)", got["cascade"].SkippedFor)
	}
	if got["proceeds"].SkippedFor != "" || got["proceeds"].ProceedsDespite != "broken" {
		t.Errorf("proceeds: %+v, want ProceedsDespite=broken", got["proceeds"])
	}
}

// TestCustomerWebFormsRender renders every LynqForm under examples/customer-web/forms against the
// same rows and hub: the playground offers them as presets, so each must render cleanly.
func TestCustomerWebFormsRender(t *testing.T) {
	dir := filepath.Join("..", "..", "examples", "customer-web")
	var hub lynqv1.LynqHub
	readYAML(t, filepath.Join(dir, "lynqhub.yaml"), &hub)
	hub.Namespace = "customers"
	sql, err := os.ReadFile(filepath.Join(dir, "rows.sql"))
	if err != nil {
		t.Fatal(err)
	}
	records := customerWebRecords(t, string(sql))
	paths, _ := filepath.Glob(filepath.Join(dir, "forms", "*.yaml"))
	if len(paths) == 0 {
		t.Fatal("no forms under examples/customer-web/forms")
	}
	for _, p := range paths {
		t.Run(filepath.Base(p), func(t *testing.T) {
			var form lynqv1.LynqForm
			readYAML(t, p, &form)
			res := Hub(&hub, []*lynqv1.LynqForm{&form}, records)
			if len(res.Nodes) == 0 {
				t.Fatal("no nodes rendered")
			}
			for _, n := range res.Nodes {
				if n.Error != "" {
					t.Fatalf("%s: %s", n.Name, n.Error)
				}
				for _, o := range n.Objects {
					if o.Error != "" || o.SkippedFor != "" {
						t.Fatalf("%s/%s: error=%q skipped=%q", n.Name, o.ID, o.Error, o.SkippedFor)
					}
				}
			}
		})
	}
}

// A templated targetNamespace is resolved with the other metadata templates. The LynqNode spec
// stores ResolveResource's output, and the LynqNode controller reads TargetNamespace from it to find
// the object (readiness, applied-resource keys, cleanup), so an unrendered value pointed it at a
// namespace that does not exist while the object itself was applied to the rendered one.
func TestResolveResourceRendersTargetNamespace(t *testing.T) {
	resource := lynqv1.TResource{
		ID:              "cm",
		NameTemplate:    "{{ .uid }}-cm",
		TargetNamespace: "{{ .uid }}-ns",
	}
	vars := NodeVariables("acme", "", "1", nil, "h", "web")

	got, err := ResolveResource(template.NewEngine(), resource, vars)
	if err != nil {
		t.Fatal(err)
	}
	if got.TargetNamespace != acmeNamespace {
		t.Fatalf("TargetNamespace = %q, want acme-ns", got.TargetNamespace)
	}

	// One that does not render, or renders empty, is kept as written: Object fails that resource at
	// apply time, as before, instead of the whole LynqNode failing here.
	for _, tmpl := range []string{"{{ .missing }}", "{{ .empty }}"} {
		resource.TargetNamespace = tmpl
		got, err := ResolveResource(template.NewEngine(), resource, NodeVariables("acme", "", "1", map[string]string{"empty": ""}, "h", "web"))
		if err != nil {
			t.Fatalf("%s: %v", tmpl, err)
		}
		if got.TargetNamespace != tmpl {
			t.Fatalf("TargetNamespace = %q, want the template %q kept", got.TargetNamespace, tmpl)
		}
	}
}

func TestObjectRendersTemplateSourceOnce(t *testing.T) {
	const uid = "example-row"
	for _, tt := range []struct {
		name, value, namespaceTemplate, specTemplate, wantError string
	}{
		{name: "environment call in row", value: `{{ env "HOME" }}`},
		{name: "unknown function in row", value: "use {{name}}"},
		{name: "variable in row", value: "{{ .uid }}"},
		{name: "variable in namespace row value", value: "{{ .uid }}", namespaceTemplate: "{{ .note }}", wantError: "invalid targetNamespace"},
		{name: "env in template", value: uid, specTemplate: `{{ env "HOME" }}`, wantError: `function "env" not defined`},
		{name: "expandenv in template", value: uid, specTemplate: `{{ expandenv "$HOME" }}`, wantError: `function "expandenv" not defined`},
		{name: "DNS in template", value: uid, specTemplate: `{{ getHostByName "localhost" }}`, wantError: `function "getHostByName" not defined`},
	} {
		t.Run(tt.name, func(t *testing.T) {
			const rowTemplate = "{{ .note }}"
			resource := lynqv1.TResource{
				NameTemplate:        rowTemplate,
				TargetNamespace:     tt.namespaceTemplate,
				LabelsTemplate:      map[string]string{"note": rowTemplate, "typed": "{{ int 42 }}"},
				AnnotationsTemplate: map[string]string{"note": rowTemplate},
				Spec: unstructured.Unstructured{Object: map[string]any{
					"apiVersion": "v1",
					"kind":       "ConfigMap",
					"metadata": map[string]any{
						"name":        "{{ .overridden }}",
						"namespace":   "{{ .overridden }}",
						"labels":      map[string]any{"note": "{{ .overridden }}", "uid": "{{ .uid }}"},
						"annotations": map[string]any{"note": "{{ .overridden }}", "uid": "{{ .uid }}"},
					},
					"data": map[string]any{"note": rowTemplate, "typed": "{{ int 42 }}", "template": tt.specTemplate},
				}},
			}
			engine := template.NewEngine()
			vars := template.Variables{"uid": uid, "note": tt.value}
			resolved, err := ResolveResource(engine, resource, vars)
			if err != nil {
				t.Fatal(err)
			}
			obj, err := Object(engine, resolved, vars, uid+"-web", "default")
			if tt.wantError != "" {
				if err == nil || !strings.Contains(err.Error(), tt.wantError) {
					t.Fatalf("render error = %v, want %q", err, tt.wantError)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			labels, annotations := obj.GetLabels(), obj.GetAnnotations()
			data, _, err := unstructured.NestedStringMap(obj.Object, "data")
			if err != nil {
				t.Fatal(err)
			}
			for field, got := range map[string]string{
				"name": obj.GetName(), "label": labels["note"], "annotation": annotations["note"], "data": data["note"],
			} {
				if got != tt.value {
					t.Errorf("%s = %q, want literal %q", field, got, tt.value)
				}
			}
			if labels["uid"] != uid || annotations["uid"] != uid || labels["typed"] != "42" || data["typed"] != "42" {
				t.Errorf("spec metadata or string fields rendered incorrectly: labels=%v annotations=%v data=%v", labels, annotations, data)
			}
		})
	}
}

// An extra value named host wins over the uid fallback, as in NodeVariables, so the namespace is
// the one the object was applied to.
func TestTargetNamespaceKeepsAnExtraHost(t *testing.T) {
	vars := HubVariables("acme", "", "1", map[string]string{"host": "eu"}, "h", "web")
	got, ok := TargetNamespace(template.NewEngine(), "{{ .host }}-ns", vars)
	if !ok || got != "eu-ns" {
		t.Fatalf("TargetNamespace = %q, %v; want eu-ns", got, ok)
	}
	node := NodeVariables("acme", "", "1", map[string]string{"host": "eu"}, "h", "web")
	want, err := template.NewEngine().Render("{{ .host }}-ns", node)
	if err != nil || want != got {
		t.Fatalf("NodeVariables render %q (%v), hub render %q: they must agree", want, err, got)
	}
}

func TestNodeAppliesATemplatedTargetNamespace(t *testing.T) {
	var form lynqv1.LynqForm
	if err := yaml.Unmarshal([]byte(`
metadata: { name: web }
spec:
  hubId: h
  configMaps:
    - id: cm
      nameTemplate: "{{ .uid }}-cm"
      targetNamespace: "{{ .uid }}-ns"
      spec: { apiVersion: v1, kind: ConfigMap }
`), &form); err != nil {
		t.Fatal(err)
	}
	hub := lynqv1.LynqHub{}
	hub.Name = "h"
	hub.Namespace = "default"
	n := Node(template.NewEngine(), &hub, &form, Row{UID: "acme", Activate: "1"})
	if n.Error != "" || len(n.Objects) != 1 || n.Objects[0].Error != "" {
		t.Fatalf("want one rendered object, got %+v", n)
	}
	o := n.Objects[0]
	if o.Namespace != acmeNamespace {
		t.Fatalf("object namespace = %q, want acme-ns", o.Namespace)
	}
	labels, _ := o.Manifest["metadata"].(map[string]interface{})["labels"].(map[string]interface{})
	if labels["lynq.sh/node"] != "acme-web" || labels["lynq.sh/node-namespace"] != "default" {
		t.Fatalf("a cross-namespace object is tracked by label, got labels %v", labels)
	}
}

// targetNamespace is rendered with NodeVariables' defaults, as the LynqNode controller applied it
// before it was resolved into the spec: a hub with no hostOrUrl mapping gives .host the uid.
func TestResolveResourceRendersTargetNamespaceWithNodeDefaults(t *testing.T) {
	resource := lynqv1.TResource{ID: "cm", NameTemplate: "x", TargetNamespace: "{{ .host }}-ns"}
	vars := HubVariables("acme", "", "1", nil, "h", "web")

	got, err := ResolveResource(template.NewEngine(), resource, vars)
	if err != nil {
		t.Fatal(err)
	}
	if got.TargetNamespace != acmeNamespace {
		t.Fatalf("TargetNamespace = %q, want acme-ns (host falls back to the uid)", got.TargetNamespace)
	}
}
