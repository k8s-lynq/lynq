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
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"sigs.k8s.io/yaml"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
)

func hookSpec(kind string, withTemplate bool) unstructured.Unstructured {
	obj := map[string]interface{}{"apiVersion": "batch/v1", "kind": kind, "spec": map[string]interface{}{}}
	if withTemplate {
		obj["spec"] = map[string]interface{}{"template": map[string]interface{}{"spec": map[string]interface{}{}}}
	}
	return unstructured.Unstructured{Object: obj}
}

func TestValidateHooks(t *testing.T) {
	cm := lynqv1.TResource{ID: "settings"}
	tests := []struct {
		name      string
		hooks     *lynqv1.LifecycleHooks
		wantErr   string
		wantWarns int
	}{
		{name: "no hooks", hooks: nil},
		{
			name:  "a Job per stage",
			hooks: &lynqv1.LifecycleHooks{PreApply: []lynqv1.THook{{ID: "migrate", Spec: hookSpec("Job", true)}}, PostDelete: []lynqv1.THook{{ID: "drop", Spec: hookSpec("Job", true)}}},
		},
		{
			name:    "a hook ID that a resource already uses",
			hooks:   &lynqv1.LifecycleHooks{PreApply: []lynqv1.THook{{ID: "settings", Spec: hookSpec("Job", true)}}},
			wantErr: "already used by a resource",
		},
		{
			name: "the same ID in two stages",
			hooks: &lynqv1.LifecycleHooks{
				PreApply:   []lynqv1.THook{{ID: "x", Spec: hookSpec("Job", true)}},
				PostDelete: []lynqv1.THook{{ID: "x", Spec: hookSpec("Job", true)}},
			},
			wantErr: "already used by a PreApply hook",
		},
		{
			name:    "a hook that is not a Job",
			hooks:   &lynqv1.LifecycleHooks{PostApply: []lynqv1.THook{{ID: "smoke", Spec: hookSpec("Pod", true)}}},
			wantErr: "must be a Job",
		},
		{
			name:    "a Job without a pod template",
			hooks:   &lynqv1.LifecycleHooks{PostApply: []lynqv1.THook{{ID: "smoke", Spec: hookSpec("Job", false)}}},
			wantErr: "spec.spec.template is required",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			form := &lynqv1.LynqForm{Spec: lynqv1.LynqFormSpec{HubID: "hub", ConfigMaps: []lynqv1.TResource{cm}, Hooks: tt.hooks}}
			warnings, err := (&LynqFormValidator{}).validateHooks(form)
			if tt.wantErr == "" {
				assert.NoError(t, err)
			} else {
				assert.ErrorContains(t, err, tt.wantErr)
			}
			assert.Len(t, warnings, tt.wantWarns)
		})
	}
}

func TestValidateHooks_WarnsThatJobNameIsIgnored(t *testing.T) {
	spec := hookSpec("Job", true)
	spec.SetName("my-job")
	form := &lynqv1.LynqForm{Spec: lynqv1.LynqFormSpec{HubID: "hub", Hooks: &lynqv1.LifecycleHooks{PreApply: []lynqv1.THook{{ID: "migrate", Spec: spec}}}}}
	warnings, err := (&LynqFormValidator{}).validateHooks(form)
	assert.NoError(t, err)
	assert.Len(t, warnings, 1)
}

func TestLifecycleHooksExampleIsAValidForm(t *testing.T) {
	raw, err := os.ReadFile("../../../examples/lifecycle-hooks/lynqform.yaml")
	assert.NoError(t, err)
	form := &lynqv1.LynqForm{}
	assert.NoError(t, yaml.UnmarshalStrict(raw, form))

	warnings, err := (&LynqFormValidator{}).validateLynqForm(context.Background(), form)

	assert.NoError(t, err)
	assert.Empty(t, warnings)
	assert.Len(t, form.Spec.Hooks.PreApply, 1)
	assert.Len(t, form.Spec.Hooks.PostApply, 1)
	assert.Len(t, form.Spec.Hooks.PostDelete, 1)
}

// Every example LynqForm that runs hooks must pass the webhook: the website shows these files as
// they are, and the Playground offers the customer-web forms as presets.
func TestExampleFormsWithHooksAreValid(t *testing.T) {
	paths, err := filepath.Glob("../../../examples/*/forms/*.yaml")
	assert.NoError(t, err)
	more, err := filepath.Glob("../../../examples/*/lynqform*.yaml")
	assert.NoError(t, err)
	paths = append(paths, more...)

	withHooks := 0
	for _, path := range paths {
		raw, err := os.ReadFile(path)
		assert.NoError(t, err)
		form := &lynqv1.LynqForm{}
		if err := yaml.Unmarshal(raw, form); err != nil || form.Kind != "LynqForm" || form.Spec.Hooks == nil {
			continue
		}
		withHooks++
		warnings, err := (&LynqFormValidator{}).validateLynqForm(context.Background(), form)
		assert.NoError(t, err, path)
		assert.Empty(t, warnings, path)
	}
	assert.GreaterOrEqual(t, withHooks, 5,
		"the lifecycle-hooks, customer-web database and preview, preview-environments and developer-sandboxes examples run hooks")
}
