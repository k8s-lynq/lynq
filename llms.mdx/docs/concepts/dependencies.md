# Dependency Management (/docs/concepts/dependencies)

Lynq applies the resources of a LynqNode in topological order. `dependIds` declares the order. `waitForReady` on a dependency holds its dependents until it is ready.

## Defining Dependencies [#defining-dependencies]

Use the `dependIds` field to specify dependencies:

<Callout type="info" title="Syntax">
Set `dependIds` to an array of resource IDs. The LynqNode controller applies each listed resource before the dependent one. If a listed resource has `waitForReady: true` (the default), the dependent also waits until it is ready.
</Callout>

```yaml
deployments:
  - id: app
    dependIds: ["secret"]  # Wait for secret first
    nameTemplate: "{{ .uid }}-app"
    spec:
      # ... deployment spec
```

## Dependency Resolution [#dependency-resolution]

### Topological Sort [#topological-sort]

Resources are applied in dependency order:

```
secret (no dependencies)
  ↓
app (depends on: secret)
  ↓
svc (depends on: app)
```

### Cycle Detection [#cycle-detection]

Circular dependencies are rejected:

<Illustration id="dependency-cycle" />

<Callout type="warn" title="Why it fails">
Dependency resolution uses a DAG, so a cycle has no apply order. The LynqForm validating webhook rejects a LynqForm with a cycle, and its `failurePolicy` is `Fail`, so such a LynqForm is never stored. If one is stored anyway (it predates the webhook, or the webhook configuration was removed), nothing in the LynqNode is applied: the LynqNode reports `Ready=False` (reason `DependencyError`) and `Degraded=True` (reason `DependencyCycle`), and the LynqForm controller emits a `DependencyValidationFailed` event.
</Callout>

```yaml
# ❌ This will fail
- id: a
  dependIds: ["b"]
- id: b
  dependIds: ["a"]
```

The webhook error, and the `Ready` condition message (reason `DependencyError`) on a LynqNode, name one edge of the cycle, for example `circular dependency detected: b -> a`.

#### Refactoring Circular Dependencies [#refactoring-circular-dependencies]

In this example, an app config and a database depend on each other:

```yaml
# ❌ BEFORE: Circular dependency
deployments:
  - id: db
    dependIds: ["app-config"]  # DB needs app config for connection pooling
    spec:
      containers:
        - name: postgres
          env:
            - name: MAX_CONNECTIONS
              valueFrom:
                configMapKeyRef:
                  name: "{{ .uid }}-app-config"
                  key: max_connections

configMaps:
  - id: app-config
    dependIds: ["db"]  # Config needs DB host info (circular!)
    spec:
      data:
        database_host: "{{ .uid }}-db-svc"
        max_connections: "100"
```

Applying it fails at admission, and the error names one edge of the cycle. `examples/troubleshooting/lynqform-cycle.yaml` has the same cycle in a LynqForm you can apply:

<Captured name="ts-10-apply-cycle" />

Break the cycle by removing the dependency that is not needed:

```yaml
# ✅ AFTER: Acyclic graph
configMaps:
  - id: app-config
    # Removed: dependIds: ["db"]  ← Config doesn't actually need DB to exist first!
    spec:
      data:
        database_host: "{{ .uid }}-db-svc"  # This is just a name, not requiring DB to exist
        max_connections: "100"

deployments:
  - id: db
    dependIds: ["app-config"]  # DB still waits for config
    spec:
      containers:
        - name: postgres
          env:
            - name: MAX_CONNECTIONS
              valueFrom:
                configMapKeyRef:
                  name: "{{ .uid }}-app-config"
                  key: max_connections
```

The ConfigMap holds the database Service name as a string (`{{ .uid }}-db-svc`). The name comes from the template, so the database does not have to exist first.

The order after the fix:

```
+-------------+
| app-config  |  ← Order: 1
+-------------+
      |
      v
+-------------+
| db          |  ← Order: 2
+-------------+
```

## Common Patterns [#common-patterns]

### Pattern 1: Secrets Before Apps [#pattern-1-secrets-before-apps]

