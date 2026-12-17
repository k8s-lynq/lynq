# Field-Level Ignore (/docs/guides/field-ignore)

`ignoreFields` lists the fields of a resource that Lynq stops syncing once the resource exists. An HPA, another controller or a person owns those fields, and Lynq keeps managing the rest.

<Illustration id="field-ignore" />

## Why ignoreFields Exists [#why-ignorefields-exists]

`creationPolicy` works on the whole resource:

- **`Once`**: creates the resource once and never syncs any field again.
- **`WhenNeeded`** (default): syncs every field.

Neither fits a Deployment whose `spec.replicas` an HPA sets while Lynq still manages the image, the environment variables and the rest of the configuration.

## Usage [#usage]

`ignoreFields` takes JSONPath expressions, one per field to leave alone:

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
spec:
  deployments:
    - id: web-app
      creationPolicy: WhenNeeded  # Default - continues syncing
      ignoreFields:
        - "$.spec.replicas"  # Let HPA control this
        - "$.spec.template.spec.containers[0].resources"  # Allow manual tuning
      spec:
        apiVersion: apps/v1
        kind: Deployment
        metadata:
          name: "{{ .uid }}-web"
        spec:
          replicas: 3  # Initial value, then ignored
          template:
            spec:
              containers:
                - name: app
                  image: "nginx:{{ .version }}"  # Continues to sync
```

## Reconciliation Behavior [#reconciliation-behavior]

### Initial Creation [#initial-creation]

When Lynq creates the resource, it applies every field, ignored ones included. The resource starts with the complete spec from the template.

### Subsequent Reconciliations [#subsequent-reconciliations]

When the resource already exists, Lynq changes the desired object before it applies it (`PreserveIgnoredFields` in `internal/fieldfilter`):

1. For each ignored path that exists in the cluster, it copies the cluster value into the desired object.
2. It removes ignored fields that are missing from the cluster at shared array indices and at paths outside arrays.
3. It applies the result with SSA.

Wildcard matches use the same array index in the live and desired objects. Each new desired index keeps its template values. Live indices absent from the template are skipped.

Lynq hashes the rendered template before copying live values. A change to an ignored live field, such as an HPA changing `spec.replicas`, leaves the readiness timeout clock running.

## Example Scenario [#example-scenario]

### Step 1: Initial Deployment [#step-1-initial-deployment]

The template:

```yaml
ignoreFields: ["$.spec.replicas"]
spec:
  replicas: 3
  template:
    spec:
      containers:
        - name: app
          image: nginx:1.20
```

Lynq creates the Deployment with `replicas: 3` and `image: nginx:1.20`.

### Step 2: HPA Scales Up [#step-2-hpa-scales-up]

The HPA scales the Deployment to `replicas: 5`.

### Step 3: Template Update [#step-3-template-update]

The template changes the image:

```yaml
ignoreFields: ["$.spec.replicas"]
spec:
  replicas: 3  # Template still shows 3
  template:
    spec:
      containers:
        - name: app
          image: nginx:1.21  # Image updated
```

### Step 4: Reconciliation [#step-4-reconciliation]

1. Cluster state: `replicas: 5`, `image: nginx:1.20`.
2. Desired state from the template: `replicas: 3`, `image: nginx:1.21`.
3. Lynq copies `replicas: 5` from the cluster into the desired state.
4. Lynq applies `replicas: 5` and `image: nginx:1.21`.

The Deployment keeps `replicas: 5`, which the HPA set, and gets `image: nginx:1.21` from the template.

## Supported JSONPath Expressions [#supported-jsonpath-expressions]

Paths are parsed by the [ojg/jp](https://github.com/ohler55/ojg) library, so standard JSONPath syntax works.

### Basic Path Navigation [#basic-path-navigation]

```yaml
ignoreFields:
  # Simple field
  - "$.spec.replicas"

  # Nested field
  - "$.spec.template.spec.securityContext"

  # Deeply nested field
  - "$.spec.template.spec.containers[0].image"
```

### Array Element Access [#array-element-access]

```yaml
ignoreFields:
  # First container's image
  - "$.spec.template.spec.containers[0].image"

  # Second container's resources
  - "$.spec.template.spec.containers[1].resources"

  # Init container resources
  - "$.spec.template.spec.initContainers[0].resources"
