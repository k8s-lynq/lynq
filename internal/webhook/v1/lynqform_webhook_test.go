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

package v1

import (
	"context"
	"strings"
	"testing"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
)

// cm builds a ConfigMap TResource with the given id, name template and dependencies.
func cm(id, nameTemplate string, deps ...string) lynqv1.TResource {
	return lynqv1.TResource{ID: id, NameTemplate: nameTemplate, DependIds: deps}
}

func formWith(configMaps ...lynqv1.TResource) *lynqv1.LynqForm {
	return &lynqv1.LynqForm{
		ObjectMeta: metav1.ObjectMeta{Name: "form", Namespace: "default"},
		Spec:       lynqv1.LynqFormSpec{HubID: "hub", ConfigMaps: configMaps},
	}
}

// TestLynqFormValidator_Validate covers the admission checks that the
// dependency and template-error E2E scenarios used to exercise through kubectl.
// ValidateCreate and ValidateUpdate share validateLynqForm, so every row is run
// through both.
func TestLynqFormValidator_Validate(t *testing.T) {
	tests := []struct {
		name    string
		form    *lynqv1.LynqForm
		wantErr []string // all substrings must appear; nil means accepted
	}{
		{
			name: "direct cycle A -> B -> A is rejected",
			form: formWith(
				cm("resource-a", "{{ .uid }}-cycle-a", "resource-b"),
				cm("resource-b", "{{ .uid }}-cycle-b", "resource-a"),
			),
			wantErr: []string{"dependency validation failed", "circular dependency"},
		},
		{
			name: "indirect cycle A -> C -> B -> A is rejected",
			form: formWith(
				cm("resource-a", "{{ .uid }}-indirect-a", "resource-c"),
				cm("resource-b", "{{ .uid }}-indirect-b", "resource-a"),
				cm("resource-c", "{{ .uid }}-indirect-c", "resource-b"),
			),
			wantErr: []string{"circular dependency"},
		},
		{
			name:    "self-reference is rejected",
			form:    formWith(cm("resource-self", "{{ .uid }}-self-ref", "resource-self")),
			wantErr: []string{"circular dependency", "resource-self -> resource-self"},
		},
		{
			name: "cycle across resource kinds is rejected",
			form: func() *lynqv1.LynqForm {
				f := formWith(cm("cm", "{{ .uid }}-cm", "deploy"))
				f.Spec.Deployments = []lynqv1.TResource{cm("deploy", "{{ .uid }}-deploy", "cm")}
				return f
			}(),
			wantErr: []string{"circular dependency"},
		},
		{
			name:    "dependency on a missing id is rejected",
			form:    formWith(cm("a", "{{ .uid }}-a", "ghost")),
			wantErr: []string{"spec: dependency validation failed", "depends on non-existent resource: ghost"},
		},
		{
			name:    "invalid template function in nameTemplate is rejected",
			form:    formWith(cm("test-config", "{{ .uid | invalidFunc }}")),
			wantErr: []string{"template validation failed", "test-config", "invalidFunc"},
		},
		{
			name:    "malformed template syntax in nameTemplate is rejected",
			form:    formWith(cm("test-config", "{{ .uid | | trim }}")),
			wantErr: []string{"template validation failed", "invalid NameTemplate in resource 'test-config'"},
		},
		{
			name: "invalid template in labelsTemplate is rejected",
			form: func() *lynqv1.LynqForm {
				r := cm("c", "{{ .uid }}")
				r.LabelsTemplate = map[string]string{"app": "{{ .uid | nope }}"}
				return formWith(r)
			}(),
			wantErr: []string{"invalid LabelsTemplate[app] in resource 'c'"},
		},
		{
			name: "invalid template in annotationsTemplate is rejected",
			form: func() *lynqv1.LynqForm {
				r := cm("c", "{{ .uid }}")
				r.AnnotationsTemplate = map[string]string{"note": "{{ if }}"}
				return formWith(r)
			}(),
			wantErr: []string{"invalid AnnotationsTemplate[note] in resource 'c'"},
		},
		{
			name: "malformed template syntax in targetNamespace is rejected",
			form: formWith(lynqv1.TResource{
				ID: "tenant-config", NameTemplate: "config", TargetNamespace: "tenant-{{ .uid }",
			}),
			wantErr: []string{"template validation failed", "invalid targetNamespace in resource 'tenant-config'"},
		},
		{
			name: "valid targetNamespace template is accepted",
			form: formWith(lynqv1.TResource{
				ID: "tenant-config", NameTemplate: "config", TargetNamespace: "tenant-{{ .tenantID }}",
			}),
		},
		{
			name: "duplicate resource ids are rejected, even across kinds",
			form: func() *lynqv1.LynqForm {
				f := formWith(cm("dup", "{{ .uid }}-a"))
				f.Spec.Secrets = []lynqv1.TResource{cm("dup", "{{ .uid }}-b")}
				return f
			}(),
			wantErr: []string{"duplicate resource ID: dup", "dup"},
		},
		{
			name:    "empty resource id is rejected",
			form:    formWith(cm("", "{{ .uid }}")),
			wantErr: []string{"spec: dependency validation failed", "resource ID cannot be empty"},
		},
		{
			name: "empty hubId is rejected",
			form: func() *lynqv1.LynqForm {
				f := formWith(cm("a", "{{ .uid }}"))
				f.Spec.HubID = ""
				return f
			}(),
			wantErr: []string{"hubId is required"},
		},
		{
			name: "invalid ignoreFields JSONPath is rejected",
			form: func() *lynqv1.LynqForm {
				r := cm("a", "{{ .uid }}")
				r.IgnoreFields = []string{"$.spec[["}
				return formWith(r)
			}(),
			wantErr: []string{"ignoreFields validation failed"},
		},
		{
			name: "linear chain A -> B -> C is accepted",
			form: formWith(
				cm("a", "{{ .uid }}-a", "b"),
				cm("b", "{{ .uid }}-b", "c"),
				cm("c", "{{ .uid }}-c"),
			),
		},
		{
			name: "diamond A -> B,C -> D is accepted",
			form: formWith(
				cm("a", "{{ .uid }}-a", "b", "c"),
				cm("b", "{{ .uid }}-b", "d"),
				cm("c", "{{ .uid }}-c", "d"),
				cm("d", "{{ .uid }}-d"),
			),
		},
		{
			name: "fan-in on independent roots is accepted",
			form: formWith(
				cm("sink", "{{ .uid }}-sink", "r1", "r2", "r3"),
				cm("r1", "{{ .uid }}-r1"),
				cm("r2", "{{ .uid }}-r2"),
				cm("r3", "{{ .uid }}-r3"),
			),
		},
		{
			name: "templates using context variables and sprig/custom functions are accepted",
			form: func() *lynqv1.LynqForm {
				r := cm("a", "{{ .uid | trunc63 }}-{{ .templateRef }}")
				r.LabelsTemplate = map[string]string{"hub": "{{ .hubId | lower }}"}
				r.AnnotationsTemplate = map[string]string{"host": "{{ toHost .hostOrUrl }}"}
				return formWith(r)
			}(),
		},
		{
			// The webhook cannot know the hub's extraValueMappings, so a variable only a mapping
			// supplies must not be rejected here; a row that lacks it fails when its node renders.
			name: "extraValueMappings variables in name, labels and annotations templates are accepted",
			form: func() *lynqv1.LynqForm {
				r := cm("a", `{{ .uid }}-{{ .planId | default "basic" }}`)
				r.LabelsTemplate = map[string]string{"plan": "{{ .plan }}"}
				r.AnnotationsTemplate = map[string]string{"region": "{{ .region | upper }}"}
				return formWith(r)
			}(),
		},
		{
			name: "unknown function in labelsTemplate is still rejected without executing it",
			form: func() *lynqv1.LynqForm {
				r := cm("a", "{{ .uid }}-a")
				r.LabelsTemplate = map[string]string{"plan": "{{ .plan | nosuchfunc }}"}
				return formWith(r)
			}(),
			wantErr: []string{"invalid LabelsTemplate[plan]", `function "nosuchfunc" not defined`},
		},
		{
			name: "form without resources is accepted",
			form: formWith(),
		},
	}

	v := &LynqFormValidator{}
	ctx := context.Background()
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, createErr := v.ValidateCreate(ctx, tt.form)
			_, updateErr := v.ValidateUpdate(ctx, formWith(), tt.form)
			for op, err := range map[string]error{"create": createErr, "update": updateErr} {
				if tt.wantErr == nil {
					if err != nil {
						t.Errorf("%s: unexpected error: %v", op, err)
					}
					continue
				}
				if err == nil {
					t.Errorf("%s: expected rejection containing %q, got nil", op, tt.wantErr)
					continue
				}
				for _, s := range tt.wantErr {
					if !strings.Contains(err.Error(), s) {
						t.Errorf("%s: error %q does not contain %q", op, err.Error(), s)
					}
				}
			}
		})
	}
}

