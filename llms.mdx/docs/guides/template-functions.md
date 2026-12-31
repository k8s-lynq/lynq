# Template Syntax Reference (/docs/guides/template-functions)

Lynq templates are Go `text/template` with the Sprig library and a few Lynq functions. A template reads the row's mapped columns and the LynqHub and LynqForm names as variables.

<Callout type="info" title="Related pages">
- [Templates](/docs/guides/templates): quick start and best practices
- [Type Conversion](/docs/guides/typed-values): `int`, `float`, `bool` for Kubernetes fields
- [Template Debugging & Migration](/docs/guides/debug-templates): errors and template migration
</Callout>

## Available Variables [#available-variables]

### Required Variables [#required-variables]

Every template has these two:

```yaml
.uid         # Node unique identifier (from uid mapping)
.activate    # Activation status (from activate mapping)
```

### Context Variables [#context-variables]

Lynq adds the names of the LynqHub and the LynqForm:

```yaml
.hubId        # LynqHub name
.templateRef  # LynqForm name
```

### Hook variables (hook Jobs only) [#hook-variables-hook-jobs-only]

Available in the Job `spec` of a [lifecycle hook](/docs/concepts/lifecycle-hooks), on top of every variable above:

```yaml
.hook.stage     # PreApply, PostApply, PreDelete or PostDelete
.hook.id        # The hook's id
.hook.revision  # Apply hooks: the revision the hook runs for. Delete hooks: the LynqNode UID
.deleteReason   # row-deleted, deactivated, form-unlinked or manual. Empty in apply hooks
```

They are not defined in resource templates. Templates render with `missingkey=error`, so `{{ .hook.id }}` in a resource is a render error, not an empty string.

### Custom Variables [#custom-variables]

From `extraValueMappings` in LynqHub:

```yaml
spec:
  extraValueMappings:
    planId: subscription_plan
    region: deployment_region
    dbHost: database_host
```

Templates read them by the variable name:

```yaml
.planId   # Maps to subscription_plan column
.region   # Maps to deployment_region column
.dbHost   # Maps to database_host column
```

### Deprecated Variables [#deprecated-variables]

<Callout type="error" title="DEPRECATED">
These variables are deprecated since v1.1.11 and scheduled for removal in v1.4.0:

```yaml
.hostOrUrl   # Original URL/host from hub (from hostOrUrl mapping)
.host        # Auto-extracted host from .hostOrUrl
```

