//go:build js && wasm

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

// Command playground-wasm is Lynq's rendering (internal/render) compiled to WebAssembly for the
// website playground. Build it with `make playground-wasm`.
//
// It registers two global functions:
//
//	lynqRender(request: string): string
//
// The request is JSON {"hub": "<LynqHub YAML>", "forms": ["<LynqForm YAML>", ...],
// "records": [{"column": "value"}, ...], "namespace": "ns"}. The response is JSON: the
// render.Result, or {"error": "..."} when an input cannot be parsed.
//
//	lynqSync(request: string): string
//
// A LynqHub sync against the page's own table: the request is lynqRender's without "records".
// It builds the query the MySQL adapter runs (internal/datasource/query), hands it to the page's
// lynqQuery(sql: string): string — which returns JSON {"rows": [[value|null, ...], ...]}, values in
// the query's column order, or {"error": "..."} — maps the rows as the adapter does and renders
// them. The response is the render.Result plus "query", the statement it ran.
package main

import (
	"encoding/json"
	"fmt"
	"syscall/js"

	"sigs.k8s.io/yaml"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/datasource/query"
	"github.com/k8s-lynq/lynq/internal/render"
)

type request struct {
	Hub       string              `json:"hub"`
	Forms     []string            `json:"forms"`
	Records   []map[string]string `json:"records"`
	Namespace string              `json:"namespace"`
}

// parse reads a request's LynqHub and LynqForms.
func parse(req request) (*lynqv1.LynqHub, []*lynqv1.LynqForm, error) {
	var hub lynqv1.LynqHub
	if err := yaml.UnmarshalStrict([]byte(req.Hub), &hub); err != nil {
		return nil, nil, fmt.Errorf("LynqHub: %w", err)
	}
	if hub.Namespace == "" {
		hub.Namespace = req.Namespace
	}
	forms := make([]*lynqv1.LynqForm, 0, len(req.Forms))
	for i, src := range req.Forms {
		var f lynqv1.LynqForm
		if err := yaml.UnmarshalStrict([]byte(src), &f); err != nil {
			return nil, nil, fmt.Errorf("LynqForm %d: %w", i+1, err)
		}
		forms = append(forms, &f)
	}
	return &hub, forms, nil
}

// call decodes a request and runs fn on it. A panic would kill the Go runtime and every later
// call, so it is reported as an error instead.
func call(input string, fn func(req request, hub *lynqv1.LynqHub, forms []*lynqv1.LynqForm) (any, error)) (out string) {
	defer func() {
		if r := recover(); r != nil {
			out = errorJSON(fmt.Errorf("internal error: %v", r))
		}
	}()
	var req request
	if err := json.Unmarshal([]byte(input), &req); err != nil {
		return errorJSON(fmt.Errorf("request: %w", err))
	}
	hub, forms, err := parse(req)
	if err != nil {
		return errorJSON(err)
	}
	res, err := fn(req, hub, forms)
	if err != nil {
		return errorJSON(err)
	}
	b, err := json.Marshal(res)
	if err != nil {
		return errorJSON(err)
	}
	return string(b)
}

func renderJSON(input string) string {
	return call(input, func(req request, hub *lynqv1.LynqHub, forms []*lynqv1.LynqForm) (any, error) {
		return render.Hub(hub, forms, req.Records), nil
	})
}

type syncResult struct {
	render.Result
	Query string `json:"query"`
}

// syncJSON reads the hub's rows the way the MySQL adapter does, from the page's table.
func syncJSON(input string) string {
	return call(input, func(_ request, hub *lynqv1.LynqHub, forms []*lynqv1.LynqForm) (any, error) {
		plan := query.NewPlan(query.ForHub(hub))
		statement := plan.SQL()
        if hub.Spec.Source.Type == lynqv1.SourceTypePostgreSQL || hub.Spec.Source.Type == lynqv1.SourceTypeSQLite {
            // The simulation executes against its own single in-browser SQLite database.
            statement = plan.QuotedSQL("")
        }
        fn := js.Global().Get("lynqQuery")
		if fn.Type() != js.TypeFunction {
			return nil, fmt.Errorf("the page has no lynqQuery function")
		}
		var answer struct {
			Rows  [][]*string `json:"rows"`
			Error string      `json:"error"`
		}
		if err := json.Unmarshal([]byte(fn.Invoke(statement).String()), &answer); err != nil {
			return nil, fmt.Errorf("lynqQuery: %w", err)
		}
		if answer.Error != "" {
			return nil, fmt.Errorf("failed to query nodes: %s", answer.Error)
		}
		rows := make([]render.Row, len(answer.Rows))
		for i, values := range answer.Rows {
			rows[i] = plan.Row(values)
		}
		return syncResult{Result: render.HubRows(hub, forms, rows), Query: statement}, nil
	})
}

func errorJSON(err error) string {
	b, _ := json.Marshal(map[string]string{"error": err.Error()})
	return string(b)
}

func main() {
	js.Global().Set("lynqRender", js.FuncOf(func(_ js.Value, args []js.Value) any {
		if len(args) != 1 {
			return errorJSON(fmt.Errorf("lynqRender takes one JSON string"))
		}
		return renderJSON(args[0].String())
	}))
	js.Global().Set("lynqSync", js.FuncOf(func(_ js.Value, args []js.Value) any {
		if len(args) != 1 {
			return errorJSON(fmt.Errorf("lynqSync takes one JSON string"))
		}
		return syncJSON(args[0].String())
	}))
	// Tell the page the function is ready, then keep the runtime alive for later calls.
	if ready := js.Global().Get("lynqRenderReady"); ready.Type() == js.TypeFunction {
		ready.Invoke()
	}
	select {}
}
