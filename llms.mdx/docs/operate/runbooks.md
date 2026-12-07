# Alert Runbooks (/docs/operate/runbooks)

Diagnosis and resolution steps for every Lynq Prometheus alert. Each runbook identifies the root cause, lists confirmation commands, and provides a remediation path.

## Overview [#overview]

Runbooks for all Lynq alerts, organized by severity. Each runbook includes diagnosis commands, resolution steps, and a verification check to confirm the alert has cleared.

Every alert in `config/prometheus/alerts.yaml`, with the expression that fires it. Each name links to its runbook below.

<AlertsTable />

---

## Critical Alerts [#critical-alerts]

### LynqNodeDegraded [#lynqnodedegraded]

**Alert Name:** `LynqNodeDegraded`
**Severity:** Critical
**Threshold:** `lynqnode_degraded_status > 0` for 5+ minutes

#### Description [#description]

LynqNode CR has entered a degraded state, indicating the operator cannot successfully reconcile the node's resources. This is a critical condition preventing normal node operation.

#### Symptoms [#symptoms]

- LynqNode's `Ready` condition is `False`
- `status.degraded` shows specific degradation reason
- Resources may be partially applied or stuck
- Events show template, conflict, or dependency errors

#### Possible Causes [#possible-causes]

1. **Template Rendering Errors** - Missing variables, syntax errors, type conversion failures
2. **Dependency Cycles** - Circular dependencies between resources
3. **Resource Conflicts** - Resources exist with different owners (`ConflictPolicy: Stuck`)
4. **External Dependencies** - Missing ConfigMaps, Secrets, or Namespaces
5. **RBAC Issues** - Operator lacks permissions

#### Diagnosis [#diagnosis]

```bash
# Check node status
kubectl get lynqnode <lynqnode-name> -n <namespace> -o yaml

# Review events
kubectl describe lynqnode <lynqnode-name> -n <namespace>

# Check operator logs
kubectl logs -n lynq-system -l control-plane=controller-manager --tail=100

# Validate template variables
kubectl get lynqnode <lynqnode-name> -n <namespace> -o jsonpath='{.metadata.annotations}'
```

#### Resolution [#resolution]

**For Template Errors:**
```bash
# Check LynqHub extraValueMappings
kubectl get lynqhub <hub-name> -o yaml

# Verify LynqForm syntax
kubectl get lynqform <template-name> -o yaml
```

**For Dependency Cycles:**
```bash
# Review dependIds configuration
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.spec.*.dependIds}'

# Remove circular dependencies in template
kubectl edit lynqform <template-name>
```

**For Resource Conflicts:**
```bash
# Check conflicting resources
kubectl get <resource-type> <resource-name> -o yaml | grep -A 10 metadata

# Option 1: Delete conflicting resource
kubectl delete <resource-type> <resource-name>

# Option 2: Change ConflictPolicy to Force
kubectl edit lynqform <template-name>
```

#### Verification [#verification]

```bash
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.conditions[?(@.type=="Degraded")].status}'
# Should return: False
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.readyResources}/{.status.desiredResources}'
# Should return equal values
```

---

### LynqNodeResourcesFailed [#lynqnoderesourcesfailed]

**Alert Name:** `LynqNodeResourcesFailed`
**Severity:** Critical
**Threshold:** `lynqnode_resources_failed > 0` for 5+ minutes

#### Description [#description-1]

Node has one or more resources that failed to apply or became unhealthy, indicating critical provisioning failure.

#### Symptoms [#symptoms-1]

- `status.failedResources > 0`
- Specific resources not created or in error state
- Events show apply failures or timeout errors

#### Diagnosis [#diagnosis-1]

```bash
# Check failed resources count
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.failedResources}'

# List applied resources
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.appliedResources}'

# Check events for failures
kubectl get events --field-selector involvedObject.kind=LynqNode,involvedObject.name=<lynqnode-name>
```

#### Resolution [#resolution-1]

**For Apply Failures:**
```bash
# Check RBAC permissions
kubectl auth can-i create <resource-type> --as=system:serviceaccount:lynq-system:lynq

# Review resource spec in template
kubectl get lynqform <template-name> -o yaml
```

**For Readiness Timeouts:**
```bash
# Increase timeout
kubectl edit lynqform <template-name>
# Set: timeoutSeconds: 600

# Or disable readiness wait
# Set: waitForReady: false
```

#### Verification [#verification-1]

