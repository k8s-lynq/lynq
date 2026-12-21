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
