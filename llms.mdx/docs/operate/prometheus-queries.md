# Prometheus Query Examples (/docs/operate/prometheus-queries)

These PromQL queries cover node health, conflicts, failures, reconciliation performance, hub status and capacity.

Lynq exposes its metrics at `:8443/metrics`. See [Monitoring](/docs/operate/monitoring) for setup and the full metrics catalog.

## Node Health [#node-health]

### Check Ready Nodes [#check-ready-nodes]

```promql
# All ready nodes
lynqnode_condition_status{type="Ready"} == 1

# Count ready nodes
count(lynqnode_condition_status{type="Ready"} == 1)

# Percentage of ready nodes
count(lynqnode_condition_status{type="Ready"} == 1) / count(lynqnode_condition_status{type="Ready"}) * 100
```

### Check Not Ready Nodes [#check-not-ready-nodes]

```promql
# All not ready nodes
lynqnode_condition_status{type="Ready"} != 1

# Count not ready nodes
count(lynqnode_condition_status{type="Ready"} != 1)

# List not ready nodes with details
lynqnode_condition_status{type="Ready"} != 1
```

### Check Degraded Nodes [#check-degraded-nodes]

```promql
# All degraded nodes
lynqnode_degraded_status == 1

# Count degraded nodes
count(lynqnode_degraded_status == 1)

# Degraded nodes by reason
sum(lynqnode_degraded_status) by (reason)

# Top 10 degraded nodes
topk(10, lynqnode_degraded_status)

# Count by specific degraded reason
sum(lynqnode_degraded_status{reason="ResourceFailures"})

# Not-ready nodes (not-ready alone is Ready=False/NotAllResourcesReady, never Degraded)
lynqnode_condition_status{type="Ready"} == 0

# Nodes with resource failures only
lynqnode_degraded_status{reason="ResourceFailures"} == 1

# Nodes with conflicts only
lynqnode_degraded_status{reason="ResourceConflicts"} == 1

# Nodes with both failures and conflicts
lynqnode_degraded_status{reason="ResourceFailuresAndConflicts"} == 1

# Nodes with a failed lifecycle hook
lynqnode_degraded_status{reason="HookFailed"} == 1
```

### Resource Health by Node [#resource-health-by-node]

```promql
# Ready resources per node
lynqnode_resources_ready

# Failed resources per node
lynqnode_resources_failed

# Resource readiness percentage per node
(lynqnode_resources_ready / lynqnode_resources_desired) * 100

# Nodes with 100% resources ready
(lynqnode_resources_ready / lynqnode_resources_desired) == 1
```

## Conflict Monitoring [#conflict-monitoring]

### Current Conflicts [#current-conflicts]

```promql
# Total resources currently in conflict
sum(lynqnode_resources_conflicted)

# Nodes with conflicts
lynqnode_resources_conflicted > 0

# Top 10 nodes with most conflicts
topk(10, lynqnode_resources_conflicted)

# Conflict percentage per node
(lynqnode_resources_conflicted / lynqnode_resources_desired) * 100
```

### Conflict Rate [#conflict-rate]

```promql
# Conflict rate (conflicts per second)
rate(lynqnode_conflicts_total[5m])

# Conflict rate per node
sum(rate(lynqnode_conflicts_total[5m])) by (lynqnode)

# Conflict rate by resource kind
sum(rate(lynqnode_conflicts_total[5m])) by (resource_kind)

# Conflict rate by policy
sum(rate(lynqnode_conflicts_total[5m])) by (conflict_policy)
```

### Historical Conflicts [#historical-conflicts]

```promql
# Total conflicts in last hour
increase(lynqnode_conflicts_total[1h])

# Total conflicts in last 24 hours
increase(lynqnode_conflicts_total[24h])

# Conflicts over time (5m windows)
sum(increase(lynqnode_conflicts_total[5m])) by (lynqnode)
```

### Conflict Policy Analysis [#conflict-policy-analysis]

```promql
# Conflicts by policy type
sum(lynqnode_conflicts_total) by (conflict_policy)

# Force policy usage rate
rate(lynqnode_conflicts_total{conflict_policy="Force"}[5m])

# Stuck policy conflicts
rate(lynqnode_conflicts_total{conflict_policy="Stuck"}[5m])
```

## Failure Detection [#failure-detection]

### Failed Resources [#failed-resources]

`lynqnode_resources_failed` counts resources that failed: a template that did not render, an apply
the API server rejected, a readiness timeout. A conflict is counted apart, in
`lynqnode_resources_conflicted`. For every resource not in its desired state, add the two:
`lynqnode_resources_failed + lynqnode_resources_conflicted`.