```bash
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.failedResources}'
# Should return: 0
```

---

### LynqNodeNotReady [#lynqnodenotready]

**Alert Name:** `LynqNodeNotReady`
**Severity:** Critical
**Threshold:** `lynqnode_condition_status{type="Ready"} == 0` for 15+ minutes

#### Description [#description-2]

Node has not reached Ready state for an extended period, indicating persistent provisioning issues.

#### Symptoms [#symptoms-2]

- `Ready` condition is `False` for 15+ minutes
- Resources may be pending, creating, or failing health checks
- LynqNode status shows ongoing reconciliation

#### Diagnosis [#diagnosis-2]

```bash
# Check Ready condition
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.conditions[?(@.type=="Ready")]}'

# Check resource readiness
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.readyResources}/{.status.desiredResources}'

# Identify slow resources
kubectl get all -l lynq.sh/lynqnode=<lynqnode-name>
```

#### Resolution [#resolution-2]

```bash
# Check if resources are progressing
kubectl describe <resource-type> <resource-name>

# Review readiness probes
kubectl get pod <pod-name> -o yaml | grep -A 10 readinessProbe

# Check dependencies
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.spec.*.dependIds}'
```

#### Verification [#verification-2]

```bash
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}'
# Should return: True
```

---

### LynqNodeStatusUnknown [#lynqnodestatusunknown]

**Alert Name:** `LynqNodeStatusUnknown`
**Severity:** Critical
**Threshold:** `lynqnode_condition_status{type="Ready"} == 2` for 10+ minutes

#### Description [#description-3]

LynqNode status is Unknown, indicating potential controller or API server communication issues.

#### Symptoms [#symptoms-3]

- `Ready` condition status is `Unknown`
- Status updates not propagating
- Controller may be unreachable or crashed

#### Diagnosis [#diagnosis-3]

```bash
# Check controller pods
kubectl get pods -n lynq-system

# Check controller logs
kubectl logs -n lynq-system -l control-plane=controller-manager --tail=100

# Check API server connectivity
kubectl get --raw /healthz
```

#### Resolution [#resolution-3]

```bash
# Restart controller if unhealthy
kubectl rollout restart deployment -n lynq-system lynq-controller-manager

# Check for resource pressure
kubectl top pods -n lynq-system

# Review recent changes
kubectl rollout history deployment -n lynq-system lynq-controller-manager
```

#### Verification [#verification-3]

```bash
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}'
# Should return: True (not Unknown)
kubectl get pods -n lynq-system
# All pods should be Running/Ready
```

---

### HubManyNodesFailure [#hubmanynodesfailure]

**Alert Name:** `HubManyNodesFailure`
**Severity:** Critical
**Threshold:** `hub_failed > 5` or `hub_failed / hub_desired > 0.5` for 5+ minutes

#### Description [#description-4]

Hub has widespread node failures (>5 lynqnodes or >50% failure rate), indicating systemic issue affecting multiple lynqnodes.

`hub_failed` (and `status.failed`) counts only nodes that need an operator: nodes with failed or
conflicted resources, or with `Degraded=True` (template, variables or dependency errors). Nodes
that are rolling out or recovering lost pods (`Ready=False`, `Degraded=False`) are counted in
neither `hub_ready` nor `hub_failed`, so a spot drain does not raise this alert.

#### Symptoms [#symptoms-4]

- High number of failed lynqnodes in hub
- Multiple lynqnodes showing similar errors
- Pattern of failures across all lynqnodes

#### Diagnosis [#diagnosis-4]

```bash
# Check hub status
kubectl get lynqhub <hub-name> -o yaml

# List failed nodes
kubectl get lynqnodes -l operator.lynq.sh/hub=<hub-name> \
  --field-selector status.phase=Failed

# Check database connectivity
kubectl logs -n lynq-system -l control-plane=controller-manager | grep -Ei "database|datasource"
```

#### Resolution [#resolution-4]

**For Database Issues:**
```bash
# Verify database connectivity
kubectl get secret <db-secret> -o yaml

# Check database availability
kubectl run mysql-test --rm -it --image=mysql:8 -- \
  mysql -h <db-host> -u <db-user> -p<db-password> -e "SELECT 1"

# Review hub sync interval
kubectl get lynqhub <hub-name> -o jsonpath='{.spec.source.syncInterval}'
```

