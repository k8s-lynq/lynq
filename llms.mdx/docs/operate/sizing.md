# Controller Resource Sizing (/docs/operate/sizing)

Set the controller pod's `requests` and `limits` from the number of objects Lynq manages. The sections below explain what drives CPU and memory, then give a sizing table.

<Callout type="info" title="Time to working">
5 minutes to pick the right tier and update your Helm values or manager YAML.
</Callout>

## Observed Usage (Real Data) [#observed-usage-real-data]

Usage observed in two environments:

| Environment | LynqNodes | CPU (observed) | Memory (observed) |
|-------------|-----------|---------------|-------------------|
| Small | 5 | 0–5m | 10–60 MB |
| Large | 300+ | &lt; 100m | &lt; 120 MB |

**Benchmark environment for the 300+ data point**:
- 1 LynqHub, multiple LynqForms across a few hundred active rows
- Several thousand managed Kubernetes objects in cache
- The annotation-driven skip path active: most reconciles make no child-resource API write, because `lynq.sh/applied-hash` matches the hash of the desired spec

CPU spikes briefly during each force-reapply (every `ForceReapplyInterval`, 10 minutes) and after a LynqForm change, then drops to near idle. Between those bursts, a reconcile usually applies nothing: the hash matches, so it makes no write and costs little. See [Architecture › Drift Correction](/docs/concepts/how-it-works#drift-correction).

Memory grows with the number of managed objects in the controller-runtime informer cache. It stays roughly flat while that number does not change.

## Why Lynq Uses Resources This Way [#why-lynq-uses-resources-this-way]

### CPU: Reconcile Work [#cpu-reconcile-work]

Most of Lynq's CPU goes to reconciles. The controller is idle until something triggers a reconcile, then runs up to `--node-concurrency` reconciles at once (default 10).

Each LynqNode reconcile has four steps:
1. **Template rendering**: evaluate the Go templates of each managed resource.
2. **Dependency graph**: topologically sort the resources by `dependIds`.
3. **Kubernetes API calls**: one Server-Side Apply (SSA) call per resource whose desired hash changed, and per resource during a force-reapply. A resource whose `lynq.sh/applied-hash` matches is skipped (`shouldSkipApply` in `internal/apply/ssa.go`).
4. **Status update**: write the LynqNode status and conditions, only when a value changed.

Steps 3 and 4 dominate. A LynqNode that manages 9 resources makes up to 9 SSA calls in a reconcile that applies, about 9 times the work of a LynqNode with 1 resource. The total number of managed resources across all LynqNodes therefore drives CPU more than the node count does.

CPU comes in spikes. On a hub sync (every `syncInterval`), all out-of-date nodes are enqueued at once. CPU jumps to its peak, then falls back to near idle as the queue drains.

### Memory: The Controller Cache [#memory-the-controller-cache]

controller-runtime keeps an in-memory cache of every Kubernetes object the controller watches, so most reads need no API call. The cache uses most of the memory, and it grows with the total managed object count rather than the LynqNode count.

What the cache holds in the benchmark environment (220 nodes, about 1,025 managed objects):

| Cache contents | 5 nodes estimate | 220 nodes (observed) |
|----------------|-----------------|---------------------|
| LynqNode CRs | ~75 KB | ~3.3 MB |
| Managed resources (~1,025 objects) | ~0.1 MB | ~70–110 MB |
| LynqHub + LynqForm CRs | ~50 KB | ~50 KB |
| Go runtime + controller overhead | ~20–30 MB | ~20–30 MB |
| **Total** | **~20–30 MB** | **~100–140 MB** |

Each cached Kubernetes object is a deserialized Go struct of roughly 70–110 KB. 1,025 objects × about 100 KB is about 100 MB, which matches the observed range.

Memory does not spike. Once the cache is filled, it stays flat and grows only when the managed object count grows.

## Sizing Table [#sizing-table]

Set `requests` to the observed usage at your expected scale. Set `limits` to 2–3× the requests to absorb bursts, CPU bursts in particular.

The table assumes the benchmark density of about 4.7 managed resources per LynqNode. If your LynqForms define many more or fewer resources, see [Adjusting for Different Densities](#adjusting-for-different-resource-densities).

| LynqNodes | CPU request | CPU limit | Memory request | Memory limit |
|-----------|------------|-----------|----------------|--------------|
| &lt; 50 | `25m` | `100m` | `64Mi` | `128Mi` |
| 50–200 | `50m` | `200m` | `96Mi` | `192Mi` |
| 200–500 | `100m` | `300m` | `128Mi` | `256Mi` |
| 500–1000 | `200m` | `500m` | `256Mi` | `512Mi` |
| 1000+ | `500m` | `1000m` | `512Mi` | `1Gi` |

The numbers start from the 300+ node production observation: under 100m CPU in steady state and under 120 MB memory. Limits are 2–3× steady state, to absorb the force-reapply bursts (every 10 minutes) and LynqForm changes.

<Callout type="warn" title="Never set memory limit below memory request">
An OOMKilled pod restarts and loses its cache. It then re-syncs everything, which spikes CPU and delays reconciles for a while. Leave at least 2× headroom above observed memory.
</Callout>

### Applying the limits [#applying-the-limits]

**Helm**:

```yaml
# values.yaml
resources:
  requests:
    cpu: 500m
    memory: 256Mi
  limits:
    cpu: 1000m
    memory: 512Mi
```

**Kustomize or a plain manifest**:

```yaml
# config/manager/manager.yaml
containers:
  - name: manager
    resources:
      requests:
        cpu: 500m
        memory: 256Mi
      limits:
        cpu: 1000m
        memory: 512Mi
```

## Scaling Projection [#scaling-projection]

Memory follows the total managed objects: the sum, over all LynqForms, of the form's LynqNodes × the resources the form defines.

```
total_managed = Σ (node_count_per_form × resources_per_form)

Memory (warm cache) ≈ 30 MB + (total_managed × 0.1 MB)
```

The benchmark checked against this model:
```
total_managed = (74 × 9) + (73 × 3) + (73 × 2) = 666 + 219 + 146 = 1,031

Mem ≈ 30 + 1,031 × 0.1 = 133 MB → observed 100–140 MB ✓
```

Projection at the benchmark density (3 LynqForms, about 4.7 resources per node):

| Active rows | LynqNodes (×3 forms) | Total managed | Memory (warm) |
|-------------|---------------------|---------------|--------------|
| ~1 | 5 | ~23 | ~32 MB |
| ~17 | 50 | ~235 | ~54 MB |
| ~73 | 220 | ~1,025 | ~133 MB |
| ~170 | 500 | ~2,345 | ~265 MB |
| ~335 | 1,000 | ~4,690 | ~499 MB |

These are warm-cache estimates. Add 50–100% headroom.

<Callout type="warn" title="No CPU formula">
An earlier version of this page projected CPU as `total_managed × 0.55 m` (about 565m at 220 nodes). That coefficient was measured before the current annotation-driven skip path. With it, a steady-state reconcile makes no child write, and the 300+ node environment above uses under 100m. Steady-state CPU now follows how often resources change, not how many exist; `total_managed` still sets the size of each force-reapply burst. Measure CPU with `kubectl top` instead of projecting it.
</Callout>

## Adjusting for Different Resource Densities [#adjusting-for-different-resource-densities]

If your LynqForms define many more or fewer resources per node than the benchmark (about 4.7), use the `total_managed` formula for memory.

A heavier setup:
> 2 LynqForms, each with 15 resources per node. 100 active rows = 200 LynqNodes.
> `total_managed = 2 × 100 × 15 = 3,000`
> `Memory ≈ 30 + 3,000 × 0.1 = 330 MB`.

A lighter setup:
> 1 LynqForm with 3 resources per node. 500 active rows = 500 LynqNodes.
> `total_managed = 500 × 3 = 1,500`
> `Memory ≈ 30 + 1,500 × 0.1 = 180 MB`, less than the 500-node row in the table above.

Run `kubectl top pod -n lynq-system` early in your rollout to compare with the model.

## What Goes Wrong with Under-sized Resources [#what-goes-wrong-with-under-sized-resources]

### CPU throttling [#cpu-throttling]

If the CPU limit is too low, the kernel throttles the container. Reconciles take longer in `lynqnode_reconcile_duration_seconds`, with no errors. Everything still works, more slowly.

**Signal**: `container_cpu_cfs_throttled_seconds_total` increases, and reconcile P95 is over 15 s.

**Fix**: raise the CPU limit, or lower `--node-concurrency` to lower the burst peak.

### Memory OOMKill [#memory-oomkill]

If the memory limit is too close to the working set, the pod is killed and restarted when the cache fills. After the restart, the controller rebuilds the cache from scratch and reconciles every node, which spikes CPU for a while.

**Signal**: pod restarts increase (`kube_pod_container_status_restarts_total`), and `kubectl describe pod` shows `OOMKilled`.

**Fix**: raise the memory limit. A safe floor is:

```
memory limit ≥ 30 MB + (total_managed × 0.15 MB)
```

For the benchmark at about 1,025 managed objects, that is `30 + 1,025 × 0.15 ≈ 184 MB`. This is why the 200–500 node tier sets a `256Mi` memory limit.

## How to Verify Current Usage [#how-to-verify-current-usage]

```bash
# Live resource usage
kubectl top pod -n lynq-system

# See configured limits and requests
kubectl get pod -n lynq-system -l control-plane=controller-manager \
  -o jsonpath='{range .items[*]}{.spec.containers[*].resources}{"\n"}{end}'

# Count total managed objects as a sizing check
kubectl get lynqnodes -A --no-headers | wc -l   # LynqNode count
```

Prometheus query for memory headroom:

```promql
# Memory usage as % of limit (alert if > 80%)
container_memory_working_set_bytes{container="manager", namespace="lynq-system"}
/ container_spec_memory_limit_bytes{container="manager", namespace="lynq-system"} * 100
```

## Concurrency and Resource Trade-off [#concurrency-and-resource-trade-off]

A higher `--node-concurrency` raises burst CPU and shortens reconcile latency. A lower one lowers the burst peak and makes reconciling many nodes at once take longer.

The table is an estimate for the benchmark environment (220 LynqNodes, about 1,025 managed objects). Actual values depend on your resource density and API server latency.

| `--node-concurrency` | Est. CPU at 220 nodes | Est. time to reconcile all 220 nodes |
|---------------------|----------------------|--------------------------------------|
| 5 | ~300 m | ~60–90 s |
| 10 (default) | ~550 m | ~30–45 s |
| 20 | ~900 m | ~15–25 s |

If you see high CPU but nodes change infrequently, reduce concurrency before raising limits.

## See Also [#see-also]

- [Performance Tuning](/docs/operate/performance): sync intervals, dependency depth, template shape
- [Configuration](/docs/reference/configuration): the `--node-concurrency`, `--hub-concurrency` and `--form-concurrency` flags
- [Monitoring](/docs/operate/monitoring): Prometheus metrics for reconcile duration and resource usage
- [Prometheus Query Examples](/docs/operate/prometheus-queries): PromQL for sizing decisions