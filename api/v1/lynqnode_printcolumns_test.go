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
	"os"
	"strings"
	"testing"

	"sigs.k8s.io/yaml"
)

// generatedLynqNodeCRD is the manifest `make manifests` generates from the kubebuilder
// markers on LynqNode; it is what `kubectl get lynqnodes` reads its columns from.
const generatedLynqNodeCRD = "../../config/crd/bases/operator.lynq.sh_lynqnodes.yaml"

type crdSchema struct {
	Type       string               `json:"type"`
	Properties map[string]crdSchema `json:"properties"`
}

type crdManifest struct {
	Spec struct {
		Versions []struct {
			Name                     string `json:"name"`
			AdditionalPrinterColumns []struct {
				Name     string `json:"name"`
				JSONPath string `json:"jsonPath"`
				Type     string `json:"type"`
			} `json:"additionalPrinterColumns"`
			Schema struct {
				OpenAPIV3Schema crdSchema `json:"openAPIV3Schema"`
			} `json:"schema"`
		} `json:"versions"`
	} `json:"spec"`
}

// Replaces test/e2e/dependency_skip_e2e_test.go "kubectl get lynqnodes shows Skipped column":
// kubectl prints exactly the CRD's additionalPrinterColumns, so the column is checked here,
// together with the schema field its jsonPath reads (the count itself is covered by
// internal/controller TestDependencySkip_FailedDependencyAndSkipOnDependencyFailure).
func TestLynqNodeCRD_PrinterColumns(t *testing.T) {
	raw, err := os.ReadFile(generatedLynqNodeCRD)
	if err != nil {
		t.Fatalf("read generated CRD: %v", err)
	}
	var crd crdManifest
	if err := yaml.Unmarshal(raw, &crd); err != nil {
		t.Fatalf("parse generated CRD: %v", err)
	}
	if len(crd.Spec.Versions) != 1 || crd.Spec.Versions[0].Name != "v1" {
		t.Fatalf("expected a single v1 version, got %+v", crd.Spec.Versions)
	}
	version := crd.Spec.Versions[0]

	cases := []struct {
		column   string
		jsonPath string
		colType  string
	}{
		{column: "Skipped", jsonPath: ".status.skippedResources", colType: "integer"},
		{column: "Ready", jsonPath: ".status.readyResources", colType: "integer"},
		{column: "Desired", jsonPath: ".status.desiredResources", colType: "integer"},
	}

	for _, tc := range cases {
		t.Run(tc.column, func(t *testing.T) {
			found := false
			for _, col := range version.AdditionalPrinterColumns {
				if col.Name != tc.column {
					continue
				}
				found = true
				if col.JSONPath != tc.jsonPath {
					t.Errorf("column %s: jsonPath = %q, want %q", tc.column, col.JSONPath, tc.jsonPath)
				}
				if col.Type != tc.colType {
					t.Errorf("column %s: type = %q, want %q", tc.column, col.Type, tc.colType)
				}
			}
			if !found {
				t.Fatalf("CRD has no printer column %q; regenerate with `make manifests`", tc.column)
			}

			// The jsonPath must name a field the schema actually has, or the column is blank.
			schema := version.Schema.OpenAPIV3Schema
			for _, segment := range strings.Split(strings.TrimPrefix(tc.jsonPath, "."), ".") {
				next, ok := schema.Properties[segment]
				if !ok {
					t.Fatalf("schema has no field %q on the path %s", segment, tc.jsonPath)
				}
				schema = next
			}
			if schema.Type != tc.colType {
				t.Errorf("schema type at %s = %q, want %q", tc.jsonPath, schema.Type, tc.colType)
			}
		})
	}
}