```yaml
secrets:
  - id: api-secret
    nameTemplate: "{{ .uid }}-secret"
    # No dependencies

deployments:
  - id: app
    dependIds: ["api-secret"]  # Wait for secret
```

### Pattern 2: ConfigMap Before Deployment [#pattern-2-configmap-before-deployment]

```yaml
configMaps:
  - id: app-config
    nameTemplate: "{{ .uid }}-config"

deployments:
  - id: app
    dependIds: ["app-config"]  # Wait for configmap
```

### Pattern 3: App Before Service [#pattern-3-app-before-service]

```yaml
deployments:
  - id: app
    # No dependencies

services:
  - id: svc
    dependIds: ["app"]  # Wait for deployment first
```

### Pattern 4: PVC Before StatefulSet [#pattern-4-pvc-before-statefulset]

```yaml
persistentVolumeClaims:
  - id: data-pvc
    # No dependencies

statefulSets:
  - id: stateful-app
    dependIds: ["data-pvc"]  # Wait for PVC
```

## Readiness Gates [#readiness-gates]

Use `waitForReady` to hold dependents until a resource is ready:

<Illustration id="dependency-wait-for-ready" />

<Callout type="info" title="Combine readiness and dependencies">
`dependIds` alone sets the apply order. A dependent waits for its dependency to be ready only when the dependency has `waitForReady: true` (the default).
</Callout>

```yaml
deployments:
  - id: db
    waitForReady: true
    timeoutSeconds: 300

  - id: app
    dependIds: ["db"]  # Wait for db to exist AND be ready
    waitForReady: true
```

## Dependency Failure Behavior [#dependency-failure-behavior]

### `skipOnDependencyFailure` (Default: true) [#skipondependencyfailure-default-true]

Controls whether a resource is skipped when one of its dependencies fails (an apply error or a readiness timeout).

<Callout type="info" title="New in v1.1.14">
`skipOnDependencyFailure` was added in v1.1.14.
</Callout>

```yaml
deployments:
  - id: app
    dependIds: ["db"]
    skipOnDependencyFailure: true  # Default: skip if db fails
```

The two values:

- `true` (default): the resource is skipped if any dependency fails.
- `false`: the resource is created even if a dependency fails.

### Understanding Blocking vs Failed Dependencies [#understanding-blocking-vs-failed-dependencies]

<Callout type="info" title="Not ready is not failed (v1.1.14+)">
Lynq treats a dependency that is not ready yet (still progressing) differently from one that has failed (an apply error or a readiness timeout).
</Callout>

| Dependency State | Dependent Resource | DependencySkipped Event | skippedCount |
|------------------|-------------------|------------------------|--------------|
| **Failed** (apply error) | Skipped or created (based on `skipOnDependencyFailure`) | ✅ Yes (if skipped) | +1 (if skipped) |
| **Timed out** (exceeds `timeoutSeconds`) | Skipped or created (based on `skipOnDependencyFailure`) | ✅ Yes (if skipped) | +1 (if skipped) |
| **Not ready yet** (within timeout) | Blocked (waits for next reconcile) | ❌ No | 0 |

A Deployment that is starting up (pulling images, scheduling pods) is not ready yet, but it has not failed. Its dependents are held back until it becomes ready. They get no `DependencySkipped` event and are not counted in `status.skippedResources`.

This avoids an event such as "DependencySkipped: app skipped because db failed" while `db` is still starting up.

A dependency that becomes ready:

```
T=0s:  Deployment created, status: Progressing
       ConfigMap blocked (dependency not ready yet)
       NO DependencySkipped event

T=30s: Reconcile runs, Deployment still Progressing
       ConfigMap still blocked
       NO DependencySkipped event

T=45s: Deployment becomes Ready
       Reconcile runs, ConfigMap created
       SUCCESS - no skip events emitted
```

A dependency that fails:

```
T=0s:  Deployment created with invalid image
T=20s: Deployment fails (ImagePullBackOff, timeout exceeded)
       DependencySkipped event emitted for ConfigMap
       skippedResources: 1
```

### Concrete kubectl Output: Blocked vs Failed [#concrete-kubectl-output-blocked-vs-failed]

