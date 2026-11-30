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
// It registers one global function:
//
//	lynqRender(request: string): string
//
// The request is JSON {"hub": "<LynqHub YAML>", "forms": ["<LynqForm YAML>", ...],
// "records": [{"column": "value"}, ...], "namespace": "ns"}. The response is JSON: the
// render.Result, or {"error": "..."} when an input cannot be parsed.
package main

import (
	"encoding/json"
	"fmt"
	"syscall/js"

	"sigs.k8s.io/yaml"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/render"
)

type request struct {
	Hub       string              `json:"hub"`
	Forms     []string            `json:"forms"`
	Records   []map[string]string `json:"records"`
	Namespace string              `json:"namespace"`
}

func renderJSON(input string) (out string) {
	defer func() {
		// A panic would kill the Go runtime and every later call; report it instead.
		if r := recover(); r != nil {
			out = errorJSON(fmt.Errorf("internal error: %v", r))
		}
	}()

	var req request
	if err := json.Unmarshal([]byte(input), &req); err != nil {
		return errorJSON(fmt.Errorf("request: %w", err))
	}
	var hub lynqv1.LynqHub
	if err := yaml.UnmarshalStrict([]byte(req.Hub), &hub); err != nil {
		return errorJSON(fmt.Errorf("LynqHub: %w", err))
	}
	if hub.Namespace == "" {
		hub.Namespace = req.Namespace
	}
	forms := make([]*lynqv1.LynqForm, 0, len(req.Forms))
	for i, src := range req.Forms {
		var f lynqv1.LynqForm
		if err := yaml.UnmarshalStrict([]byte(src), &f); err != nil {
			return errorJSON(fmt.Errorf("LynqForm %d: %w", i+1, err))
		}
		forms = append(forms, &f)
	}
	b, err := json.Marshal(render.Hub(&hub, forms, req.Records))
	if err != nil {
		return errorJSON(err)
	}
	return string(b)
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
	// Tell the page the function is ready, then keep the runtime alive for later calls.
	if ready := js.Global().Get("lynqRenderReady"); ready.Type() == js.TypeFunction {
		ready.Invoke()
	}
	select {}
}
