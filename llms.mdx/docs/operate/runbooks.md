# Alert Runbooks (/docs/operate/runbooks)

Each Lynq Prometheus alert has a runbook here with its likely causes, the commands that confirm the cause, and the steps that resolve it.

## Overview [#overview]

Every alert in `config/prometheus/alerts.yaml`, with the expression that fires it. Each name links to its runbook below.

<AlertsTable />

---

## Critical Alerts [#critical-alerts]

### LynqNodeDegraded [#lynqnodedegraded]

**Alert Name**: `LynqNodeDegraded`
**Severity**: Critical
**Threshold**: `lynqnode_degraded_status > 0` for 5+ minutes

#### Description [#description]

The LynqNode has `Degraded=True`: the operator cannot reconcile some of its resources without your help.

#### Symptoms [#symptoms]

- LynqNode's `Ready` condition is `False`
- The `Degraded` condition's `reason` names the cause ([what each reason means](/docs/reference/conditions)): `kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.conditions[?(@.type=="Degraded")].reason}'`
- Resources may be partially applied or stuck
- Events show template, conflict, or dependency errors

#### Possible Causes [#possible-causes]

1. **Template rendering errors**: missing variables, syntax errors, type conversion failures.
2. **Dependency cycles**: resources that depend on each other in a loop.
3. **Resource conflicts**: a resource exists with a different owner (`ConflictPolicy: Stuck`).
4. **External dependencies**: missing ConfigMaps, Secrets or Namespaces.
5. **RBAC**: the operator lacks a permission.
6. **Failed lifecycle hook**: a hook Job failed under `failurePolicy: Fail` (reason `HookFailed`). See [LynqHookFailed](#lynqhookfailed).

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

[How to debug a Degraded LynqNode](/blog/debug-degraded-lynqnode) works through a template typo, a field conflict and a missing image on a real cluster.

**For Template Errors**:
```bash
# Check LynqHub extraValueMappings
kubectl get lynqhub <hub-name> -o yaml

# Verify LynqForm syntax
kubectl get lynqform <template-name> -o yaml
```

**For Dependency Cycles**:
```bash
# Review dependIds configuration
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.spec..dependIds}'

# Remove circular dependencies in template
kubectl edit lynqform <template-name>
```

**For Resource Conflicts**:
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

**Alert Name**: `LynqNodeResourcesFailed`
**Severity**: Critical
**Threshold**: `lynqnode_resources_failed > 0` for 5+ minutes

#### Description [#description-1]

One or more of the node's resources failed: the apply was rejected, or the resource did not become Ready within its `timeoutSeconds`.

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

**For Apply Failures**:
```bash
# Check RBAC permissions
kubectl auth can-i create <resource-type> --as=system:serviceaccount:lynq-system:lynq-controller-manager

# Review resource spec in template
kubectl get lynqform <template-name> -o yaml
```

**For Readiness Timeouts**:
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

**Alert Name**: `LynqNodeNotReady`
**Severity**: Critical
**Threshold**: `lynqnode_condition_status{type="Ready"} == 0` for 15+ minutes

#### Description [#description-2]

The node has had `Ready=False` for 15 minutes.

#### Symptoms [#symptoms-2]

- `Ready` condition is `False`
- Resources may be pending, creating, or failing health checks
- LynqNode status shows ongoing reconciliation
- `Ready` reason is `HookRunning`: an apply hook Job is still running; see [LynqHookRunningLong](#lynqhookrunninglong)

#### Diagnosis [#diagnosis-2]

```bash
# Check Ready condition
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.conditions[?(@.type=="Ready")]}'

# Check resource readiness
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.readyResources}/{.status.desiredResources}'

# Identify slow resources
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.appliedResources}'
```

#### Resolution [#resolution-2]

```bash
# Check if resources are progressing
kubectl describe <resource-type> <resource-name>

# Review readiness probes
kubectl get pod <pod-name> -o yaml | grep -A 10 readinessProbe