```promql
# Total failed resources
sum(lynqnode_resources_failed)

# Nodes with failed resources
lynqnode_resources_failed > 0

# Top 10 nodes with most failures
topk(10, lynqnode_resources_failed)

# Failure rate per node
(lynqnode_resources_failed / lynqnode_resources_desired) * 100
```

### Failure Trends [#failure-trends]

```promql
# Failed resources over time
lynqnode_resources_failed

# Increase in failures (last 1h)
delta(lynqnode_resources_failed[1h])

# Average failures per node
avg(lynqnode_resources_failed)
```

### Critical Failures [#critical-failures]

```promql
# Nodes with >50% resources failed
(lynqnode_resources_failed / lynqnode_resources_desired) > 0.5

# Nodes with >5 failed resources
lynqnode_resources_failed > 5

# Nodes that are both degraded and have failures
lynqnode_degraded_status == 1 and on (lynqnode, namespace) lynqnode_resources_failed > 0
```

## Performance Monitoring [#performance-monitoring]

### Reconciliation Duration [#reconciliation-duration]

```promql
# P50 reconciliation duration
histogram_quantile(0.50, rate(lynqnode_reconcile_duration_seconds_bucket[5m]))

# P95 reconciliation duration
histogram_quantile(0.95, rate(lynqnode_reconcile_duration_seconds_bucket[5m]))

# P99 reconciliation duration
histogram_quantile(0.99, rate(lynqnode_reconcile_duration_seconds_bucket[5m]))

# Max reconciliation duration
histogram_quantile(1.0, rate(lynqnode_reconcile_duration_seconds_bucket[5m]))
```

### Reconciliation Rate [#reconciliation-rate]

```promql
# Total reconciliation rate
rate(lynqnode_reconcile_duration_seconds_count[5m])

# Success rate
rate(lynqnode_reconcile_duration_seconds_count{result="success"}[5m])

# Error rate
rate(lynqnode_reconcile_duration_seconds_count{result="error"}[5m])

# Success percentage
sum(rate(lynqnode_reconcile_duration_seconds_count{result="success"}[5m])) / sum(rate(lynqnode_reconcile_duration_seconds_count[5m])) * 100
```

### Apply Performance [#apply-performance]

```promql
# Apply rate by result
sum(rate(apply_attempts_total[5m])) by (result)

# Apply rate by resource kind
sum(rate(apply_attempts_total[5m])) by (kind)

# Apply success rate
sum(rate(apply_attempts_total{result="success"}[5m])) / sum(rate(apply_attempts_total[5m]))

# Failed applies by kind
sum(rate(apply_attempts_total{result="error"}[5m])) by (kind)
```

## Hub Health [#hub-health]

### Hub Status [#hub-status]

```promql
# Desired nodes per hub
hub_desired

# Ready nodes per hub
hub_ready

# Failed nodes per hub
hub_failed

# Hub health percentage
(hub_ready / hub_desired) * 100
```

### Hub Capacity [#hub-capacity]

```promql
# Total desired nodes across all registries
sum(hub_desired)

# Total ready nodes across all registries
sum(hub_ready)

# Total failed nodes across all registries
sum(hub_failed)

# Overall health percentage
(sum(hub_ready) / sum(hub_desired)) * 100
```

### Hub Trends [#hub-trends]

```promql
# Hub health over time
(hub_ready / hub_desired) * 100

# Registries with >90% health
(hub_ready / hub_desired) > 0.9

# Unhealthy registries (<80% ready)
(hub_ready / hub_desired) < 0.8
```

## Rollouts [#rollouts]

`lynqform_rollout_phase` encodes the phase as a number: 0 Idle, 1 InProgress, 2 Failed, 3 Complete.

```promql
# LynqForms whose rollout is stalled
lynqform_rollout_phase == 2

# Rollout progress per LynqForm (percent of nodes that completed the update)
lynqform_rollout_progress

# Nodes updating now, per LynqForm (compare with maxSkew)
lynqform_rollout_updating_nodes
```

## Lifecycle Hooks [#lifecycle-hooks]

Queries for [lifecycle hooks](/docs/concepts/lifecycle-hooks). The `stage` label is lowercase: `preapply`, `postapply`, `predelete`, `postdelete`.

