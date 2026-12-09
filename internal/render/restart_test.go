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

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"sigs.k8s.io/yaml"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/template"
)

const restartForm = `
metadata: { name: web }
spec:
  hubId: h
  deployments:
    - id: app
      nameTemplate: "{{ .uid }}-app"
      spec:
        apiVersion: apps/v1
        kind: Deployment
        spec:
          template:
            metadata:
              annotations: { team: payments }
            spec: { containers: [{ name: app, image: "app:latest" }] }
  statefulSets:
    - id: db
      nameTemplate: "{{ .uid }}-db"
      spec: { apiVersion: apps/v1, kind: StatefulSet, spec: { template: { spec: {} } } }
  daemonSets:
    - id: agent
      nameTemplate: "{{ .uid }}-agent"
      spec: { apiVersion: apps/v1, kind: DaemonSet, spec: { template: { spec: {} } } }
  configMaps:
    - id: cm
      nameTemplate: "{{ .uid }}-cm"
      spec: { apiVersion: v1, kind: ConfigMap, data: { a: b } }
  jobs:
    - id: job
      nameTemplate: "{{ .uid }}-job"
      spec: { apiVersion: batch/v1, kind: Job, spec: { template: { spec: {} } } }
  manifests:
    - id: raw-deploy
      nameTemplate: "{{ .uid }}-raw"
      spec: { apiVersion: apps/v1, kind: Deployment, spec: { template: { spec: {} } } }
    - id: not-apps
      nameTemplate: "{{ .uid }}-custom"
      spec: { apiVersion: example.com/v1, kind: Deployment, spec: { template: { spec: {} } } }
`

// rollout.restartedAt reaches the pod template of every apps/v1 workload, wherever it is declared,
// and nothing else; it keeps the pod template's own annotations and never changes the LynqForm.
func TestResolveFormStampsRestartedAt(t *testing.T) {
	var form lynqv1.LynqForm
	if err := yaml.Unmarshal([]byte(restartForm), &form); err != nil {
		t.Fatal(err)
	}
	vars := HubVariables("acme", "", "1", nil, "h", "web")
	engine := template.NewEngine()

	podAnnotations := func(spec *lynqv1.LynqNodeSpec) map[string]map[string]string {
		out := map[string]map[string]string{}
		for _, r := range Resources(spec) {
			a, _, _ := unstructured.NestedStringMap(r.Spec.Object, "spec", "template", "metadata", "annotations")
			out[r.ID] = a
		}
		return out
	}

	tests := []struct {
		name    string
		rollout *lynqv1.RolloutConfig
		want    map[string]map[string]string
	}{
		{
			name:    "no rollout config leaves every pod template as written",
			rollout: nil,
			want:    map[string]map[string]string{"app": {"team": "payments"}},
		},
		{
			name:    "empty restartedAt leaves every pod template as written",
			rollout: &lynqv1.RolloutConfig{MaxSkew: 2},
			want:    map[string]map[string]string{"app": {"team": "payments"}},
		},
		{
			name:    "restartedAt is stamped on apps/v1 workloads only",
			rollout: &lynqv1.RolloutConfig{MaxSkew: 2, RestartedAt: "2026-12-09T10:00:00Z"},
			want: map[string]map[string]string{
				"app":        {"team": "payments", lynqv1.AnnotationRestartedAt: "2026-12-09T10:00:00Z"},
				"db":         {lynqv1.AnnotationRestartedAt: "2026-12-09T10:00:00Z"},
				"agent":      {lynqv1.AnnotationRestartedAt: "2026-12-09T10:00:00Z"},
				"raw-deploy": {lynqv1.AnnotationRestartedAt: "2026-12-09T10:00:00Z"},
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f := form.DeepCopy()
			f.Spec.Rollout = tt.rollout
			spec, err := ResolveForm(engine, f, vars)
			if err != nil {
				t.Fatal(err)
			}
			got := podAnnotations(spec)
			for id, annotations := range got {
				want := tt.want[id]
				if len(annotations) != len(want) {
					t.Fatalf("%s pod annotations = %v, want %v", id, annotations, want)
				}
				for k, v := range want {
					if annotations[k] != v {
						t.Fatalf("%s pod annotations = %v, want %v", id, annotations, want)
					}
				}
			}
			// The LynqForm's own spec is shared with the rendered resources: it must not change.
			if a, _, _ := unstructured.NestedStringMap(f.Spec.Deployments[0].Spec.Object,
				"spec", "template", "metadata", "annotations"); len(a) != 1 {
				t.Fatalf("LynqForm deployment annotations changed to %v", a)
			}
		})
	}
}

// A new restartedAt changes the rendered Deployment, so the LynqNode controller's applied-hash no
// longer matches and the Deployment is applied again: that is the restart.
func TestRestartedAtChangesTheAppliedObject(t *testing.T) {
	var form lynqv1.LynqForm
	if err := yaml.Unmarshal([]byte(restartForm), &form); err != nil {
		t.Fatal(err)
	}
	hub := lynqv1.LynqHub{}
	hub.Name = "h"
	hub.Namespace = metav1.NamespaceDefault
	render := func(restartedAt string) map[string]interface{} {
		f := form.DeepCopy()
		f.Spec.Rollout = &lynqv1.RolloutConfig{RestartedAt: restartedAt}
		n := Node(template.NewEngine(), &hub, f, Row{UID: "acme", Activate: "1"})
		for _, o := range n.Objects {
			if o.ID == "app" {
				return o.Manifest
			}
		}
		t.Fatal("no app object")
		return nil
	}
	first, _, _ := unstructured.NestedString(render("build-41"), "spec", "template", "metadata", "annotations", lynqv1.AnnotationRestartedAt)
	second, _, _ := unstructured.NestedString(render("build-42"), "spec", "template", "metadata", "annotations", lynqv1.AnnotationRestartedAt)
	if first != "build-41" || second != "build-42" {
		t.Fatalf("rendered restarted-at = %q then %q, want build-41 then build-42", first, second)
	}
}

// A restart is a new hook revision: preApply and postApply run again for it, as they do for any
// LynqForm change, because the stamped pod template is part of the node's resources.
func TestRestartedAtIsANewHookRevision(t *testing.T) {
	var form lynqv1.LynqForm
	if err := yaml.Unmarshal([]byte(restartForm), &form); err != nil {
		t.Fatal(err)
	}
	vars := HubVariables("acme", "", "1", nil, "h", "web")
	revision := func(restartedAt string) string {
		f := form.DeepCopy()
		f.Spec.Rollout = &lynqv1.RolloutConfig{RestartedAt: restartedAt}
		spec, err := ResolveForm(template.NewEngine(), f, vars)
		if err != nil {
			t.Fatal(err)
		}
		spec.UID, spec.TemplateRef = "acme", "web"
		return Revision(NodeRevisionInputs{Spec: spec, Activate: "1", HubID: "h"})
	}
	if revision("build-41") == revision("build-42") {
		t.Fatal("a new restartedAt value must be a new revision")
	}
	if revision("build-41") != revision("build-41") {
		t.Fatal("an unchanged restartedAt value must keep the revision")
	}
}