**For Template Issues:**
```bash
# Check template validity
kubectl get lynqform -l operator.lynq.sh/hub=<hub-name>

# Review template syntax
kubectl get lynqform <template-name> -o yaml

# Validate template rendering
kubectl describe lynqnode <any-failed-node>
```

#### Verification [#verification-4]

```bash
kubectl get lynqhub <hub-name> -o jsonpath='{.status.failed}'
# Should return: 0
kubectl get lynqhub <hub-name> -o jsonpath='{.status.ready}/{.status.desired}'
# Should return equal values
```

---

## Warning Alerts [#warning-alerts]

### LynqNodeResourcesMismatch [#lynqnoderesourcesmismatch]

**Alert Name:** `LynqNodeResourcesMismatch`
**Severity:** Warning
**Threshold:** `lynqnode_resources_ready != lynqnode_resources_desired` (no failures, no conflicts) for 15+ minutes

#### Description [#description-5]

LynqNode's ready resource count doesn't match desired count, but no failures or conflicts are detected (a conflict raises `LynqNodeResourcesConflicted` instead). Reconciliation may be stuck or slow.

#### Diagnosis [#diagnosis-5]

```bash
# Check resource counts
kubectl get lynqnode <lynqnode-name> -o jsonpath='Ready: {.status.readyResources}, Desired: {.status.desiredResources}, Failed: {.status.failedResources}'

# Check if resources are progressing
kubectl get all -l lynq.sh/lynqnode=<lynqnode-name>
```

#### Resolution [#resolution-5]

```bash
# Check for pending resources
kubectl get events --field-selector involvedObject.name=<resource-name>

# Verify dependencies are satisfied
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.spec.*.dependIds}'

# Force reconciliation
kubectl annotate lynqnode <lynqnode-name> operator.lynq.sh/reconcile="$(date +%s)" --overwrite
```

---

### LynqNodeResourcesConflicted [#lynqnoderesourcesconflicted]

**Alert Name:** `LynqNodeResourcesConflicted`
**Severity:** Warning
**Threshold:** `lynqnode_resources_conflicted > 0` for 10+ minutes

#### Description [#description-6]

Node has resources in conflict state, usually indicating ownership conflicts with existing resources.

#### Diagnosis [#diagnosis-6]

```bash
# Check the Conflicted condition
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.conditions[?(@.type=="Conflicted")].message}'

# Conflict count per node, from the metric the alert reads
# lynqnode_resources_conflicted{lynqnode="<lynqnode-name>"}

# Review conflict events
kubectl describe lynqnode <lynqnode-name> | grep Conflict
```

#### Resolution [#resolution-6]

```bash
# Identify conflicting resources
kubectl get events --field-selector reason=ResourceConflict

# Option 1: Delete conflicting resources
kubectl delete <resource-type> <resource-name>

# Option 2: Use unique naming
kubectl edit lynqform <template-name>
# Update nameTemplate: "{{ .uid }}-{{ .planId }}-app"

# Option 3: Change to Force policy
kubectl edit lynqform <template-name>
# Set: conflictPolicy: Force
```

---

### LynqNodeHighConflictRate [#lynqnodehighconflictrate]

**Alert Name:** `LynqNodeHighConflictRate`
**Severity:** Warning
**Threshold:** `rate(lynqnode_conflicts_total[5m]) > 0.1` for 10+ minutes

#### Description [#description-7]

High rate of conflicts detected, indicating recurring ownership or naming issues.

#### Diagnosis [#diagnosis-7]

```bash
# Check conflict rate
kubectl get --raw /metrics | grep lynqnode_conflicts_total

# Identify conflict patterns
kubectl logs -n lynq-system -l control-plane=controller-manager | grep -i conflict
```

#### Resolution [#resolution-7]

```bash
# Review naming templates
kubectl get lynqform <template-name> -o yaml | grep nameTemplate

# Ensure unique names per node
# Use: nameTemplate: "{{ .uid }}-{{ sha1sum .host | trunc 8 }}-app"

# Consider Force policy if appropriate
kubectl patch lynqform <template-name> --type=merge -p '{"spec":{"deployments":[{"conflictPolicy":"Force"}]}}'
```

---

### HubNodesFailure [#hubnodesfailure]

**Alert Name:** `HubNodesFailure`
**Severity:** Warning
**Threshold:** `0 < hub_failed <= 5` for 10+ minutes

#### Description [#description-8]

