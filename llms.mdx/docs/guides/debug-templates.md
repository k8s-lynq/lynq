# Template Debugging & Migration (/docs/guides/debug-templates)

How to debug template rendering issues, interpret common errors, and evolve templates safely over time.

<Callout type="info" title="Related pages">
- [Templates Overview](/docs/guides/templates) — Quick start
- [Template Syntax Reference](/docs/guides/template-functions) — Variables and functions
- [Type Conversion](/docs/guides/typed-values) — `int`, `float`, `bool`
</Callout>

---

## Debugging Templates [#debugging-templates]

### Method 1: Check Rendered Values in an Existing LynqNode [#method-1-check-rendered-values-in-an-existing-lynqnode]

The LynqNode CR stores the fully-rendered spec — templates are already evaluated:

```bash
# View the rendered deployment spec
kubectl get lynqnode acme-corp-customer-web-app -n lynq-system \
    -o jsonpath='{.spec.deployments[0]}' | jq .

# Check a specific field
kubectl get lynqnode acme-corp-customer-web-app -n lynq-system \
    -o jsonpath='{.spec.deployments[0].spec.replicas}'
# Output: 3  (integer, not "3")
```

### Method 2: Watch Operator Logs [#method-2-watch-operator-logs]

```bash
kubectl logs -n lynq-system deployment/lynq-controller-manager -f \
    | grep -E "(render|template|error)"

# Successful rendering
# INFO  controller.lynqnode  Rendered template successfully  {"lynqnode": "acme-corp-customer-web-app", "resources": 3}

# Template error
# ERROR controller.lynqnode  Template rendering failed  {"error": "function \"unknownFunc\" not defined"}
```

### Method 3: Check LynqNode Events [#method-3-check-lynqnode-events]

```bash
kubectl describe lynqnode acme-corp-customer-web-app -n lynq-system
# Events:
#   Normal  TemplateRendered  5m  Successfully rendered 3 resources
#   Normal  ResourceApplied   5m  Applied Deployment/acme-corp-web
#   Normal  Ready             5m  All resources are ready
```

### Method 4: Simulate Rendering Locally [#method-4-simulate-rendering-locally]

For quick iteration before deploying:

```go
// test_template.go
package main

import (
    "os"
    "text/template"
    "github.com/Masterminds/sprig/v3"
)

func main() {
    tmpl := `{{ .uid }}-{{ .planType | default "basic" }}`
    t := template.Must(template.New("test").Funcs(sprig.TxtFuncMap()).Parse(tmpl))
    t.Execute(os.Stdout, map[string]string{
        "uid":      "acme-corp",
        "planType": "enterprise",
    })
    // Output: acme-corp-enterprise
}
```

---

## Debugging Decision Tree [#debugging-decision-tree]

```
Template not working?
│
├─ YAML parse error?
│  └─ Are template expressions quoted? → "{{ .value }}"
│
├─ Function not defined?
│  └─ Check Sprig docs or custom functions (toHost, sha1sum, etc.)
│
├─ Variable not found?
│  └─ Is it in valueMappings or extraValueMappings?
│
├─ Type error (string vs int/bool)?
│  └─ Use int/float/bool for Kubernetes fields → see Type Conversion
│
├─ Resource not created?
│  └─ Check LynqNode events and operator logs
│
└─ Resource in wrong state?
   └─ Are dependencies satisfied? Are policies correct?
```

---

## Common Errors [#common-errors]

**`function "unknownFunc" not defined`**

- Using a function that doesn't exist. Check [Sprig docs](https://masterminds.github.io/sprig/) or [custom functions](/docs/guides/template-functions#built-in-custom-functions).

---

**`map has no entry for key "missingVar"`**

- Referencing a variable that isn't defined. Add a `default` or check `extraValueMappings`.

```yaml
# Fix: provide a default
value: "{{ .optionalField | default \"default-value\" }}"
```

---

**`yaml: line N: mapping values are not allowed in this context`**

- Missing quotes around a template expression.

```yaml
# Wrong
value: {{ .uid }}

# Correct
value: "{{ .uid }}"
```

---

**`spec.replicas in body must be of type integer`**

- Kubernetes received a string where it expected an integer.

```yaml
# Wrong
replicas: "{{ .maxReplicas }}"       # renders as string "3"

# Correct
replicas: "{{ .maxReplicas | int }}" # renders as integer 3
```

---

**`cannot unmarshal string into Go struct field ... of type bool`**

- Boolean field received a string value.

```yaml
automountServiceAccountToken: "{{ .autoMount | bool }}"
readOnlyRootFilesystem: "{{ .readOnly | bool }}"
```

---

## Migration from `.hostOrUrl`/`.host` [#migration-from-hostorurlhost]

<Callout type="error" title="Scheduled for removal in v1.3.0">
`.hostOrUrl` and `.host` variables are deprecated since v1.1.11 and **scheduled for removal in v1.3.0**.
</Callout>

**Before (deprecated):**

```yaml
# In LynqHub
spec:
  valueMappings:
    uid: node_id
    hostOrUrl: domain_url   # deprecated
    activate: is_active

# In LynqForm
env:
  - name: HOST
    value: "{{ .host }}"    # deprecated
```

**After (v1.1.11+):**

```yaml
# In LynqHub
spec:
  valueMappings:
    uid: node_id
    activate: is_active
  extraValueMappings:
    domainUrl: domain_url   # map column to custom variable

# In LynqForm
env:
  - name: HOST
    value: "{{ .domainUrl | toHost }}"  # use toHost() function
```

---

## See Also [#see-also]

- [Resource Lifecycle](/docs/concepts/lifecycle) — Template evolution: adding, modifying, removing resources, and re-adopting orphans.
- [Policies](/docs/concepts/policies) — `deletionPolicy`, `creationPolicy`, `conflictPolicy`
- [Template Syntax Reference](/docs/guides/template-functions) — Variables and functions
- [Type Conversion](/docs/guides/typed-values) — `int`, `float`, `bool`