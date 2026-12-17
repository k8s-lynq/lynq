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

// Package query is how a SQL datasource adapter reads a LynqHub's rows: the SELECT it runs and
// how each result row maps to a render.Row. It has no database driver, so the same code runs in
// the MySQL adapter and, compiled to WebAssembly, against the website playground's in-browser
// table. Keep it that way: a driver import here would pull it into the WebAssembly build.
package query

import (
	"sort"
	"strings"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/render"
)

// Mappings say which table to read and which columns hold a row's values.
type Mappings struct {
	Table string
	UID   string
	// HostOrURL is deprecated since v1.1.11 and will be removed in v1.4.0; empty means not read.
	HostOrURL string
	Activate  string
	// Extra maps template variable → column.
	Extra map[string]string
}

// ForHub returns a LynqHub's mappings: its MySQL table, valueMappings and extraValueMappings.
func ForHub(hub *lynqv1.LynqHub) Mappings {
	m := Mappings{
		UID:       hub.Spec.ValueMappings.UID,
		HostOrURL: hub.Spec.ValueMappings.HostOrURL,
		Activate:  hub.Spec.ValueMappings.Activate,
		Extra:     hub.Spec.ExtraValueMappings,
	}
	if hub.Spec.Source.PostgreSQL != nil {
		m.Table = hub.Spec.Source.PostgreSQL.Table
	} else if hub.Spec.Source.SQLite != nil {
		m.Table = hub.Spec.Source.SQLite.Table
	} else if hub.Spec.Source.MySQL != nil {
		m.Table = hub.Spec.Source.MySQL.Table
	}
	return m
}

// Plan is the query for one set of mappings and the order of its result columns.
type Plan struct {
	mappings  Mappings
	columns   []string
	extraKeys []string
}

// NewPlan orders the columns: uid, hostOrUrl (when mapped), activate, then the extra columns
// sorted by variable name, so the query text is stable from one sync to the next.
func NewPlan(m Mappings) Plan {
	p := Plan{mappings: m, columns: []string{m.UID}}
	if m.HostOrURL != "" {
		p.columns = append(p.columns, m.HostOrURL)
	}
	p.columns = append(p.columns, m.Activate)
	for key := range m.Extra {
		p.extraKeys = append(p.extraKeys, key)
	}
	sort.Strings(p.extraKeys)
	for _, key := range p.extraKeys {
		p.columns = append(p.columns, m.Extra[key])
	}
	return p
}

// Columns are the selected columns, in result order.
func (p Plan) Columns() []string { return p.columns }

// SQL quotes MySQL identifiers, preserving an optional database qualifier on the table.
func (p Plan) SQL() string {
	quote := func(s string) string { return "`" + strings.ReplaceAll(s, "`", "``") + "`" }
	quoted := make([]string, len(p.columns))
	for i, c := range p.columns {
		quoted[i] = quote(c)
	}
	relation := quote(p.mappings.Table)
	if database, table, qualified := strings.Cut(p.mappings.Table, "."); qualified {
		relation = quote(database) + "." + quote(table)
	}
	return "SELECT " + strings.Join(quoted, ", ") + " FROM " + relation
}

// QuotedSQL selects qualified columns so SQLite rejects unknown column names even
// when built with double-quoted string literal compatibility enabled.
func (p Plan) QuotedSQL(schema string) string {
	quote := func(s string) string { return `"` + strings.ReplaceAll(s, `"`, `""`) + `"` }
	relation := quote(p.mappings.Table)
	if schema != "" {
		relation = quote(schema) + "." + relation
	}
	columns := make([]string, len(p.columns))
	for i, column := range p.columns {
		columns[i] = "src." + quote(column)
	}
	return "SELECT " + strings.Join(columns, ", ") + " FROM " + relation + " AS src"
}

// Row maps one result row, its values in Columns() order. A nil value (SQL NULL) reads as "",
// as does a missing one.
func (p Plan) Row(values []*string) render.Row {
	at := func(i int) string {
		if i < len(values) && values[i] != nil {
			return *values[i]
		}
		return ""
	}
	row := render.Row{UID: at(0), Extra: make(map[string]string, len(p.extraKeys))}
	i := 1
	if p.mappings.HostOrURL != "" {
		row.HostOrURL = at(i)
		i++
	}
	row.Activate = at(i)
	i++
	for k, key := range p.extraKeys {
		row.Extra[key] = at(i + k)
	}
	return row
}