Hub has some failed nodes (1-5), indicating isolated provisioning issues. A node counts as
failed when it has failed or conflicted resources or is `Degraded`; see
[HubManyNodesFailure](#hubmanynodesfailure).

#### Diagnosis [#diagnosis-8]

```bash
# List nodes with their failure signals
kubectl get lynqnodes -l lynq.sh/hub=<hub-name> \
  -o custom-columns='NAME:.metadata.name,DEGRADED:.status.conditions[?(@.type=="Degraded")].status,FAILED:.status.failedResources'

# Check specific node
kubectl describe lynqnode <failed-lynqnode-name>
```

#### Resolution [#resolution-8]

```bash
# Investigate individual node failures
kubectl logs -n lynq-system -l control-plane=controller-manager | grep <failed-lynqnode-name>

# Check node-specific data
kubectl get lynqnode <failed-lynqnode-name> -o yaml

# Verify database row
# (Connect to database and check node_id row)
```

---

### HubDesiredCountMismatch [#hubdesiredcountmismatch]

**Alert Name:** `HubDesiredCountMismatch`
**Severity:** Warning
**Threshold:** `hub_ready != hub_desired` (no failures) for 20+ minutes

#### Description [#description-9]

Hub's ready node count doesn't match desired count, but no failures detected. The gap is nodes
that are rolling out, recovering lost pods, held back by a LynqForm `maxSkew`, or not created yet.
If a LynqForm rollout is stalled on one of them, `LynqFormRolloutFailed` fires as well and names
the node; otherwise sync may be delayed.

#### Diagnosis [#diagnosis-9]

```bash
# Check hub status
kubectl get lynqhub <hub-name> -o jsonpath='Desired: {.status.desired}, Ready: {.status.ready}, Failed: {.status.failed}'

# List all lynqnodes
kubectl get lynqnodes -l operator.lynq.sh/hub=<hub-name>

# Check sync interval
kubectl get lynqhub <hub-name> -o jsonpath='{.spec.source.syncInterval}'
```

#### Resolution [#resolution-9]

```bash
# Force hub sync
kubectl annotate lynqhub <hub-name> operator.lynq.sh/sync="$(date +%s)" --overwrite

# Check database for new rows
# Verify activate=true for expected nodes

# Review hub controller logs
kubectl logs -n lynq-system -l control-plane=controller-manager | grep "registry.*<hub-name>"
```

---

### LynqFormRolloutFailed [#lynqformrolloutfailed]

**Alert Name:** `LynqFormRolloutFailed`
**Severity:** Warning
**Threshold:** `lynqform_rollout_phase == 2` (Failed) for 5+ minutes

#### Description [#description-10]

A LynqForm rollout (`rollout.maxSkew > 0`) is stalled. An updated node either failed (failed or
conflicted resources, `Degraded`) or has not become Ready since it was updated to the form's new
generation, for longer than `rollout.progressDeadlineSeconds`. The deadline only times LynqForm
changes; a node stuck on a data-only update from the hub (row values changed) raises this alert
once the LynqNode reports it failed, after its resources' `timeoutSeconds`. The node keeps its `maxSkew` slot, so no further node is
updated. Nodes not yet updated keep running the previous template.

A node that completed its update and later regressed (drain, lost pod, `kubectl rollout restart`)
does not cause this alert, including across operator restarts: the operator records a completed
update on the node itself (`lynq.sh/rollout-completed-generation`).

#### Diagnosis [#diagnosis-10]

```bash
# Which nodes stall the rollout, and why
kubectl get lynqform <form-name> -o jsonpath='{.status.rollout.message}'

# Inspect a stalled node and the form's events
kubectl describe lynqnode <node-name>
kubectl get events --field-selector involvedObject.name=<form-name>
```

#### Resolution [#resolution-10]

- Fix what keeps the node from becoming Ready (image, config, capacity), or
- Revert the LynqForm change; the hub updates the stalled node to the new generation and the
  deadline restarts for it.

The rollout resumes on its own once the node is Ready, and a `RolloutRecovered` event is emitted.

#### Verification [#verification-5]

```bash
kubectl get lynqform <form-name> -o jsonpath='{.status.rollout.phase}'
# Should return: InProgress or Complete
```

---

### LynqNodeReconciliationErrors [#lynqnodereconciliationerrors]

**Alert Name:** `LynqNodeReconciliationErrors`
**Severity:** Warning
**Threshold:** Error rate `> 10%` for 10+ minutes

#### Description [#description-11]

High error rate in node reconciliations, indicating controller issues, API problems, or resource contention.

#### Diagnosis [#diagnosis-11]

```bash
# Check error rate
kubectl get --raw /metrics | grep 'lynqnode_reconcile_duration_seconds_count{result="error"}'

# Review controller logs for errors
kubectl logs -n lynq-system -l control-plane=controller-manager --tail=200 | grep -i error

# Check API server health
kubectl get --raw /healthz
kubectl get --raw /readyz
```

#### Resolution [#resolution-11]

```bash
# Check controller resource usage
kubectl top pods -n lynq-system

# Increase controller resources if needed
kubectl edit deployment -n lynq-system lynq-controller-manager

# Review concurrent reconciliation settings
kubectl get deployment -n lynq-system lynq-controller-manager -o yaml | grep concurrent
```

---

### LynqNodeReconciliationSlow [#lynqnodereconciliationslow]

**Alert Name:** `LynqNodeReconciliationSlow`
**Severity:** Warning
**Threshold:** P95 duration `> 30s` for 15+ minutes

#### Description [#description-12]

Slow reconciliation detected (P95 > 30s), indicating performance issues, resource contention, or complex configurations.

#### Diagnosis [#diagnosis-12]

```bash
# Check reconciliation duration
kubectl get --raw /metrics | grep lynqnode_reconcile_duration_seconds

# Identify slow nodes
kubectl get lynqnodes --sort-by='.status.lastReconcileTime'

# Check for large templates
kubectl get lynqforms -o json | jq '.items[] | {name: .metadata.name, resources: (.spec | [.deployments, .services, .configMaps] | flatten | length)}'
```

#### Resolution [#resolution-12]

```bash
# Optimize template complexity
# - Reduce resource count per node
# - Use efficient dependency chains
# - Avoid unnecessary waitForReady

# Increase concurrency
kubectl patch deployment -n lynq-system lynq-controller-manager \
  --type=json -p='[{"op": "add", "path": "/spec/template/spec/containers/0/args/-", "value": "--node-concurrency=20"}]'

# Consider sharding by namespace
# Deploy multiple operators with namespace filters
```

---

### HighApplyFailureRate [#highapplyfailurerate]

**Alert Name:** `HighApplyFailureRate`
**Severity:** Warning
**Threshold:** Apply failure rate `> 20%` for 10+ minutes

#### Description [#description-13]

High failure rate for resource applies, indicating template issues or RBAC permission problems.

#### Diagnosis [#diagnosis-13]

```bash
# Check apply metrics
kubectl get --raw /metrics | grep apply_attempts_total

# Identify failing resource types
kubectl logs -n lynq-system -l control-plane=controller-manager | grep "Failed to apply"

# Check RBAC for resource types
kubectl auth can-i create deployment --as=system:serviceaccount:lynq-system:lynq
```

#### Resolution [#resolution-13]

```bash
# Verify RBAC permissions
kubectl describe clusterrole lynq-role

# Add missing permissions
kubectl edit clusterrole lynq-role

# Validate resource templates
kubectl get lynqform <template-name> -o yaml

# Check for API deprecations
kubectl api-resources | grep <resource-kind>
```

---

## Info Alerts [#info-alerts]

### LynqNodeNewConflictsDetected [#lynqnodenewconflictsdetected]

**Alert Name:** `LynqNodeNewConflictsDetected`
**Severity:** Info
**Threshold:** `increase(lynqnode_conflicts_total[5m]) > 0` for 2+ minutes

#### Description [#description-14]

New conflicts detected in the last 5 minutes. Informational alert for conflict awareness.

#### Diagnosis [#diagnosis-14]

```bash
# Check recent conflicts
kubectl get events --sort-by='.lastTimestamp' | grep Conflict | head -20

# View conflict details
kubectl describe lynqnode <lynqnode-name> | grep -A 5 Conflict
```

#### Resolution [#resolution-14]

If conflicts persist, escalate to LynqNodeResourcesConflicted or LynqNodeHighConflictRate resolution procedures.

## See Also [#see-also]

- [Monitoring](/docs/operate/monitoring) — metrics catalog, events reference, alert overview
- [Troubleshooting](/docs/operate/troubleshooting) — symptom-based diagnosis (non-alert issues)
- [Performance](/docs/operate/performance) — scaling and tuning
- [Prometheus alerts config](https://github.com/k8s-lynq/lynq/blob/main/config/prometheus/alerts.yaml)