func TestLynqFormValidator_WrongTypeAndDelete(t *testing.T) {
	v := &LynqFormValidator{}
	ctx := context.Background()
	tests := []struct {
		name    string
		call    func() error
		wantErr bool
	}{
		{"create with non-LynqForm", func() error { _, err := v.ValidateCreate(ctx, &lynqv1.LynqHub{}); return err }, true},
		{"update with non-LynqForm", func() error { _, err := v.ValidateUpdate(ctx, nil, &lynqv1.LynqHub{}); return err }, true},
		{"delete is never rejected", func() error { _, err := v.ValidateDelete(ctx, formWith(cm("a", "", "a"))); return err }, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if err := tt.call(); (err != nil) != tt.wantErr {
				t.Errorf("err = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}

func validHub() *lynqv1.LynqHub {
	return &lynqv1.LynqHub{
		ObjectMeta: metav1.ObjectMeta{Name: "hub", Namespace: "default"},
		Spec: lynqv1.LynqHubSpec{
			Source: lynqv1.DataSource{
				Type:         lynqv1.SourceTypeMySQL,
				SyncInterval: "30s",
				MySQL: &lynqv1.MySQLSource{
					Host: "mysql", Username: "root", Database: "db", Table: "nodes",
				},
			},
			ValueMappings: lynqv1.ValueMappings{UID: "id", Activate: "active"},
		},
	}
}

func TestLynqHubValidator_Validate(t *testing.T) {
	tests := []struct {
		name        string
		mutate      func(h *lynqv1.LynqHub)
		wantErr     string
		wantWarning string
	}{
		{name: "valid mysql hub is accepted", mutate: func(*lynqv1.LynqHub) {}},
		{
			name:    "missing valueMappings.uid is rejected",
			mutate:  func(h *lynqv1.LynqHub) { h.Spec.ValueMappings.UID = "" },
			wantErr: "valueMappings.uid is required",
		},
		{
			name:    "missing valueMappings.activate is rejected",
			mutate:  func(h *lynqv1.LynqHub) { h.Spec.ValueMappings.Activate = "" },
			wantErr: "valueMappings.activate is required",
		},
		{
			name:        "deprecated hostOrUrl is accepted with a warning",
			mutate:      func(h *lynqv1.LynqHub) { h.Spec.ValueMappings.HostOrURL = "url" },
			wantWarning: "hostOrUrl is deprecated",
		},
		{
			name:    "mysql type without mysql block is rejected",
			mutate:  func(h *lynqv1.LynqHub) { h.Spec.Source.MySQL = nil },
			wantErr: "mysql configuration is required",
		},
		{
			name:    "mysql without host is rejected",
			mutate:  func(h *lynqv1.LynqHub) { h.Spec.Source.MySQL.Host = "" },
			wantErr: "mysql.host is required",
		},
		{
			name:    "mysql without username is rejected",
			mutate:  func(h *lynqv1.LynqHub) { h.Spec.Source.MySQL.Username = "" },
			wantErr: "mysql.username is required",
		},
		{
			name:    "mysql without database is rejected",
			mutate:  func(h *lynqv1.LynqHub) { h.Spec.Source.MySQL.Database = "" },
			wantErr: "mysql.database is required",
		},
		{
			name:    "mysql without table is rejected",
			mutate:  func(h *lynqv1.LynqHub) { h.Spec.Source.MySQL.Table = "" },
			wantErr: "mysql.table is required",
		},
		{
			name: "complete postgresql hub is accepted",
			mutate: func(h *lynqv1.LynqHub) {
				h.Spec.Source = lynqv1.DataSource{
					Type: lynqv1.SourceTypePostgreSQL,
					PostgreSQL: &lynqv1.PostgreSQLSource{
						Host: "pg", Username: "u", Database: "d", Table: "t",
					},
				}
			},
		},
		{
			name: "postgresql without table is rejected",
			mutate: func(h *lynqv1.LynqHub) {
				h.Spec.Source = lynqv1.DataSource{
					Type:       lynqv1.SourceTypePostgreSQL,
					PostgreSQL: &lynqv1.PostgreSQLSource{Host: "pg", Username: "u", Database: "d"},
				}
			},
			wantErr: "postgresql host, username, database and table are required",
		},
		{
			name: "postgresql type without postgresql block is rejected",
			mutate: func(h *lynqv1.LynqHub) {
				h.Spec.Source = lynqv1.DataSource{Type: lynqv1.SourceTypePostgreSQL}
			},
			wantErr: "postgresql host, username, database and table are required",
		},
	}

	v := &LynqHubValidator{}
	ctx := context.Background()
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			hub := validHub()
			tt.mutate(hub)
			createWarn, createErr := v.ValidateCreate(ctx, hub)
			updateWarn, updateErr := v.ValidateUpdate(ctx, validHub(), hub)
			for op, err := range map[string]error{"create": createErr, "update": updateErr} {
				switch {
				case tt.wantErr == "" && err != nil:
					t.Errorf("%s: unexpected error: %v", op, err)
				case tt.wantErr != "" && (err == nil || !strings.Contains(err.Error(), tt.wantErr)):
					t.Errorf("%s: error = %v, want containing %q", op, err, tt.wantErr)
				}
			}
			for op, warns := range map[string][]string{"create": createWarn, "update": updateWarn} {
				joined := strings.Join(warns, "\n")
				if tt.wantWarning == "" && len(warns) > 0 {
					t.Errorf("%s: unexpected warnings %v", op, warns)
				}
				if tt.wantWarning != "" && !strings.Contains(joined, tt.wantWarning) {
					t.Errorf("%s: warnings %v, want containing %q", op, warns, tt.wantWarning)
				}
			}
		})
	}
}
