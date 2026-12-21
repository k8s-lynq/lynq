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

package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/k8s-lynq/lynq/internal/render"
)

func TestRenderJSONRowsKeepNumericUIDsAndReportSkippedRows(t *testing.T) {
	rows := filepath.Join(t.TempDir(), "rows.json")
	longUID := strings.Repeat("a", 62)
	input := `[
		{"id":1000000,"active":true},
		{"id":9007199254740993,"active":1},
		{"id":"Upper","active":1},
		{"id":"dup","active":1},
		{"id":"dup","active":true},
		{"id":"` + longUID + `","active":1}
	]`
	require.NoError(t, os.WriteFile(rows, []byte(input), 0600))
	const example = "../../examples/customer-web/"
	var out, stderr bytes.Buffer

	err := runRender([]string{
		"--hub", example + "lynqhub.yaml", "-f", example + "lynqform.yaml", "--rows", rows, "-o", "json",
	}, &out, &stderr)

	require.NoError(t, err)
	var result render.Result
	require.NoError(t, json.Unmarshal(out.Bytes(), &result))
	require.Len(t, result.Nodes, 2)
	require.Equal(t, "1000000-web", result.Nodes[0].Name)
	require.Equal(t, "9007199254740993-web", result.Nodes[1].Name)
	require.Len(t, result.Skipped, 3)
	for _, skipped := range result.Skipped {
		require.Contains(t, stderr.String(), "lynq render: skipped "+skipped.String())
	}
}

func TestRenderYAMLPrintsObjectsAndSkippedRowsBeforeFailing(t *testing.T) {
	rows := filepath.Join(t.TempDir(), "rows.json")
	require.NoError(t, os.WriteFile(rows, []byte(`[
		{"id":"acme","active":true,"image":"nginx","plan":"standard"},
		{"id":"Upper","active":true},
		{"id":"line\nbreak","active":true}
	]`), 0600))
	const example = "../../examples/customer-web/"
	var out, stderr bytes.Buffer

	err := runRender([]string{
		"--hub", example + "lynqhub.yaml", "-f", example + "lynqform.yaml", "--rows", rows, "-o", "yaml",
	}, &out, &stderr)

	require.ErrorContains(t, err, "some rows or row-form pairs were skipped")
	require.Contains(t, out.String(), "kind: Deployment\n")
	const reason = "UID must be a lowercase DNS subdomain of at most 63 characters"
	require.Contains(t, out.String(), "# row Upper: skipped ("+reason+")\n")
	require.Contains(t, out.String(), `# row line\nbreak: skipped (`+reason+")\n")
}

func TestRenderUsesFormsInHubNamespace(t *testing.T) {
	dir := t.TempDir()
	hub := filepath.Join(dir, "hub.yaml")
	rows := filepath.Join(dir, "rows.json")
	other := filepath.Join(dir, "other.yaml")
	same := filepath.Join(dir, "same.yaml")
	require.NoError(t, os.WriteFile(hub, []byte("metadata: {name: customers, namespace: ns-a}\nspec: {valueMappings: {uid: id, activate: active}}\n"), 0600))
	require.NoError(t, os.WriteFile(rows, []byte(`[{"id":"acme","active":true}]`), 0600))
	require.NoError(t, os.WriteFile(other, []byte("metadata: {name: web, namespace: ns-b}\nspec: {hubId: customers}\n"), 0600))
	require.NoError(t, os.WriteFile(same, []byte("metadata: {name: worker, namespace: ns-a}\nspec: {hubId: customers}\n"), 0600))
	var out, stderr bytes.Buffer

	err := runRender([]string{
		"--hub", hub, "--namespace", "ns-b", "-f", "../../examples/customer-web/lynqform.yaml",
		"-f", other, "-f", same, "--rows", rows, "-o", "json",
	}, &out, &stderr)

	require.NoError(t, err)
	var result render.Result
	require.NoError(t, json.Unmarshal(out.Bytes(), &result))
	require.Empty(t, result.Skipped)
	require.Len(t, result.Nodes, 2)
	require.Equal(t, "acme-web", result.Nodes[0].Name)
	require.Equal(t, "acme-worker", result.Nodes[1].Name)
	require.Contains(t, stderr.String(), `ignoring LynqForm ns-b/web outside LynqHub namespace "ns-a"`)
}
