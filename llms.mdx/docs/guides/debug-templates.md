# Template Debugging & Migration (/docs/guides/debug-templates)

Debug a template by checking what the LynqNode stores, what the operator logs and which events it records. The error messages below each have a fix, and the last section migrates templates off the deprecated `.hostOrUrl` and `.host` variables.

<Callout type="info" title="Related pages">
- [Templates](/docs/guides/templates): quick start
- [Template Syntax Reference](/docs/guides/template-functions): variables and functions
- [Type Conversion](/docs/guides/typed-values): `int`, `float`, `bool`
</Callout>

---

## Debugging Templates [#debugging-templates]

### Method 1: Check Rendered Values in an Existing LynqNode [#method-1-check-rendered-values-in-an-existing-lynqnode]

The LynqNode CR stores each resource with its name, target namespace, labels and annotations already rendered. The resource `spec` is stored as written in the LynqForm; the LynqNode controller renders it when it applies the resource. To see a rendered spec value, read the applied object:

```bash
# View a stored resource: nameTemplate, labelsTemplate and annotationsTemplate are rendered
kubectl get lynqnode acme-corp-customer-web-app -n lynq-system \
    -o jsonpath='{.spec.deployments[0]}' | jq .

# The stored spec still holds the template text
kubectl get lynqnode acme-corp-customer-web-app -n lynq-system \
    -o jsonpath='{.spec.deployments[0].spec.spec.replicas}'
# Output: {{ .maxReplicas | int }}

# The applied Deployment holds the rendered value
kubectl get deployment acme-corp-web -n lynq-system \
    -o jsonpath='{.spec.replicas}'
# Output: 3
```

### Method 2: Watch Operator Logs [#method-2-watch-operator-logs]

The operator logs in JSON. A spec that fails to render logs `Failed to render resource` with the LynqNode, the resource `id` and the template error:

<Captured name="ts-11-log-render-error" />

A reconcile that applied changes logs `Reconciliation completed with changes` with its counts:

<Captured name="ts-12-log-reconciled" />

To follow both as they happen:

```bash
kubectl logs -n lynq-system deployment/lynq-controller-manager -f \
    | grep -E "Failed to render resource|Reconciliation completed"
```

A LynqForm the LynqHub cannot render for a row logs `Failed to render template resources` with the row's `node`.

### Method 3: Check LynqNode Events [#method-3-check-lynqnode-events]

A spec that fails to render is a `TemplateRenderError` event on the LynqNode. Here the LynqForm uses `.tier`, which the hub does not map (`examples/troubleshooting/lynqform-typo.yaml`), and the Service that depends on the Deployment is skipped:

<CapturedEvents name="ts-04-events-typo" />

`TemplateRenderError` is a spec that failed at apply time. A name, label or annotation template that fails is reported earlier, on the LynqHub, as `TemplateRenderFailed`.

[`lynq render`](/docs/reference/cli) renders a LynqForm against rows from a CSV or JSON file with the same code as the controllers, so it uses the same functions and fails on the same missing variables:

```bash
lynq render --hub hub.yaml -f form.yaml --rows rows.csv
```

It prints each object it would apply. A resource that fails to render is printed as a `# LynqNode ..., resource ...: <error>` comment, and the command exits with status 1.

`lynq render` does not render [lifecycle hook](/docs/concepts/lifecycle-hooks) Jobs: they are rendered when they run. A hook template error fails that hook without creating a Job. Lynq emits a `HookFailed` event that says the hook could not be rendered, and records the run with result `render-error` in `lynqnode_hook_runs_total`. Under `failurePolicy: Fail`, an apply hook then marks the node `Degraded` (`HookFailed`), and a delete hook is retried with backoff until you fix the template or skip the hooks.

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

- The function does not exist. Check the [Sprig docs](https://masterminds.github.io/sprig/) or [custom functions](/docs/guides/template-functions#built-in-custom-functions).
- Lynq removed `env`, `expandenv` and `getHostByName`. Replace calls to these functions with values supplied by the datasource or with other supported template expressions.

**`invalid targetNamespace`**

- Check whether the rendered `targetNamespace` contains `{{`. Lynq uses row values as data and never evaluates them as templates. Fix the LynqForm or the mapped row value so it produces a namespace.
- If an older LynqNode stores a namespace template that differs from the current LynqForm, the resource fails to render until Lynq applies the LynqForm update to that LynqNode. The update can wait for `maxSkew`.

---

**`map has no entry for key "missingVar"`**

- The template reads a variable that is not defined. Map the column in `extraValueMappings`. The engine runs with `missingkey=error`, so `.missingVar | default "x"` fails before `default` runs; read an optional variable with `index . "missingVar" | default "x"`.

```yaml
# Fix: read the optional variable with index, then default it
value: "{{ index . \"optionalField\" | default \"default-value\" }}"
```

---

**`yaml: invalid map key: map[interface {}]interface {}{".uid":interface {}(nil)}`**

- A template expression is not quoted.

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

- A boolean field received a string.

```yaml
automountServiceAccountToken: "{{ .autoMount | bool }}"
readOnlyRootFilesystem: "{{ .readOnly | bool }}"
```

---

## Migration from `.hostOrUrl`/`.host` [#migration-from-hostorurlhost]

<Callout type="error" title="Scheduled for removal in v1.4.0">
The `.hostOrUrl` and `.host` variables are deprecated since v1.1.11 and scheduled for removal in v1.4.0.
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

- [Resource Lifecycle](/docs/concepts/lifecycle): adding, changing and removing resources in a template, and re-adopting orphans
- [Policies](/docs/concepts/policies): `deletionPolicy`, `creationPolicy`, `conflictPolicy`
- [Template Syntax Reference](/docs/guides/template-functions): variables and functions
- [Type Conversion](/docs/guides/typed-values): `int`, `float`, `bool`