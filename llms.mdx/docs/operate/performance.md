# Performance Tuning Guide (/docs/operate/performance)

Tune Lynq for hundreds of LynqNodes by adjusting the sync interval, readiness timeouts, template shape and controller resources.

## Understanding Performance [#understanding-performance]

Lynq uses four reconciliation layers:

1. **Event-driven**: `Owns()` watches fire on a spec change or a non-`lynq.sh/*` annotation change of a child resource, and on a change to the LynqNode.
2. **Periodic readiness checks**. Lynq checks waiting or failing LynqNodes every 30 seconds. A running hook can request an earlier check.
3. **Force-reapply (`ForceReapplyInterval`, 10 minutes)**: each LynqNode re-applies every child resource without the per-resource skip check. This corrects drift the watches missed.
4. **Datasource sync (`syncInterval`, default 30 seconds)**: the LynqHub reads rows and updates its LynqNodes.

Drift is corrected on two channels:

- **Watch-driven**: an external edit that changes or removes the `lynq.sh/applied-hash` annotation is corrected on the next reconcile. If the edit also moves `metadata.generation` of a built-in kind, that reconcile starts at once. A ConfigMap or Secret has no generation, and Lynq does not watch custom resources, so for those it is the next reconcile of the LynqNode, at the latest the force-reapply below. An edit that only bumps `metadata.generation` starts a reconcile, but the apply is skipped because the hash still matches.
- **Periodic force-reapply (about 10 minutes)**: an external edit that kept `applied-hash` is corrected on the next force-reapply. The longer window keeps every apply to one API write, with no follow-up MergePatch.

## Configuration Tuning [#configuration-tuning]

### 1. Database Sync Interval [#1-database-sync-interval]

Set how often the LynqHub reads the datasource:

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqHub
metadata:
  name: my-hub
spec:
  source:
    syncInterval: 1m  # Default: 30 seconds
```

Suggested values:

- **Frequent row changes**: `30s` (the default). Rows reach the cluster sooner, and the database gets more queries.
- **Normal usage**: `1m`.
- **Rows that rarely change**: `5m`. Less database load, and changes take up to 5 minutes to appear.

### 2. Resource Wait Timeouts [#2-resource-wait-timeouts]

Set how long a resource may take to become Ready before it is marked failed:

```yaml
deployments:
  - id: app
    waitForReady: true
    timeoutSeconds: 300  # Default: 5 minutes (max: 3600)
```

Suggested values:

- **Services that start in under a minute**: `60s`.
- **Typical apps**: `300s` (the default).
- **Slow starts** (database migrations, long initialization): `600s`.
- **No wait**: set `waitForReady: false` on resources nothing needs to wait for.

### 3. Creation Policy Optimization [#3-creation-policy-optimization]

Apply a resource once and never re-apply it:

```yaml
configMaps:
  - id: init-config
    creationPolicy: Once  # Create once, never reapply
```

When to use each:

- `Once`: init scripts, immutable configs, security resources.
- `WhenNeeded` (default): resources whose spec may change.

## Template Optimization [#template-optimization]

### 1. Keep Templates Simple [#1-keep-templates-simple]

Prefer a template with plain variable substitution:
```yaml
nameTemplate: "{{ .uid }}-app"
```

Avoid nested logic and non-deterministic functions:
```yaml
nameTemplate: "{{ .uid }}-{{ .region }}-{{ .planId }}-{{ now | date \"20060102\" }}"
# Avoid: timestamps, random values, complex logic
```

Avoid `now`, `randAlphaNum` and other non-deterministic functions: their output changes from one render to the next.

### 2. Dependency Graph Optimization [#2-dependency-graph-optimization]

Prefer a shallow dependency tree:
```yaml
resources:
  - id: namespace      # No dependencies
  - id: deployment     # Depends on: namespace
  - id: service        # Depends on: deployment
# Depth: 3 - Resources can be created in parallel groups
```

Avoid a deep chain:
```yaml
resources:
  - id: a              # No dependencies
  - id: b              # Depends on: a
  - id: c              # Depends on: b
  - id: d              # Depends on: c
  - id: e              # Depends on: d
# Depth: 5 - Fully sequential, slow
```

The LynqNode controller applies resources one at a time in dependency order. A resource waits until its dependencies are Ready, so each level of a chain adds a readiness wait. Resources with no dependency between them do not wait for each other.

### 3. Minimize Resource Count [#3-minimize-resource-count]

For example, create the 5 resources each node needs instead of 15:

```yaml
# Essential only
spec:
  namespaces: [1]
  deployments: [1]
  services: [1]
  configMaps: [1]
  ingresses: [1]
