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

package query

import (
	"testing"

	"github.com/stretchr/testify/assert"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/render"
)

func str(s string) *string { return &s }

func TestPlanSQL(t *testing.T) {
	tests := []struct {
		name string
		m    Mappings
		want string
	}{
		{
			name: "required columns only",
			m:    Mappings{Table: "nodes", UID: "id", Activate: "active"},
			want: "SELECT `id`, `active` FROM `nodes`",
		},
		{
			name: "hostOrUrl between uid and activate",
			m:    Mappings{Table: "nodes", UID: "id", HostOrURL: "url", Activate: "active"},
			want: "SELECT `id`, `url`, `active` FROM `nodes`",
		},
		{
			name: "extra columns sorted by variable name, not column name",
			m:    Mappings{Table: "nodes", UID: "id", Activate: "active", Extra: map[string]string{"region": "a_region", "plan": "z_plan"}},
			want: "SELECT `id`, `active`, `z_plan`, `a_region` FROM `nodes`",
		},
		{
			name: "special characters stay inside backticks",
			m:    Mappings{Table: "t", UID: "user.id", Activate: "node`active"},
			want: "SELECT `user.id`, `node``active` FROM `t`",
		},
		{
			name: "database-qualified table",
			m:    Mappings{Table: "db.nodes", UID: "id", Activate: "active"},
			want: "SELECT `id`, `active` FROM `db`.`nodes`",
		},
		{
			name: "spaces and keywords stay inside the table identifier",
			m:    Mappings{Table: "nodes` UNION archive", UID: "id", Activate: "active"},
			want: "SELECT `id`, `active` FROM `nodes`` UNION archive`",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, NewPlan(tt.m).SQL())
		})
	}
}

func TestPlanRow(t *testing.T) {
	m := Mappings{Table: "nodes", UID: "id", HostOrURL: "url", Activate: "active", Extra: map[string]string{"plan": "p", "image": "img"}}
	p := NewPlan(m)
	assert.Equal(t, []string{"id", "url", "active", "img", "p"}, p.Columns())

	t.Run("values in column order", func(t *testing.T) {
		got := p.Row([]*string{str("acme"), str("https://acme"), str("1"), str("nginx"), str("pro")})
		assert.Equal(t, render.Row{UID: "acme", HostOrURL: "https://acme", Activate: "1", Extra: map[string]string{"image": "nginx", "plan": "pro"}}, got)
	})
	t.Run("NULL and missing values read as empty", func(t *testing.T) {
		got := p.Row([]*string{str("acme"), nil, str("1")})
		assert.Equal(t, render.Row{UID: "acme", Activate: "1", Extra: map[string]string{"image": "", "plan": ""}}, got)
	})
	t.Run("without hostOrUrl the activate value is second", func(t *testing.T) {
		p := NewPlan(Mappings{Table: "nodes", UID: "id", Activate: "active"})
		assert.Equal(t, render.Row{UID: "a", Activate: "0", Extra: map[string]string{}}, p.Row([]*string{str("a"), str("0")}))
	})
}

func TestForHub(t *testing.T) {
	hub := &lynqv1.LynqHub{Spec: lynqv1.LynqHubSpec{
		Source:             lynqv1.DataSource{MySQL: &lynqv1.MySQLSource{Table: "customers"}},
		ValueMappings:      lynqv1.ValueMappings{UID: "id", Activate: "active"},
		ExtraValueMappings: map[string]string{"plan": "plan"},
	}}
	assert.Equal(t, Mappings{Table: "customers", UID: "id", Activate: "active", Extra: map[string]string{"plan": "plan"}}, ForHub(hub))
	assert.Equal(t, "", ForHub(&lynqv1.LynqHub{}).Table, "a hub without a MySQL source has no table")
}

func TestQuotedSQLPreservesSchemaAndColumnIdentity(t *testing.T) {
	plan := NewPlan(Mappings{
		Table: "Node.Feed", UID: `customer"id`, Activate: "select",
		Extra: map[string]string{"plan": "Plan"},
	})
	assert.Equal(t, `SELECT src."customer""id", src."select", src."Plan" FROM "Private"."Node.Feed" AS src`, plan.QuotedSQL("Private"))
}