The example is `examples/troubleshooting/lynqform-timeout.yaml`: a Deployment `app` with an image that does not exist and `timeoutSeconds: 60`, and a Service `svc` with `dependIds: [app]`. Both outputs are from the same LynqNode, a few seconds after it was created and after the timeout.

#### State 1: Blocked (Waiting for dependency to become ready) [#state-1-blocked-waiting-for-dependency-to-become-ready]

<Captured name="ts-08-describe-blocked" from="Status:" />

`Ready` is `False` with `NotAllResourcesReady`, `Degraded` is `False`, and there is no `DependencySkipped` event: `svc` waits for `app` without one. `status.appliedResources` lists every resource in the desired set, so `svc` appears there while it waits.

#### State 2: Failed (Dependency encountered an error) [#state-2-failed-dependency-encountered-an-error]

<Captured name="ts-09-describe-failed" from="Status:" />

After `timeoutSeconds`, `app` is failed (`ReadinessTimeout`), `Degraded` is `True` with `ResourceFailures`, and `svc` is skipped: `DependencySkipped` events, `skippedResources: 1`, `skippedResourceIds: [svc]`. To see why `app` never became ready, look at its pods:

```bash
kubectl get pods -l app=acme-slow -n troubleshoot
```

#### Quick Diagnosis Table [#quick-diagnosis-table]

| What You See | State | What to Do |
|--------------|-------|------------|
| `skippedResources: 0`, no events for the dependent | Blocked | Wait: the dependency is still starting |
| `DependencySkipped` event, `skippedResources > 0` | Failed | Fix the failed dependency first |
| `Ready: True` for all resources | Success | Nothing to do |

### When to Skip (Default Behavior) [#when-to-skip-default-behavior]

Keep the default `skipOnDependencyFailure: true` for most resources:

```yaml
secrets:
  - id: db-creds
    # ... credentials for database

deployments:
  - id: db
    dependIds: ["db-creds"]
    waitForReady: true
    # skipOnDependencyFailure: true (default)

  - id: app
    dependIds: ["db"]
    # skipOnDependencyFailure: true (default)
    # app waits while db is not ready, and is skipped if db fails
```

Skip when the resource cannot work without its dependency and would only fail on its own.

### When NOT to Skip [#when-not-to-skip]

Set `skipOnDependencyFailure: false` for resources that should be created whatever state their dependencies are in:

```yaml
deployments:
  - id: main-app
    dependIds: ["config"]
    waitForReady: true

jobs:
  - id: cleanup-job
    dependIds: ["main-app"]
    skipOnDependencyFailure: false  # Create even if main-app fails
    spec:
      apiVersion: batch/v1
      kind: Job
      spec:
        template:
          spec:
            containers:
            - name: cleanup
              image: busybox
              command: ["sh", "-c", "echo 'Performing cleanup...'"]
            restartPolicy: OnFailure
```

Use it for:

- cleanup or fallback resources that must always run;
- monitoring and alerting resources;
- resources that work partly without their dependency;
- debug or diagnostic resources.

### Status Tracking [#status-tracking]

The LynqNode status records skipped resources:

```yaml
status:
  desiredResources: 5
  readyResources: 2
  failedResources: 1
  skippedResources: 2            # Resources skipped due to dependency failures
  skippedResourceIds:            # Which specific resources were skipped
    - "app"
    - "svc"
```

Two events report the decision:

- `DependencySkipped`: a resource was skipped because a dependency failed.
- `DependencyFailedButProceeding`: a resource with `skipOnDependencyFailure: false` was created although a dependency failed.

### Examples [#examples]

**Example 1: database, app and Service chain**

```yaml
deployments:
  - id: db
    waitForReady: true

  - id: app
    dependIds: ["db"]
    # If db fails, app is skipped (default behavior)

services:
  - id: svc
    dependIds: ["app"]
    # If app is skipped, svc is also skipped
```

**Example 2: a cleanup Job that always runs**

```yaml
deployments:
  - id: main-app
    waitForReady: true

jobs:
  - id: cleanup-job
    dependIds: ["main-app"]
    skipOnDependencyFailure: false  # Always create
    creationPolicy: Once
```

**Example 3: monitoring that does not depend on the app's health**