```promql
# Hooks that failed and were not retried or superseded
max by (lynqnode, namespace, stage, hook) (lynqnode_hook_failed) > 0

# Hook Jobs running now, by namespace and stage
sum by (namespace, stage) (lynqnode_hook_running)

# Seconds each running hook has been running
(time() - lynqnode_hook_started_timestamp_seconds)
  and on (lynqnode, namespace, stage, hook) lynqnode_hook_running == 1

# Hook results in the last hour (succeeded, failed, timeout)
sum by (stage, hook, result) (increase(lynqnode_hook_runs_total[1h]))

# p95 hook duration by stage
histogram_quantile(0.95, sum by (le, stage) (rate(lynqnode_hook_duration_seconds_bucket[1h])))

# Hooks skipped or whose failure was ignored, by reason
sum by (namespace, stage, reason) (increase(lynqnode_hook_skipped_total[1h]))

# Delete hooks on their third or later attempt
lynqnode_hook_attempt{stage=~"predelete|postdelete"} >= 3
```

## Capacity Planning [#capacity-planning]

### Resource Counts [#resource-counts]

```promql
# Total desired resources across all nodes
sum(lynqnode_resources_desired)

# Total ready resources
sum(lynqnode_resources_ready)

# Total failed resources
sum(lynqnode_resources_failed)

# Total conflicted resources
sum(lynqnode_resources_conflicted)
```

### Growth Trends [#growth-trends]

```promql
# Desired node growth over the last day
delta(hub_desired[24h])

# Resource growth per node over the last day
delta(lynqnode_resources_desired[24h])

# Average resources per node
avg(lynqnode_resources_desired)
```

### Load Distribution [#load-distribution]

```promql
# Top 10 nodes by resource count
topk(10, lynqnode_resources_desired)

# Bottom 10 nodes by resource count
bottomk(10, lynqnode_resources_desired)

# Nodes with >100 resources
lynqnode_resources_desired > 100

# Median number of resources per node
quantile(0.50, lynqnode_resources_desired)
```

## Combined Queries [#combined-queries]

### Overall Health Dashboard [#overall-health-dashboard]

```promql
# Total nodes
count(lynqnode_condition_status{type="Ready"})

# Ready percentage
count(lynqnode_condition_status{type="Ready"} == 1) / count(lynqnode_condition_status{type="Ready"}) * 100

# Total resources
sum(lynqnode_resources_desired)

# Ready resources percentage
sum(lynqnode_resources_ready) / sum(lynqnode_resources_desired) * 100

# Active conflicts
sum(lynqnode_resources_conflicted)

# Total failures
sum(lynqnode_resources_failed)
```

### Problem Detection [#problem-detection]

```promql
# Nodes with issues (not ready OR degraded OR conflicts OR failures)
count by (lynqnode, namespace) (
  (lynqnode_condition_status{type="Ready"} != 1)
  or (lynqnode_degraded_status == 1)
  or (lynqnode_resources_conflicted > 0)
  or (lynqnode_resources_failed > 0)
)

# Count problematic nodes
count(
  count by (lynqnode, namespace) (
    (lynqnode_condition_status{type="Ready"} != 1)
    or (lynqnode_degraded_status == 1)
    or (lynqnode_resources_conflicted > 0)
    or (lynqnode_resources_failed > 0)
  )
)
```

### Performance Summary [#performance-summary]

```promql
# P95 latency
histogram_quantile(0.95, sum by (le) (rate(lynqnode_reconcile_duration_seconds_bucket[5m])))

# Errors per second
sum(rate(lynqnode_reconcile_duration_seconds_count{result="error"}[5m]))

# Throughput: reconciles per second
sum(rate(lynqnode_reconcile_duration_seconds_count[5m]))
```

## Alert Conditions [#alert-conditions]

These queries are used in the alert rules (`config/prometheus/alerts.yaml`):

### Critical Conditions [#critical-conditions]

```promql
# Node has failed resources
lynqnode_resources_failed > 0

# Node is degraded
lynqnode_degraded_status > 0

# Node not ready
lynqnode_condition_status{type="Ready"} != 1

# Hub has many failures
hub_failed > 5 or (hub_failed / hub_desired > 0.5 and hub_desired > 0)
```

### Warning Conditions [#warning-conditions]

```promql
# Resources in conflict
lynqnode_resources_conflicted > 0

# High conflict rate
rate(lynqnode_conflicts_total[5m]) > 0.1

# Resources mismatch
lynqnode_resources_ready != lynqnode_resources_desired and lynqnode_resources_desired > 0

# Slow reconciliation
histogram_quantile(0.95, rate(lynqnode_reconcile_duration_seconds_bucket[5m])) > 30

# Nodes not ready for 15m+ (what the LynqNodeNotReady alert fires on)
min_over_time(lynqnode_condition_status{type="Ready"}[15m]) == 0

# Nodes with both failures and conflicts (v1.1.4+)
lynqnode_degraded_status{reason="ResourceFailuresAndConflicts"} > 0
```