# Total: 5 resources
```

Fewer resources per node means shorter reconciles, fewer API server calls and a smaller informer cache.

## Scaling Considerations [#scaling-considerations]

### Resource Limits [#resource-limits]

Measured usage (see [Resource Sizing](/docs/operate/sizing) for the benchmark environment):

- 5 nodes: 0–5m CPU, 10–60 MB RAM.
- 300+ nodes: under 100m CPU, under 120 MB RAM. Most reconciles find the `applied-hash` unchanged and skip the apply, so they make no API write.

| Node count | CPU request | CPU limit | Memory request | Memory limit |
|-----------|------------|-----------|----------------|--------------|
| &lt; 50 | `25m` | `100m` | `64Mi` | `128Mi` |
| 50–200 | `50m` | `200m` | `96Mi` | `192Mi` |
| 200–500 | `100m` | `300m` | `128Mi` | `256Mi` |
| 500–1000 | `200m` | `500m` | `256Mi` | `512Mi` |
| 1000+ | `500m` | `1000m` | `512Mi` | `1Gi` |

CPU is near idle in steady state. It spikes briefly during the force-reapply (every 10 minutes) and after a LynqForm change. Memory stays flat once the informer cache is filled.

[Resource Sizing](/docs/operate/sizing) explains why usage scales this way: the cache model, the reconcile bursts and the concurrency trade-offs.

### Database Optimization [#database-optimization]

1. **Add indexes** to the node table:
```sql
CREATE INDEX idx_is_active ON node_configs(is_active);
CREATE INDEX idx_node_id ON node_configs(node_id);
```

2. **Use a read replica** for short sync intervals.

3. **Connection pooling**: the operator keeps one datasource connection pool per LynqHub across syncs.

### Lifecycle Hooks [#lifecycle-hooks]

[Lifecycle hook](/docs/concepts/lifecycle-hooks) Jobs add their runtime to every revision of a node:

- `preApply` hooks run before the revision is applied; `postApply` hooks run before the node turns Ready. A node in `postApply` keeps its `maxSkew` slot, so a rollout takes at least (nodes ÷ `maxSkew`) × the `postApply` duration.
- While a hook Job runs, Lynq reconciles its node every 5 seconds to read the Job's state. Deleting many nodes with delete hooks at once raises the reconcile rate for as long as their Jobs run.
- Hook pods run in the LynqNode's namespace, not on the controller pod, so they do not add to the controller's CPU or memory.

## Monitoring Performance [#monitoring-performance]

### Key Metrics with Thresholds [#key-metrics-with-thresholds]

Suggested thresholds for the Prometheus metrics:

| Metric | Target | Warning | Critical | Action |
|--------|--------|---------|----------|--------|
| Reconciliation P95 | &lt; 5s | 5-15s | > 15s | Simplify templates, reduce dependencies |
| Reconciliation P99 | &lt; 15s | 15-30s | > 30s | Check for blocking resources |
| Node Ready Rate | > 98% | 95-98% | &lt; 95% | Check failed nodes, resource issues |
| Error Rate | &lt; 1% | 1-5% | > 5% | Investigate operator logs |
| Skipped Resources | 0 | 1-5 | > 5 | Fix dependency failures |
| Conflict Count | 0 | 1-3 | > 3 | Review resource ownership |
| CPU Usage | &lt; 50% | 50-80% | > 80% | Increase limits or reduce concurrency |
| Memory Usage | &lt; 70% | 70-90% | > 90% | Increase limits or restart operator |
| Hub Sync Duration | &lt; 1s | 1-5s | > 5s | Optimize DB query, add indexes |

The queries behind the table:

```promql
# Reconciliation duration P95 (target: < 5s)
histogram_quantile(0.95,
  sum(rate(lynqnode_reconcile_duration_seconds_bucket[5m])) by (le)
)

# Reconciliation duration P99 (target: < 15s)
histogram_quantile(0.99,
  sum(rate(lynqnode_reconcile_duration_seconds_bucket[5m])) by (le)
)

# Node readiness rate (target: > 98%)
sum(lynqnode_resources_ready) / sum(lynqnode_resources_desired) * 100

# Error rate (target: < 1%)
sum(rate(lynqnode_reconcile_duration_seconds_count{result="error"}[5m]))
/ sum(rate(lynqnode_reconcile_duration_seconds_count[5m])) * 100

# Conflict count by node
sum by (lynqnode) (lynqnode_resources_conflicted)