# Check dependencies
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.spec..dependIds}'
```

#### Verification [#verification-2]

```bash
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}'
# Should return: True
```

---

### LynqNodeStatusUnknown [#lynqnodestatusunknown]

**Alert Name**: `LynqNodeStatusUnknown`
**Severity**: Critical
**Threshold**: `lynqnode_condition_status{type="Ready"} == 2` for 10+ minutes

#### Description [#description-3]

The node's `Ready` condition is `Unknown`. Possible causes: the controller is not running, or it cannot reach the API server.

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

**Alert Name**: `HubManyNodesFailure`
**Severity**: Critical
**Threshold**: `hub_failed > 5` or `hub_failed / hub_desired > 0.5` for 5+ minutes

#### Description [#description-4]

More than 5 of the hub's LynqNodes, or more than half of them, are failed. A cause shared by many nodes is likely, such as the datasource or the LynqForm.

`hub_failed` (and `status.failed`) counts only nodes that need an operator: nodes with failed or
conflicted resources, or with `Degraded=True` (template, variables or dependency errors, or a
failed lifecycle hook, `HookFailed`). Nodes
that are rolling out or recovering lost pods (`Ready=False`, `Degraded=False`) are counted in
neither `hub_ready` nor `hub_failed`, so a spot drain does not raise this alert.

#### Symptoms [#symptoms-4]

- Many failed LynqNodes in one hub
- The failed nodes show the same error

#### Diagnosis [#diagnosis-4]

```bash
# Check hub status
kubectl get lynqhub <hub-name> -o yaml

# List the hub's nodes; failed ones show Conflicted=True or a failure reason under CONDITIONS
kubectl get lynqnodes -l lynq.sh/hub=<hub-name>

# Check database connectivity
kubectl logs -n lynq-system -l control-plane=controller-manager --tail=-1 | grep -Ei "database|datasource"
```

#### Resolution [#resolution-4]

**For Database Issues**:
```bash
# Verify database connectivity
kubectl get secret <db-secret> -o yaml

# Check database availability (MySQL example; see the datasource guide for the others)
kubectl run mysql-test --rm -it --image=mysql:8 -- \
  mysql -h <db-host> -u <db-user> -p<db-password> -e "SELECT 1"

# Review hub sync interval
kubectl get lynqhub <hub-name> -o jsonpath='{.spec.source.syncInterval}'
```

**For Template Issues**:
```bash
# List the forms that reference this hub
kubectl get lynqforms -o jsonpath='{range .items[?(@.spec.hubId=="<hub-name>")]}{.metadata.name}{"\n"}{end}'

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

**Alert Name**: `LynqNodeResourcesMismatch`
**Severity**: Warning
**Threshold**: `lynqnode_resources_ready != lynqnode_resources_desired` (no failures, no conflicts) for 15+ minutes

#### Description [#description-5]

The LynqNode's ready resource count differs from its desired count, with no failed or conflicted resources. (A conflict raises `LynqNodeResourcesConflicted` instead.) Reconciliation may be stuck or slow.

#### Diagnosis [#diagnosis-5]

```bash
# Check resource counts
kubectl get lynqnode <lynqnode-name> -o jsonpath='Ready: {.status.readyResources}, Desired: {.status.desiredResources}, Failed: {.status.failedResources}'

# Check if resources are progressing
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.status.appliedResources}'
```

#### Resolution [#resolution-5]

```bash
# Check for pending resources
kubectl get events --field-selector involvedObject.name=<resource-name>

# Verify dependencies are satisfied
kubectl get lynqnode <lynqnode-name> -o jsonpath='{.spec..dependIds}'

# Force reconciliation
kubectl annotate lynqnode <lynqnode-name> operator.lynq.sh/reconcile="$(date +%s)" --overwrite
```

---

### LynqNodeResourcesConflicted [#lynqnoderesourcesconflicted]

**Alert Name**: `LynqNodeResourcesConflicted`
**Severity**: Warning
**Threshold**: `lynqnode_resources_conflicted > 0` for 10+ minutes

#### Description [#description-6]

The node has resources in conflict: a resource with the same name exists and another owner or field manager holds it.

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

**Alert Name**: `LynqNodeHighConflictRate`
**Severity**: Warning
**Threshold**: `rate(lynqnode_conflicts_total[5m]) > 0.1` for 10+ minutes

#### Description [#description-7]

Conflicts recur at more than 0.1 per second, which points to a standing ownership or naming problem.

#### Diagnosis [#diagnosis-7]

```bash
# Check conflict rate, in Prometheus
# sum by (lynqnode, resource_kind) (rate(lynqnode_conflicts_total[5m]))

# Identify conflict patterns
kubectl logs -n lynq-system -l control-plane=controller-manager --tail=-1 | grep -i conflict
```

#### Resolution [#resolution-7]

```bash
# Review naming templates
kubectl get lynqform <template-name> -o yaml | grep nameTemplate

# Ensure unique names per node
# Use: nameTemplate: "{{ .uid }}-{{ sha1sum .host | trunc 8 }}-app"

# Consider Force policy if appropriate. 0 is the index of the resource in spec.deployments
kubectl patch lynqform <template-name> --type=json -p '[{"op":"add","path":"/spec/deployments/0/conflictPolicy","value":"Force"}]'
```