## Condition Reason Queries [#condition-reason-queries]

These queries use the `reason` label on `lynqnode_degraded_status` and the 30-second LynqNode requeue.

### Degraded Reasons [#degraded-reasons]

`ResourcesNotReady` is no longer emitted: not-ready alone is `Ready=False` (`NotAllResourcesReady`), not Degraded. Query not-ready nodes with `lynqnode_condition_status{type="Ready"} == 0`.

```promql
# Nodes with resource failures only
lynqnode_degraded_status{reason="ResourceFailures"} == 1

# Nodes with conflicts only
lynqnode_degraded_status{reason="ResourceConflicts"} == 1

# Nodes with both failures and conflicts
lynqnode_degraded_status{reason="ResourceFailuresAndConflicts"} == 1

# Count nodes by degraded reason
sum(lynqnode_degraded_status == 1) by (reason)
```

### Ready Condition [#ready-condition]

Find nodes that are not ready:

```promql
# All not-ready nodes with detailed reason
lynqnode_condition_status{type="Ready"} != 1

# Degraded nodes with Ready=False
lynqnode_condition_status{type="Ready"} != 1 and on (lynqnode, namespace) lynqnode_condition_status{type="Degraded"} == 1

# Query node annotations for reason details (requires external tooling)
# Reasons: ResourcesFailedAndConflicted, ResourcesConflicted,
#          ResourcesFailed, NotAllResourcesReady, HookRunning, HookFailed
```

### Requeue Monitoring [#requeue-monitoring]

Lynq checks waiting or failing LynqNodes every 30 seconds. A running hook can request an earlier check. The controller schedules Ready nodes for their next 10-minute force-reapply. Watch the reconcile rate and latency.

```promql
# Reconciliations per second, grouped by result
rate(lynqnode_reconcile_duration_seconds_count[5m])

# P50 reconciliation duration
histogram_quantile(0.50, rate(lynqnode_reconcile_duration_seconds_bucket[5m]))

# P95 latency (watch for spikes > 30s)
histogram_quantile(0.95, rate(lynqnode_reconcile_duration_seconds_bucket[5m]))

# Detect reconciliation bottlenecks
histogram_quantile(0.95, rate(lynqnode_reconcile_duration_seconds_bucket[5m])) > 10

# Reconciliations that left failed or conflicted resources
rate(lynqnode_reconcile_duration_seconds_count{result="partial_failure"}[5m])
```

### Readiness Tracking [#readiness-tracking]

Track how many resources are ready:

```promql
# Percentage of resources ready
(sum(lynqnode_resources_ready) / sum(lynqnode_resources_desired)) * 100

# Nodes with incomplete readiness
lynqnode_resources_ready < lynqnode_resources_desired

# Average time to readiness (approximation via reconciliation duration)
avg(rate(lynqnode_reconcile_duration_seconds_sum{result="success"}[5m]) /
    rate(lynqnode_reconcile_duration_seconds_count{result="success"}[5m]))
```

## Tips for Using These Queries [#tips-for-using-these-queries]

- **Time window**: change `[5m]`, `[1h]` or `[24h]` to fit the question.
- **Namespace**: add `{namespace="default"}`.
- **Node**: add `{lynqnode="my-node"}`.
- **Combining**: join conditions with `and`, `or` or `unless`.
- **Aggregation**: use `sum`, `avg`, `max` or `min`.
- **Top or bottom N**: use `topk(N, ...)` or `bottomk(N, ...)`.

### Example: Filter by Namespace and Time [#example-filter-by-namespace-and-time]

Both filters together:

```promql
# Failed resources in default namespace, last 1 hour
lynqnode_resources_failed{namespace="default"}[1h]

# Conflicts for specific node in last 5 minutes
rate(lynqnode_conflicts_total{lynqnode="acme-prod-template", namespace="default"}[5m])
```

## See Also [#see-also]

- [Monitoring](/docs/operate/monitoring): setup, metrics catalog, events and alerts
- [Alert Rules](https://github.com/k8s-lynq/lynq/blob/main/config/prometheus/alerts.yaml): the Prometheus alert rules
- [Troubleshooting](/docs/operate/troubleshooting): common issues and fixes