```

### Wildcard Support [#wildcard-support]

```yaml
ignoreFields:
  # All containers' images
  - "$.spec.template.spec.containers[*].image"

  # All containers' environment variables
  - "$.spec.template.spec.containers[*].env"

  # All init containers' resources
  - "$.spec.template.spec.initContainers[*].resources"
```

### Map Keys with Special Characters [#map-keys-with-special-characters]

```yaml
ignoreFields:
  # Annotation with dots and slashes
  - "$.metadata.annotations['app.kubernetes.io/version']"

  # Label with special chars
  - "$.metadata.labels['app.kubernetes.io/managed-by']"

  # ConfigMap data key
  - "$.data['application.properties']"
```

## Common Use Cases [#common-use-cases]

### 1. HPA-Controlled Replicas [#1-hpa-controlled-replicas]

The HPA sets the replica count and Lynq manages the rest:

```yaml
deployments:
  - id: api-server
    ignoreFields:
      - "$.spec.replicas"
    spec:
      replicas: 3  # Initial/default value
      # ... rest of spec
```

### 2. Manual Resource Tuning [#2-manual-resource-tuning]

People tune the container resources by hand and Lynq keeps syncing the image:

```yaml
deployments:
  - id: backend
    ignoreFields:
      - "$.spec.template.spec.containers[0].resources"
    spec:
      template:
        spec:
          containers:
            - name: app
              image: "backend:{{ .version }}"  # Syncs
              resources:  # Ignored after creation
                limits:
                  memory: "2Gi"
```

### 3. Multiple Containers [#3-multiple-containers]

Each container ignores a different field:

```yaml
deployments:
  - id: multi-container-app
    ignoreFields:
      # Main app: ignore resources
      - "$.spec.template.spec.containers[0].resources"
      # Sidecar: ignore image (updated separately)
      - "$.spec.template.spec.containers[1].image"
    spec:
      template:
        spec:
          containers:
            - name: app
              image: "app:latest"
            - name: sidecar
              image: "sidecar:stable"
```

### 4. Bulk Ignoring with Wildcards [#4-bulk-ignoring-with-wildcards]

A wildcard ignores the same field in every container:

```yaml
deployments:
  - id: microservice
    ignoreFields:
      # All containers can be manually scaled
      - "$.spec.template.spec.containers[*].resources.limits"
      # All containers' liveness probes can be tuned
      - "$.spec.template.spec.containers[*].livenessProbe"
```

## Validation [#validation]

### Admission Webhook [#admission-webhook]

The LynqForm validating webhook rejects an expression that does not parse:

```bash
# Valid
ignoreFields: ["$.spec.replicas"]  ✅

# Invalid - missing $ prefix
ignoreFields: ["spec.replicas"]  ❌
Error: invalid JSONPath "spec.replicas"

# Invalid - malformed bracket
ignoreFields: ["$[invalid"]  ❌
Error: invalid JSONPath "$[invalid"
```

### Runtime Behavior [#runtime-behavior]

A missing field or a type mismatch raises no error. If an array index is missing from the cluster object, Lynq keeps the template values at that index.

## Interaction with Policies [#interaction-with-policies]

### CreationPolicy: Once [#creationpolicy-once]

With `creationPolicy: Once`, `ignoreFields` has no effect:

```yaml
deployments:
  - id: init-job
    creationPolicy: Once
    ignoreFields: ["$.spec.replicas"]  # No effect - resource never reconciled
```

A `Once` resource is created once and not applied again, so there is nothing to filter. The LynqNode controller drops `ignoreFields` for it.

### ConflictPolicy [#conflictpolicy]

Ignored fields do not cause conflicts:

```yaml
deployments:
  - id: app
    conflictPolicy: Stuck
    ignoreFields: ["$.spec.replicas"]
```

When another controller changes `replicas`, Lynq applies the cluster value back unchanged, so the apply does not conflict.

### DeletionPolicy [#deletionpolicy]

`ignoreFields` does not change deletion:

```yaml
deployments:
  - id: app
    deletionPolicy: Retain
    ignoreFields: ["$.spec.replicas"]