# Degraded nodes
count(lynqnode_degraded_status == 1)
```

### Sample Prometheus Alert Rules [#sample-prometheus-alert-rules]

```yaml
# config/prometheus/alerts.yaml
groups:
  - name: lynq-performance
    rules:
      - alert: LynqSlowReconciliation
        expr: histogram_quantile(0.95, sum(rate(lynqnode_reconcile_duration_seconds_bucket[5m])) by (le)) > 15
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "Lynq reconciliation is slow"
          description: "P95 reconciliation time is {{ $value | humanizeDuration }}"

      - alert: LynqHighErrorRate
        expr: |
          sum(rate(lynqnode_reconcile_duration_seconds_count{result="error"}[5m]))
          / sum(rate(lynqnode_reconcile_duration_seconds_count[5m])) > 0.05
        for: 5m
        labels:
          severity: critical
        annotations:
          summary: "Lynq error rate above 5%"
          description: "Current error rate: {{ $value | humanizePercentage }}"

      - alert: LynqLowReadyRate
        expr: sum(lynqnode_resources_ready) / sum(lynqnode_resources_desired) < 0.95
        for: 10m
        labels:
          severity: warning
        annotations:
          summary: "Lynq ready rate below 95%"
          description: "Only {{ $value | humanizePercentage }} resources are ready"

      - alert: LynqHighMemory
        expr: |
          container_memory_usage_bytes{container="manager", namespace="lynq-system"}
          / container_spec_memory_limit_bytes{container="manager", namespace="lynq-system"} > 0.9
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "Lynq operator memory above 90%"
          description: "Memory usage: {{ $value | humanizePercentage }}"
```

The full metrics list is in [Monitoring](/docs/operate/monitoring).

## Bottleneck Identification Priority [#bottleneck-identification-priority]

When reconciles slow down, check for bottlenecks in this order:

```
Performance Issue?
│
├─ Step 1: Check Reconciliation Duration
│  Prometheus: histogram_quantile(0.95, sum by (le) (rate(lynqnode_reconcile_duration_seconds_bucket[5m])))
│  │
│  ├─ > 15s? → Check dependency depth, waitForReady timeouts
│  └─ < 5s? → Continue to Step 2
│
├─ Step 2: Check Hub Sync
│  $ kubectl get lynqhub -o jsonpath='{range .items[*]}{.metadata.name}: {.status.conditions[?(@.type=="Ready")].reason}{"\n"}{end}'
│  │
│  ├─ DatabaseConnectionFailed? → Check datasource reachability, optimize DB query, add indexes
│  └─ DatabaseConnected? → Continue to Step 3
│
├─ Step 3: Check Resource Usage
│  $ kubectl top pods -n lynq-system
│  │
│  ├─ CPU > 80%? → Increase limits or reduce concurrency
│  └─ Memory > 90%? → Increase limits or restart operator
│
└─ Step 4: Check Error Rate
   $ kubectl logs -n lynq-system deployment/lynq-controller-manager | grep -c '"level":"error"'
   │
   ├─ High error count? → Check specific error messages
   └─ Low errors? → Performance may be within normal range
```

## Troubleshooting Slow Performance [#troubleshooting-slow-performance]

### Symptom: Slow Node Creation [#symptom-slow-node-creation]

**Check**:
1. Database query performance
2. `waitForReady` timeouts
3. Dependency chain depth

**Solution**:
```bash
# Check reconciliation times (P95), in Prometheus
# histogram_quantile(0.95, sum by (le) (rate(lynqnode_reconcile_duration_seconds_bucket[5m])))

# Sync less often if the database is slow
kubectl patch lynqhub my-hub --type=merge -p '{"spec":{"source":{"syncInterval":"2m"}}}'
```

### Symptom: High CPU Usage [#symptom-high-cpu-usage]

**Check**:
1. Reconciliation frequency
2. Template complexity
3. Total node count

**Solution**:
```bash
# Check CPU usage
kubectl top pods -n lynq-system

# Increase resource limits
kubectl edit deployment -n lynq-system lynq-controller-manager
```

### Symptom: Memory Growth [#symptom-memory-growth]

**Possible causes**:
1. The controller-runtime informer cache grows with the number of watched objects: 15 native kinds, cluster-wide. That number grows with node count and with the resources per LynqForm.
2. Large rendered objects held during a reconcile.
3. A memory leak (file an issue).

The apply skip decision keeps no state in memory: it reads the `lynq.sh/applied-hash` annotation on the live resource. The LynqNode controller does keep two in-memory maps per resource, a render cache (`renderCache`) and readiness history (`readinessTracker`). A restart clears both.

**Solution**:
```bash
# Monitor memory over time
kubectl top pods -n lynq-system --watch

# If growth correlates with node count, tune watch scope or shard concurrency
#   --node-concurrency=N  (lower = lower steady-state memory)
```

## See Also [#see-also]

- [Monitoring](/docs/operate/monitoring): metrics catalog and dashboards
- [Prometheus Query Examples](/docs/operate/prometheus-queries): PromQL examples
- [Configuration](/docs/reference/configuration): every operator flag
- [Troubleshooting](/docs/operate/troubleshooting): common issues and fixes