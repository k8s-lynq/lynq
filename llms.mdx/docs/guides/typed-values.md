# Template Type Conversion (/docs/guides/typed-values)

&lt;Badge type="tip" text="^1.1.15" />

The `int`, `float` and `bool` template functions render a quoted template expression as an integer, a float or a boolean in the applied resource.

<Callout type="info" title="Related pages">
- [Templates Overview](/docs/guides/templates): quick start
- [Template Syntax Reference](/docs/guides/template-functions): variables and functions
</Callout>

## The YAML Quoting Problem [#the-yaml-quoting-problem]

In a LynqForm written in YAML, template expressions must be quoted, or the YAML parser rejects them:

```yaml
# INVALID YAML — parser error
containerPort: {{ .appPort }}

# Valid YAML — must quote template expressions
containerPort: "{{ .appPort }}"
```

The quotes make the YAML valid, but the rendered value is then a string. The Kubernetes API rejects a string in a numeric or boolean field:

```yaml
# After rendering without type functions
containerPort: "8080"  # Kubernetes rejects — expected integer
replicas: "3"          # Kubernetes rejects — expected integer
enabled: "true"        # Kubernetes rejects — expected boolean

# What Kubernetes expects
containerPort: 8080    # integer
replicas: 3            # integer
enabled: true          # boolean
```

---

## Type Conversion Functions [#type-conversion-functions]

### `int(value)` [#intvalue]

Converts to an integer:

```yaml
replicas: "{{ .maxReplicas | int }}"                   # "3" → 3
containerPort: "{{ .appPort | int }}"                  # "8080" → 8080
replicas: "{{ index . \"replicas\" | default \"2\" | int }}"  # default when the column is unmapped or empty
value: "{{ .cpuCount | int }}"                         # 2.8 → 2 (truncates)
```

Conversion rules:

- String `"123"` → `123`
- Float `2.8` → `2` (truncated)
- An integer is returned as it is.
- Input that does not parse → `0`

### `float(value)` [#floatvalue]

Converts to a float64:

```yaml
resources:
  limits:
    cpu: "{{ .cpuLimit | float }}"              # "1.5" → 1.5
targetCPUUtilization: "{{ .threshold | float }}" # "75.5" → 75.5
```

Conversion rules:

- String `"1.5"` → `1.5`
- Int `2` → `2.0`
- A float is returned as it is.
- Input that does not parse → `0.0`

### `bool(value)` [#boolvalue]

Converts to a boolean:

```yaml
enabled: "{{ .featureEnabled | bool }}"                     # "true" → true
readOnly: "{{ .isReadOnly | bool }}"                        # "false" → false
automountServiceAccountToken: "{{ .autoMount | bool }}"    # 1 → true, 0 → false
```

These values become `true`:

- Strings, in any letter case: `"true"`, `"1"`, `"yes"`, `"on"`, `"t"`, `"y"`
- Numbers: any non-zero number (`1`, `42`, `-5`)
- Boolean: `true`

Everything else becomes `false`, including `"false"`, `"0"`, `"no"`, `"n"`, the empty string, `0` and `false`.

---

## When to Use Type Conversion [#when-to-use-type-conversion]

<Callout type="info" title="Use type conversion for">
- **Integers**: `replicas`, `containerPort`, `targetPort`, `minReplicas`, `maxReplicas`
- **Floats**: `cpu` resource limits/requests, `targetCPUUtilizationPercentage`
- **Booleans**: `automountServiceAccountToken`, `readOnlyRootFilesystem`, `privileged`
</Callout>

<Callout type="info" title="Don't use type conversion for">
- Environment variable values: always strings in containers
- Labels and annotations: always strings
- Command arguments: always strings
- ConfigMap and Secret data values: always strings
- Image tags: always strings, even when they look numeric (`"1.2.3"`)
</Callout>

---

## Complete Example [#complete-example]

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: typed-app
spec:
  hubId: production-db
  deployments:
    - id: app
      nameTemplate: "{{ .uid }}-api"
      spec:
        apiVersion: apps/v1
        kind: Deployment
        spec:
          replicas: "{{ .maxReplicas | default \"2\" | int }}"
          template:
            spec:
              automountServiceAccountToken: "{{ .mountToken | bool }}"
              containers:
                - name: app
                  image: "{{ .image }}"
                  ports:
                    - containerPort: "{{ .appPort | int }}"
                      protocol: TCP
                  env:
                    # String fields — no conversion needed
                    - name: APP_ENV
                      value: "{{ .environment }}"
                    - name: NODE_ID
                      value: "{{ .uid }}"
                    # Integer env var — keep as string (env values are always strings)
                    - name: MAX_CONNECTIONS
                      value: "{{ .maxConns }}"
                  resources:
                    limits:
                      cpu: "{{ .cpuLimit | float }}"
                      memory: "{{ .memoryLimit }}Mi"
                    requests:
                      cpu: "{{ .cpuRequest | float }}"
                      memory: "{{ .memoryRequest }}Mi"
```

---

## How It Works [#how-it-works]

Go templates render to strings, so the `int`, `float` and `bool` functions carry the type in a marker inside the string:

1. The template function wraps the result:
   ```go
   int("42") → "__LYNQ_TYPE_INT__42"  // internal representation
   ```

2. The Go template engine treats the marker as part of a string, so it survives rendering.

3. `render.Unstructured` passes each rendered string to `template.ParseTypedValue`, which strips a leading marker and restores the native type. In labels, annotations, `matchLabels`, `nodeSelector` and ConfigMap or Secret data (`render.KeepString`), the marker is stripped and the value stays a string:
   ```go
   template.ParseTypedValue("__LYNQ_TYPE_INT__42") → int64(42)
   ```

4. Kubernetes receives a typed value:
   ```yaml
   containerPort: 42  # pure integer, no quotes
   ```

<details>
<summary>Why not use Sprig's `atoi`?</summary>

Go's `text/template` engine returns the rendered result as a string, whatever type a function returns. Sprig's `atoi` returns an integer during template execution, but the output is still a string.

The marker keeps the type through rendering, so the value can be converted back after it.

</details>

## See Also [#see-also]

- [Template Syntax Reference](/docs/guides/template-functions): all variables and functions
- [Debugging & Migration](/docs/guides/debug-templates): type-related error messages and fixes