```

When the LynqNode is deleted, `deletionPolicy` still decides what happens. Here the Deployment is retained.

## Best Practices [#best-practices]

### 1. Document Why Fields Are Ignored [#1-document-why-fields-are-ignored]

```yaml
deployments:
  - id: api-server
    # Replicas controlled by HPA based on CPU/memory
    ignoreFields: ["$.spec.replicas"]
```

### 2. Use Specific Paths Over Wildcards [#2-use-specific-paths-over-wildcards]

```yaml
# ✅ Good - explicit and clear
ignoreFields:
  - "$.spec.template.spec.containers[0].resources"

# ⚠️ Use with caution - affects all containers
ignoreFields:
  - "$.spec.template.spec.containers[*].resources"
```

### 3. Test Ignored Fields in Staging [#3-test-ignored-fields-in-staging]

Before production, check three things:

1. The created resource includes the ignored fields.
2. A manual change to an ignored field stays.
3. A template change to another field is applied.

### 4. Monitor Drift [#4-monitor-drift]

Lynq no longer corrects ignored fields, so watch them with your own metrics:

```promql
# Alert if replicas drift significantly from template
# Compare cluster state against the desired replicas value carried in the
# rendered LynqNode spec (kube-state-metrics on Deployments + an exporter
# that surfaces the LynqForm's templated replica count).
abs(
  kube_deployment_spec_replicas - 3
) > 10
```

## Troubleshooting [#troubleshooting]

### Issue: Ignored Field Still Being Overwritten [#issue-ignored-field-still-being-overwritten]

Check the following:

1. `creationPolicy` is `WhenNeeded` (the default).
2. The JSONPath expression is valid.
3. The path matches the field structure exactly.

```bash
# Verify JSONPath
kubectl get lynqnode -o yaml
# Check ignoreFields syntax
```

### Issue: Template Changes Not Applying [#issue-template-changes-not-applying]

Two causes are common:

1. The field is in `ignoreFields` by mistake.
2. The JSONPath has a typo.

```yaml
# Wrong
ignoreFields: ["$.spec.template.spec.container[0].image"]
                                          # ^^^ missing 's'

# Correct
ignoreFields: ["$.spec.template.spec.containers[0].image"]
```

### Issue: Validation Error on Admission [#issue-validation-error-on-admission]

Check the JSONPath syntax:

```bash
# Test JSONPath locally
echo '{"spec":{"replicas":3}}' | jq '.spec.replicas'

# Valid JSONPath must start with $
ignoreFields: ["$.spec.replicas"]  ✅
ignoreFields: ["spec.replicas"]    ❌
```

## Performance Considerations [#performance-considerations]

When reconciling an existing resource with `ignoreFields`, Lynq parses each expression and resolves its matches in both objects.

## Migration Guide [#migration-guide]

### Adding ignoreFields to Existing Resources [#adding-ignorefields-to-existing-resources]

**Step 1**: Identify the fields to ignore.

```bash
# Check what's being managed
kubectl get deployment myapp -o yaml | grep replicas
```

**Step 2**: Add them to the template.

```yaml
deployments:
  - id: myapp
    ignoreFields: ["$.spec.replicas"]
    # ... existing spec
```

**Step 3**: Apply the template.

```bash
kubectl apply -f lynqnode-template.yaml
```

**Step 4**: Check the result.

```bash
# Make a manual change
kubectl scale deployment myapp --replicas=10

# Update template (change something else)
# Apply template

# Verify replicas unchanged
kubectl get deployment myapp -o jsonpath='{.spec.replicas}'
# Should still show 10
```

### Removing ignoreFields [#removing-ignorefields]

After you remove `ignoreFields`, the next reconcile overwrites the cluster values with the template values.

```yaml
# Before
ignoreFields: ["$.spec.replicas"]  # replicas=10 in cluster
spec:
  replicas: 3  # template value

# After removal
ignoreFields: []  # ← Removed

# Next reconciliation: replicas will be reset to 3
```

## Related Features [#related-features]

- [Policies](/docs/concepts/policies): resource management policies
- [Dependencies](/docs/concepts/dependencies): resource creation order
- [Templates](/docs/guides/templates): template variables