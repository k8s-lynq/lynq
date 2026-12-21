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

// Command lynq is the Lynq command-line tool. `lynq render` shows what Lynq would create for a
// LynqHub's rows and its LynqForms, without a cluster or a database, using the same rendering
// code as the controllers (internal/render).
package main

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"sigs.k8s.io/yaml"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/render"
)

const usage = `Usage: lynq render --hub hub.yaml -f form.yaml [-f form2.yaml] --rows rows.csv [flags]

Prints the objects Lynq would apply for every active row, in apply order.

Rows are a CSV file with a header row, or a JSON array of objects, keyed by column name. The
hub's valueMappings and extraValueMappings map columns to template variables, as they do
against the database.

Flags:
`

type multiFlag []string

func (m *multiFlag) String() string     { return strings.Join(*m, ",") }
func (m *multiFlag) Set(v string) error { *m = append(*m, v); return nil }

func main() {
	if len(os.Args) < 2 || os.Args[1] != "render" {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	if err := runRender(os.Args[2:], os.Stdout, os.Stderr); err != nil {
		fmt.Fprintln(os.Stderr, "lynq render:", err)
		os.Exit(1)
	}
}

func runRender(args []string, out, stderr io.Writer) error {
	fs := flag.NewFlagSet("render", flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.Usage = func() { _, _ = fmt.Fprint(fs.Output(), usage); fs.PrintDefaults() }
	var forms multiFlag
	hubPath := fs.String("hub", "", "LynqHub manifest (required)")
	fs.Var(&forms, "f", "LynqForm manifest (repeatable, required)")
	rowsPath := fs.String("rows", "", "rows as .csv or .json (required)")
	namespace := fs.String("namespace", "default", "namespace of the LynqHub, used when the manifest sets none")
	output := fs.String("o", "yaml", "output: yaml (objects) or json (full result, including errors and levels)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *hubPath == "" || len(forms) == 0 || *rowsPath == "" {
		fs.Usage()
		return errors.New("--hub, -f and --rows are required")
	}

	var hub lynqv1.LynqHub
	if err := readManifest(*hubPath, &hub); err != nil {
		return err
	}
	if hub.Namespace == "" {
		hub.Namespace = *namespace
	}
	lynqForms := make([]*lynqv1.LynqForm, 0, len(forms))
	for _, p := range forms {
		var f lynqv1.LynqForm
		if err := readManifest(p, &f); err != nil {
			return err
		}
		if f.Namespace != "" && f.Namespace != hub.Namespace {
			_, _ = fmt.Fprintf(stderr, "lynq render: ignoring LynqForm %s/%s outside LynqHub namespace %q\n",
				f.Namespace, f.Name, hub.Namespace)
			continue
		}
		lynqForms = append(lynqForms, &f)
	}
	records, err := readRows(*rowsPath)
	if err != nil {
		return err
	}

	result := render.Hub(&hub, lynqForms, records)
	for _, skipped := range result.Skipped {
		_, _ = fmt.Fprintf(fs.Output(), "lynq render: skipped %s\n", skipped)
	}
	switch *output {
	case "json":
		enc := json.NewEncoder(out)
		enc.SetIndent("", "  ")
		return enc.Encode(result)
	case "yaml":
		return writeYAML(out, result)
	default:
		return fmt.Errorf("unknown output %q (yaml or json)", *output)
	}
}

func readManifest(path string, into any) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if err := yaml.UnmarshalStrict(b, into); err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	return nil
}

func readRows(path string) ([]map[string]string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()

	if strings.EqualFold(filepath.Ext(path), ".json") {
		var raw []map[string]any
		dec := json.NewDecoder(f)
		dec.UseNumber()
		if err := dec.Decode(&raw); err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		records := make([]map[string]string, 0, len(raw))
		for _, r := range raw {
			rec := map[string]string{}
			for k, v := range r {
				switch t := v.(type) {
				case nil:
					rec[k] = ""
				case bool: // as MySQL returns a BOOLEAN column
					rec[k] = map[bool]string{true: "1", false: "0"}[t]
				case string:
					rec[k] = t
				default:
					rec[k] = fmt.Sprint(t)
				}
			}
			records = append(records, rec)
		}
		return records, nil
	}

	r := csv.NewReader(f)
	rows, err := r.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("%s: no header row", path)
	}
	header := rows[0]
	records := make([]map[string]string, 0, len(rows)-1)
	for _, row := range rows[1:] {
		rec := map[string]string{}
		for i, col := range header {
			if i < len(row) {
				rec[col] = row[i]
			}
		}
		records = append(records, rec)
	}
	return records, nil
}

func writeYAML(out io.Writer, result render.Result) error {
	var buf strings.Builder
	failed := false
	for _, n := range result.Nodes {
		if n.Error != "" {
			fmt.Fprintf(&buf, "# LynqNode %s: %s\n---\n", n.Name, n.Error)
			failed = true
			continue
		}
		for _, o := range n.Objects {
			if o.Error != "" {
				fmt.Fprintf(&buf, "# LynqNode %s, resource %s: %s\n---\n", n.Name, o.ID, o.Error)
				failed = true
				continue
			}
			if o.SkippedFor != "" {
				fmt.Fprintf(&buf, "# LynqNode %s, resource %s: skipped, dependency %s failed (skipOnDependencyFailure)\n---\n",
					n.Name, o.ID, o.SkippedFor)
				failed = true
				continue
			}
			b, err := yaml.Marshal(o.Manifest)
			if err != nil {
				return err
			}
			fmt.Fprintf(&buf, "# LynqNode %s, resource %s\n%s---\n", n.Name, o.ID, b)
		}
	}
	for _, uid := range result.Inactive {
		fmt.Fprintf(&buf, "# row %s is inactive: no LynqNode\n", uid)
	}
	for _, skipped := range result.Skipped {
		// Escape line breaks and other control characters in the input UID.
		uid := strconv.QuoteToGraphic(skipped.UID)
		fmt.Fprintf(&buf, "# row %s: skipped (%s)\n", uid[1:len(uid)-1], skipped.Reason)
	}
	if _, err := io.WriteString(out, buf.String()); err != nil {
		return err
	}
	if len(result.Skipped) > 0 {
		return errors.New("some rows or row-form pairs were skipped (see the comments above)")
	}
	if failed {
		return errors.New("some resources failed to render (see the comments above)")
	}
	return nil
}