---

### HubNodesFailure [#hubnodesfailure]

**Alert Name**: `HubNodesFailure`
**Severity**: Warning
**Threshold**: `0 < hub_failed <= 5` for 10+ minutes

#### Description [#description-8]

Between 1 and 5 of the hub's nodes are failed. A node counts as failed when it has failed or
conflicted resources or is `Degraded` (see [HubManyNodesFailure](#hubmanynodesfailure)).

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
kubectl logs -n lynq-system -l control-plane=controller-manager --tail=-1 | grep <failed-lynqnode-name>

# Check node-specific data
kubectl get lynqnode <failed-lynqnode-name> -o yaml

# Verify database row
# (Connect to database and check node_id row)
```

---

### HubDesiredCountMismatch [#hubdesiredcountmismatch]

**Alert Name**: `HubDesiredCountMismatch`
**Severity**: Warning
**Threshold**: `hub_ready != hub_desired` (no failures) for 20+ minutes

#### Description [#description-9]

The hub's ready node count differs from its desired count, with no failed nodes. The gap is nodes
that are rolling out, recovering lost pods, held back by a LynqForm `maxSkew`, or not created yet.
If a LynqForm rollout is stalled on one of them, `LynqFormRolloutFailed` also fires and names the
node. Otherwise the sync may be delayed.

#### Diagnosis [#diagnosis-9]

```bash
# Check hub status
kubectl get lynqhub <hub-name> -o jsonpath='Desired: {.status.desired}, Ready: {.status.ready}, Failed: {.status.failed}'

# List all lynqnodes
kubectl get lynqnodes -l lynq.sh/hub=<hub-name>

# Check sync interval
kubectl get lynqhub <hub-name> -o jsonpath='{.spec.source.syncInterval}'
```

#### Resolution [#resolution-9]

```bash
# A hub syncs every syncInterval. To sync all hubs now, restart the operator
kubectl rollout restart deployment -n lynq-system lynq-controller-manager

# Check database for new rows
# Verify activate=true for expected nodes

# Review hub controller logs
kubectl logs -n lynq-system -l control-plane=controller-manager --tail=-1 | grep '"LynqHub":{"name":"<hub-name>"'
```

---

### LynqFormRolloutFailed [#lynqformrolloutfailed]

**Alert Name**: `LynqFormRolloutFailed`
**Severity**: Warning
**Threshold**: `lynqform_rollout_phase == 2` (Failed) for 5+ minutes

#### Description [#description-10]

A LynqForm rollout (`rollout.maxSkew > 0`) is stalled. An updated node either failed (failed or
conflicted resources, `Degraded`), or has not become Ready within `rollout.progressDeadlineSeconds`
of its update to the form's new generation.

The deadline times only LynqForm changes. A node stuck on a data-only update from the hub (row
values changed) raises this alert once the LynqNode reports it failed, after its resources'
`timeoutSeconds`.

The node keeps its `maxSkew` slot and can reuse it for a corrected database row. Other nodes
wait for a free slot and keep running the previous template until their update starts.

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

- Fix what keeps the node from becoming Ready (image, config, capacity).
- Or revert the LynqForm change. The hub updates the stalled node to the new generation, and the
  deadline restarts for it.

Once the node is Ready, the rollout resumes and the LynqForm controller emits a `RolloutRecovered` event.

#### Verification [#verification-5]

```bash
kubectl get lynqform <form-name> -o jsonpath='{.status.rollout.phase}'
# Should return: InProgress or Complete
```

---

### LynqNodeReconciliationErrors [#lynqnodereconciliationerrors]

**Alert Name**: `LynqNodeReconciliationErrors`
**Severity**: Warning
**Threshold**: Error rate `> 10%` for 10+ minutes

#### Description [#description-11]

More than 10% of LynqNode reconciles return an error. Possible causes are controller problems, API server errors or resource contention.

#### Diagnosis [#diagnosis-11]

```bash
# Check error rate, in Prometheus
# sum by (result) (rate(lynqnode_reconcile_duration_seconds_count[5m]))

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

# Review concurrent reconciliation settings (--node-concurrency; no flag means the default)
kubectl get deployment -n lynq-system lynq-controller-manager -o jsonpath='{.spec.template.spec.containers[0].args}'
```

---

### LynqNodeReconciliationSlow [#lynqnodereconciliationslow]

**Alert Name**: `LynqNodeReconciliationSlow`
**Severity**: Warning
**Threshold**: P95 duration `> 30s` for 15+ minutes

#### Description [#description-12]

The 95th percentile of successful LynqNode reconciles takes more than 30 seconds. Possible causes are resource contention or LynqForms with many resources.

#### Diagnosis [#diagnosis-12]

```bash
# Check reconciliation duration (P95), in Prometheus
# histogram_quantile(0.95, sum by (le) (rate(lynqnode_reconcile_duration_seconds_bucket[5m])))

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
```

---

### HighApplyFailureRate [#highapplyfailurerate]

**Alert Name**: `HighApplyFailureRate`
**Severity**: Warning
**Threshold**: Apply failure rate `> 20%` for 10+ minutes

#### Description [#description-13]

More than 20% of applies for a resource kind fail. Possible causes are template errors or a missing RBAC permission.

#### Diagnosis [#diagnosis-13]

```bash
# Check apply metrics, in Prometheus
# sum by (kind, result) (rate(apply_attempts_total[5m]))

# Identify failing resource types
kubectl logs -n lynq-system -l control-plane=controller-manager --tail=-1 | grep "Failed to apply"

# Check RBAC for resource types
kubectl auth can-i create deployment --as=system:serviceaccount:lynq-system:lynq-controller-manager
```

#### Resolution [#resolution-13]

```bash
# Verify RBAC permissions
kubectl describe clusterrole lynq-manager-role

# Add missing permissions
kubectl edit clusterrole lynq-manager-role

# Validate resource templates
kubectl get lynqform <template-name> -o yaml

# Check for API deprecations
kubectl api-resources | grep <resource-kind>
```

---

## Info Alerts [#info-alerts]

### LynqNodeNewConflictsDetected [#lynqnodenewconflictsdetected]

**Alert Name**: `LynqNodeNewConflictsDetected`
**Severity**: Info
**Threshold**: `increase(lynqnode_conflicts_total[5m]) > 0` for 2+ minutes

#### Description [#description-14]

A conflict occurred in the last 5 minutes. This alert is informational.

#### Diagnosis [#diagnosis-14]

```bash
# Check recent conflicts
kubectl get events --sort-by='.lastTimestamp' | grep Conflict | head -20

# View conflict details
kubectl describe lynqnode <lynqnode-name> | grep -A 5 Conflict
```

#### Resolution [#resolution-14]

If conflicts persist, follow the [LynqNodeResourcesConflicted](#lynqnoderesourcesconflicted) or [LynqNodeHighConflictRate](#lynqnodehighconflictrate) runbook.

## Lifecycle Hook Alerts [#lifecycle-hook-alerts]

These alerts cover [lifecycle hooks](/docs/concepts/lifecycle-hooks). Lynq does not retry a failed
apply hook by itself; `LynqHookFailed` is the signal to build a retry pipeline on.

### LynqHookFailed [#lynqhookfailed]

**Alert Name:** `LynqHookFailed`
**Severity:** Critical
**Threshold:** `lynqnode_hook_failed > 0` for 1+ minute

#### Description [#description-15]

A hook Job of a LynqNode failed or timed out under `failurePolicy: Fail`, and no new revision or
retry has replaced it.

- `preapply`: the node's new revision is not applied. The node is `Degraded` (`HookFailed`).
- `postapply`: the revision is applied but the node is not `Ready` and is `Degraded`
  (`HookFailed`), so a LynqForm rollout with `maxSkew` keeps its slot and stalls.
- `predelete`, `postdelete`: the node keeps its finalizer; Lynq retries the hook with backoff.
  `LynqDeletionBlockedByHook` fires if it keeps failing.

#### Diagnosis [#diagnosis-15]

```bash
# The Job of the failed run
kubectl get lynqnode <node-name> -n <namespace> -o jsonpath='{.status.hooks.current.job}'

# Its logs and the node's hook events
kubectl logs -n <namespace> job/<job-name>
kubectl describe lynqnode <node-name> -n <namespace>
```

#### Resolution [#resolution-15]

- Fix what made the Job fail (image, credentials, the migration itself).
- Run it again: push a fix to the LynqForm or the row (a new revision runs from `preApply`), or
  request a retry of the same revision:

  ```bash
  kubectl annotate lynqnode <node-name> -n <namespace> lynq.sh/retry-hooks="$(date +%s)" --overwrite
  ```

#### Verification [#verification-6]

```bash
kubectl get lynqnode <node-name> -n <namespace> -o jsonpath='{.status.hooks.phase}'
# Should return: Synced (apply hooks), or the node is gone (delete hooks)
```

---

### LynqDeletionBlockedByHook [#lynqdeletionblockedbyhook]

**Alert Name:** `LynqDeletionBlockedByHook`
**Severity:** Critical
**Threshold:** a `preDelete` or `postDelete` hook has not succeeded for 15+ minutes

#### Description [#description-16]

A LynqNode is being deleted and keeps its finalizer because a delete hook is still running or keeps
failing. Until it succeeds, the node, and anything waiting on it (its namespace, its LynqHub), is
not deleted.

#### Diagnosis [#diagnosis-16]

```bash
kubectl get lynqnode <node-name> -n <namespace> -o jsonpath='{.status.hooks}'
kubectl logs -n <namespace> job/<job-name>
```

#### Resolution [#resolution-16]

- Fix the hook; the next attempt starts after the backoff (at most 5 minutes).
- If what the hook removes is already gone or will be removed by hand, let the deletion finish
  without it:

  ```bash
  kubectl annotate lynqnode <node-name> -n <namespace> lynq.sh/skip-hooks=true
  ```

  The skip is recorded as `HookSkipped` and in `lynqnode_hook_skipped_total{reason="skip-annotation"}`.

#### Verification [#verification-7]

```bash
kubectl get lynqnode <node-name> -n <namespace>
# Should return: NotFound
```

---

### LynqHookRunningLong [#lynqhookrunninglong]

**Alert Name:** `LynqHookRunningLong`
**Severity:** Warning
**Threshold:** a `preApply` or `postApply` hook has been running for 30+ minutes

#### Description [#description-17]

An apply hook Job is still running. A running `preApply` hook holds the node's revision back, and a
newer revision waits for it: Lynq never interrupts a running hook. The hook's `timeoutSeconds`
(default 600) ends it as a failure, so this alert usually means a hook with a long timeout.

#### Diagnosis [#diagnosis-17]

```bash
kubectl get lynqnode <node-name> -n <namespace> -o jsonpath='{.status.hooks.current}'
kubectl get pods -n <namespace> -l job-name=<job-name>
```

#### Resolution [#resolution-17]

- If the Job is stuck (image pull, scheduling), fix the cause or delete its pod.
- If it is slow by design, raise the alert threshold rather than the timeout.

---

### LynqHookSkipped [#lynqhookskipped]

**Alert Name:** `LynqHookSkipped`
**Severity:** Warning
**Threshold:** `increase(lynqnode_hook_skipped_total[10m]) > 0`

#### Description [#description-18]

A hook did not run, or its failure was let through. The `reason` label says why:

| Reason | Meaning |
|---|---|
| `namespace-terminating` | The node's namespace was being deleted, so no Job could be created |
| `skip-annotation` | Someone set `lynq.sh/skip-hooks: "true"` |
| `never-applied` | The node was deleted before it applied anything |
| `ignore-policy` | A hook with `failurePolicy: Ignore` failed |

#### Resolution [#resolution-18]

Check that whatever the hook should have done was done another way, for example that a skipped
`postDelete` hook left no database branch or DNS record behind. To keep delete hooks running when a
namespace is deleted, delete the LynqNodes (or remove the rows) first.

---

## Webhook Certificate Alerts [#webhook-certificate-alerts]

### LynqWebhookCertExpiring [#lynqwebhookcertexpiring]

**Alert Name:** `LynqWebhookCertExpiring`
**Severity:** Warning
**Threshold:** `lynq_webhook_cert_expiry_timestamp_seconds - time() < 90 * 86400` for 1 hour

#### Description [#description-19]

The operator issues its webhook certificate for one year and renews it 120 days before it expires.
With less than 90 days left, renewal has failed for a month. Once the certificate expires, the API
server rejects every LynqHub and LynqForm write. The metric is not reported when cert-manager issues
the certificate.

#### Diagnosis [#diagnosis-18]

```bash
kubectl logs -n lynq-system -l control-plane=controller-manager --tail=-1 | grep webhook-cert
```

#### Resolution [#resolution-19]

The log names the request that fails. A `forbidden` error means that the operator's ClusterRole lacks
a permission: `get` and `patch` on its two webhook configurations, or access to Secrets. The operator
retries every 10 seconds, so no restart is needed. If Secret `lynq-webhook-cert` itself is broken,
delete it and the operator issues a new one. If its key leaked, see
[Replace a leaked key](/docs/operate/troubleshooting#replace-a-leaked-key).

---

## See Also [#see-also]

- [Monitoring](/docs/operate/monitoring): metrics catalog, events and alerts
- [Troubleshooting](/docs/operate/troubleshooting): diagnosis by symptom, for issues no alert covers
- [Performance](/docs/operate/performance): scaling and tuning
- [Prometheus alerts config](https://github.com/k8s-lynq/lynq/blob/main/config/prometheus/alerts.yaml)