```yaml
deployments:
  - id: app
    dependIds: ["config"]

  - id: metrics-exporter
    dependIds: ["app"]
    skipOnDependencyFailure: false  # Monitor even if app fails
```

## Best Practices [#best-practices]

### 1. Shallow Dependencies [#1-shallow-dependencies]

Prefer shallow dependency trees. Each level can hold up the levels after it.

**Good (depth: 2):**
```
secret
  ├─ app
  │   └─ svc
  └─ db
      └─ db-svc
```

**Bad (depth: 5):**
```
secret → config → pvc → db → db-svc → app
```

### 2. Independent Resources [#2-independent-resources]

Resources that do not depend on each other sit at the same level, so neither waits for the other to become Ready. Lynq still applies them one at a time, in ID order within the level:

<Illustration id="dependency-parallel" />

```yaml
deployments:
  - id: app-a
    dependIds: ["secret"]  # same level as app-b: neither waits for the other

  - id: app-b
    dependIds: ["secret"]
```

### 3. Minimal Dependencies [#3-minimal-dependencies]

List only the dependencies a resource needs. Each extra entry is one more resource to wait for.

**Good:**
```yaml
- id: app
  dependIds: ["secret"]  # Only essential dependency
```

**Bad:**
```yaml
- id: app
  dependIds: ["secret", "unrelated-resource"]  # Unnecessary wait
```

## Debugging Dependencies [#debugging-dependencies]

### Common Errors [#common-errors]

<Callout type="error" title="Cycle detected">
```
# LynqNode Ready condition, reason DependencyError (one edge of the cycle)
circular dependency detected: c -> a
```
Fix: remove or change at least one edge so the graph has no cycle.
</Callout>

<Callout type="warn" title="Missing dependency">
```
# LynqNode Ready condition, reason DependencyError
resource app depends on non-existent resource: missing-id
```
Fix: make every `dependIds` entry name a resource ID defined in the LynqForm.
</Callout>

<Callout type="warn" title="Readiness timeout">
```
ReadinessTimeout: Resource 'db' not ready after 5m0s (timeout: 5m0s)
```
Fix: increase `timeoutSeconds`, or set `waitForReady: false` if readiness should not hold back dependent resources.
</Callout>

<Callout type="info" title="Dependency skipped (expected behavior)">
```
DependencySkipped: Resource 'app' skipped because dependency 'db' failed. Set skipOnDependencyFailure=false to create anyway.
```
This event is emitted only when a dependency fails (an apply error or a readiness timeout), not while it is still becoming ready. It is expected with `skipOnDependencyFailure: true` (the default). Set it to `false` if the resource should be created anyway.
</Callout>

<Callout type="info" title="Dependency blocked (silent waiting)">
If a dependent resource is not created and there is no `DependencySkipped` event, the dependency is probably still starting up. Lynq holds dependents back without an event until their dependencies are ready. Check the dependency's conditions:
```bash
# Check if dependency is still progressing
kubectl get deployment <dep-name> -o jsonpath='{.status.conditions}'
```
The dependent resource is created on the first reconcile after the dependency becomes ready.
</Callout>

<Callout type="info" title="Dependency failed but proceeding">
```
DependencyFailedButProceeding: Dependency 'app' failed, but creating resource 'cleanup' anyway (skipOnDependencyFailure=false)
```
The resource is created as configured. Make sure it can run without its dependency.
</Callout>

## Check the Order Before You Deploy [#check-the-order-before-you-deploy]

Paste your LynqForm into the [Playground](/playground). It runs Lynq's own rendering and dependency code in your browser and shows, for every node:

- the apply order, grouped by dependency level;
- the cycle or missing-dependency error a LynqNode would report;
- each resource as Lynq renders it.

The same check runs from the command line with [`lynq render`](/docs/reference/cli).

## See Also [#see-also]

- [Playground](/playground): apply order and dependency errors for your LynqForm, in the browser.
- [Templates](/docs/guides/templates): template variables available in `nameTemplate` and resource specs.
- [Policies](/docs/concepts/policies): CreationPolicy and DeletionPolicy, and how they interact with dependency ordering.
- [Troubleshooting](/docs/operate/troubleshooting): diagnosing stuck finalizers and dependency failures.