**Migration:** map the column in `extraValueMappings` and use the `toHost()` function instead. See [Template Debugging & Migration](/docs/guides/debug-templates#migration-from-hostorurlhost).
</Callout>

---

## Built-in Custom Functions [#built-in-custom-functions]

Every function Lynq adds to sprig. `int`, `float` and `bool` keep a value's type in the rendered manifest; see [Type Conversion](/docs/guides/typed-values).

<TemplateFunctions />

### `toHost(url)` [#tohosturl]

Extracts the host name from a URL:

```yaml
# Input: https://acme.example.com:8080/path
# Output: acme.example.com
env:
- name: HOST
  value: "{{ .domainUrl | toHost }}"  # Use with extraValueMappings
```

### `trunc63(s)` [#trunc63s]

Truncates to 63 characters for Kubernetes names, then strips trailing `-`, `.` and `_`.

```yaml
nameTemplate: "{{ printf \"%s-%s-deployment\" .uid .region | trunc63 }}"
```

### `sha1sum(s)` [#sha1sums]

Returns the SHA-1 hash of a string. A truncated hash makes a short name that stays the same for the same input:

```yaml
nameTemplate: "app-{{ .uid | sha1sum | trunc 8 }}"
```

### `fromJson(s)` [#fromjsons]

Parses a JSON string from a database column:

```yaml
# Database column: config = '{"apiKey":"sk-abc","endpoint":"https://api.example.com"}'
env:
- name: API_KEY
  value: "{{ (.config | fromJson).apiKey }}"
- name: ENDPOINT
  value: "{{ (.config | fromJson).endpoint }}"
```

---

## Sprig Functions (200+) [#sprig-functions-200]

See the [Sprig documentation](https://masterminds.github.io/sprig/) for the function list. Lynq removed `env`, `expandenv` and `getHostByName`. A template that calls any of them fails to render.

### String Functions [#string-functions]

```yaml
nameTemplate: "{{ .uid | upper }}"
nameTemplate: "{{ .uid | lower }}"
value: "{{ .name | trim }}"
value: "{{ .uid | replace \".\" \"-\" }}"
value: "{{ .name | quote }}"
```

### Encoding Functions [#encoding-functions]

```yaml
value: "{{ .secret | b64enc }}"
value: "{{ .encoded | b64dec }}"
value: "{{ .param | urlquery }}"
value: "{{ .data | sha256sum }}"
```

### Default Values [#default-values]

`default` replaces an empty value. A variable that is not mapped at all is an error, because Lynq renders with `missingkey=error`. Read a variable that may not be mapped with `index`:

```yaml
image: "{{ index . \"deployImage\" | default \"nginx:stable\" }}"  # deployImage may be unmapped
port: "{{ index . \"appPort\" | default \"8080\" }}"              # appPort may be unmapped
region: "{{ .region | default \"us-east-1\" }}"                     # region is mapped, may be empty
```

### Conditionals [#conditionals]

Use `ternary` for a choice between two values. It fits on one line:

```yaml
# ternary vTrue vFalse condition
env:
- name: DEBUG
  value: "{{ ternary \"true\" \"false\" (eq .planId \"enterprise\") }}"
replicas: "{{ ternary 5 2 (eq .planId \"enterprise\") | int }}"
```

Use `if`/`else` when the string is built from several variables or the condition is compound:

```yaml
# A boolean column is "1" in MySQL and "true" in PostgreSQL
- name: HOST
  value: "{{ if and .customDomain (has .domainVerified (list \"1\" \"true\")) }}{{ .customDomain }}{{ else }}{{ .uid }}.default.svc{{ end }}"
```

### Lists and Iteration [#lists-and-iteration]

```yaml
annotations:
  tags: "{{ list \"app\" .uid .region | join \",\" }}"
```

### Math Functions [#math-functions]

```yaml
value: "{{ add .basePort 1000 }}"
value: "{{ mul .cpuLimit 2 }}"
value: "{{ max .minReplicas 3 }}"
```

---

## Template Rendering Process [#template-rendering-process]

### 1. Variable Collection [#1-variable-collection]

The LynqHub controller builds the variables from the database row and adds the context variables:

```
uid       = "acme-corp"
activate  = "true"
planId    = "enterprise"           # from extraValueMappings
domainUrl = "https://acme.ex.com"  # from extraValueMappings
hubId     = "customer-hub"         # context
templateRef = "customer-web-app"   # context
```

### 2. Template Evaluation [#2-template-evaluation]

Rendering happens in two places. When the LynqHub controller creates or updates a LynqNode, it renders each resource's metadata and stores the result in the LynqNode spec (`render.ResolveForm`):

1. `nameTemplate` becomes the resource name.
2. `targetNamespace` becomes the namespace.
3. `labelsTemplate` becomes the labels map.
4. `annotationsTemplate` becomes the annotations map.

The resource `spec` stays a template in the LynqNode. The LynqNode controller renders its string values when it applies the resource, with variables rebuilt from the LynqNode's annotations. Lynq uses row values as data and never evaluates them as templates. If the rendered `targetNamespace` contains `{{`, the resource fails to render.

Lynq also renders strings inside nested arrays.

### 3. Resource Application [#3-resource-application]

The `apply` strategy uses Server-Side Apply. All three strategies (`apply`, `merge` and `replace`) write with `fieldManager: lynq-operator`.

---

## Advanced Template Techniques [#advanced-template-techniques]

### Local Variables [#local-variables]

A local variable holds an expression you would otherwise repeat. Lynq renders each string value on its own, so a variable lasts only within the string that declares it:

```yaml
nameTemplate: |-
  {{- $base := printf "%s-%s" .uid (.region | default "default") -}}
  {{ $base | trunc63 }}-web
```

### Multi-Tier with Shared Variable [#multi-tier-with-shared-variable]

Both names are built from the same `$base` expression. Each string declares it again, because a variable does not carry over to another field:

```yaml
deployments:
  - id: web
    nameTemplate: |-
      {{- $base := printf "%s-%s" .uid (.region | default "default") -}}
      {{ $base | trunc63 }}-web
    spec:
      apiVersion: apps/v1
      kind: Deployment
      spec:
        replicas: "{{ index . \"webReplicas\" | default \"2\" | int }}"
        template:
          spec:
            containers:
              - name: web
                image: "{{ index . \"webImage\" | default \"nginx:stable\" }}"
                env:
                  - name: API_ENDPOINT
                    # A Service named like the api Deployment, in the same namespace
                    value: "{{ $base := printf \"%s-%s\" .uid (.region | default \"default\") }}http://{{ $base | trunc63 }}-api"
  - id: api
    nameTemplate: |-
      {{- $base := printf "%s-%s" .uid (.region | default "default") -}}
      {{ $base | trunc63 }}-api
    dependIds: [web]
    spec:
      apiVersion: apps/v1
      kind: Deployment
      spec:
        replicas: "{{ index . \"apiReplicas\" | default \"3\" | int }}"
        template:
          spec:
            containers:
              - name: api
                image: "{{ index . \"apiImage\" | default \"api:latest\" }}"
                env:
                  - name: DATABASE_URL
                    value: "postgres://{{ .dbHost }}:5432/{{ .uid }}"
```

### Range Over Lists [#range-over-lists]

```yaml
data:
  endpoints.txt: |
    {{- range $i, $region := list "us-east-1" "us-west-2" "eu-west-1" }}
    {{ $region }}.example.com
    {{- end }}
```

### Complex JSON Parsing [#complex-json-parsing]

```yaml
# Database column: config = '{"db":{"host":"localhost","port":5432}}'
env:
- name: DB_HOST
  value: "{{ ((.config | fromJson).db).host }}"
- name: DB_PORT
  value: "{{ ((.config | fromJson).db).port }}"
```

## See Also [#see-also]

- [Templates](/docs/guides/templates): quick start examples and best practices
- [Type Conversion](/docs/guides/typed-values): `int`, `float`, `bool` for numeric and boolean Kubernetes fields
- [Template Debugging & Migration](/docs/guides/debug-templates): common errors and debugging tools
- [API Reference](/docs/reference/api): LynqForm CRD schema