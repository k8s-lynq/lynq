# Templates (/docs/guides/templates)

LynqForm resource fields are Go `text/template` strings that Lynq renders for each row. Variables come from the LynqHub row. Templates can call the 200+ Sprig functions and a few Lynq functions.

```mermaid
flowchart LR
    Form["LynqForm<br/>+ row"]
    Names["LynqHub controller<br/>renders names"]
    Node["LynqNode"]
    Spec["LynqNode controller<br/>renders specs"]
    K8s["Resources"]

    Form --> Names --> Node --> Spec --> K8s

    class Form form
    class Names hub
    class Node,Spec node
    class K8s k8s
```

<Callout type="info" title="No new syntax">
If you know Go templates, you know the syntax. Lynq adds variables and functions, not syntax.
</Callout>

## How It Works [#how-it-works]

- Every `nameTemplate`, `spec`, `labelsTemplate` and `annotationsTemplate` field in a LynqForm is a Go `text/template` string.
- Variables come from the LynqHub row: `uid`, `activate`, and every key in `extraValueMappings`.
- The Job `spec` of each hook in `spec.hooks` is a template too. It gets every node variable plus the hook variables (`.hook.stage`, `.hook.id`, `.hook.revision`, `.deleteReason`). See [Lifecycle Hooks](/docs/concepts/lifecycle-hooks).
- The LynqHub controller renders names, target namespaces, labels and annotations into the LynqNode. The LynqNode controller renders each `spec` when it applies the resource. Row values are data, and Lynq never evaluates them as templates.
- If the rendered `targetNamespace` contains `{{`, the resource fails to render.
- Templates can call [Sprig functions](https://masterminds.github.io/sprig/) and Lynq functions such as `trunc63`, `toHost` and `sha1sum`. Lynq removed `env`, `expandenv` and `getHostByName`.

## Template Syntax [#template-syntax]

```yaml
# Variable substitution
nameTemplate: "{{ .uid }}-app"

# Pipeline (function applied to variable)
nameTemplate: "{{ .uid | trunc63 }}"

# Conditional
nameTemplate: "{{ if .region }}{{ .region }}-{{ end }}{{ .uid }}"

# Default value
nameTemplate: "{{ .uid }}-{{ .planId | default \"basic\" }}"
```

## Examples [#examples]

### Deployment with Type-Safe Fields [#deployment-with-type-safe-fields]

```yaml
deployments:
  - id: app
    nameTemplate: "{{ .uid }}-{{ .region | default \"default\" }}"
    spec:
      apiVersion: apps/v1
      kind: Deployment
      spec:
        replicas: "{{ .maxReplicas | default \"2\" | int }}"
        template:
          spec:
            automountServiceAccountToken: "{{ .autoMount | default \"true\" | bool }}"
            containers:
            - name: app
              image: "{{ .deployImage | default \"myapp:latest\" }}"
              ports:
              - containerPort: "{{ .appPort | default \"8080\" | int }}"
              env:
              - name: NODE_ID
                value: "{{ .uid }}"
              - name: REGION
                value: "{{ .region | default \"us-east-1\" }}"
              resources:
                limits:
                  cpu: "{{ .cpuLimit | default \"1.0\" | float }}"
                  memory: "{{ .memoryLimit | default \"512\" }}Mi"
```

### Dynamic Labels [#dynamic-labels]

```yaml
labelsTemplate:
  app: "{{ .uid }}"
  plan: "{{ .planId | default \"basic\" }}"
  region: "{{ .region | default \"global\" }}"
  managed-by: "lynq"
```

### Stable Short Names [#stable-short-names]

```yaml
# SHA1 hash → 8 chars → unique, stable, URL-safe
nameTemplate: "{{ .uid | sha1sum | trunc 8 }}-app"
```

### Conditional Resource Config [#conditional-resource-config]

Use `ternary` for a choice between two values. It fits on one line:

```yaml
env:
- name: DEBUG
  value: "{{ ternary \"true\" \"false\" (eq .planId \"enterprise\") }}"
- name: REPLICAS
  value: "{{ ternary \"5\" \"2\" (eq .planId \"enterprise\") }}"
```

When each tier (`enterprise`, `pro`, `basic`) gets its own limits, store the computed value in a column and map it with `extraValueMappings`. The template then reads one variable:

```yaml
# LynqHub extraValueMappings:
#   cpuLimit: cpu_limit_column  # DB stores "1000m", "500m", "200m"
env:
- name: CPU_LIMIT
  value: "{{ .cpuLimit | default \"200m\" }}"
```

## Best Practices [#best-practices]

1. **Quote template expressions**: `"{{ .uid }}"`. Without quotes, the YAML parser rejects the braces.
2. **Use `default` for a column that may be empty**: `{{ .image | default "nginx:stable" }}`. A mapped column that is `NULL` renders as an empty string, so `default` applies. A variable that is not mapped at all fails rendering before `default` runs, because the engine uses `missingkey=error`.
3. **Truncate long names**: `{{ .uid | trunc63 }}` keeps a name within the 63-character Kubernetes limit.
4. **Convert types for numeric and boolean Kubernetes fields**: `{{ .replicas | int }}`, `{{ .enabled | bool }}`.
5. **Put `default` before the type conversion**: `{{ .replicas | default "2" | int }}`.

## See Also [#see-also]

| Page | Contents |
|------|----------|
| [Syntax Reference](/docs/guides/template-functions) | Variables, custom functions, the Sprig library, longer templates |
| [Type Conversion](/docs/guides/typed-values) | `int`, `float`, `bool` for Kubernetes fields |
| [Template Debugging & Migration](/docs/guides/debug-templates) | Common errors, debugging tools |
| [Resource Lifecycle](/docs/concepts/lifecycle) | Adding, removing, and re-adopting resources at runtime |
| [Policies](/docs/concepts/policies) | `creationPolicy`, `deletionPolicy`, `conflictPolicy` |
| [Dependencies](/docs/concepts/dependencies) | Resource ordering with `dependIds` |
| [Lifecycle hooks](/docs/concepts/lifecycle-hooks) | Jobs before/after apply and delete |