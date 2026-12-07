# Troubleshooting (/docs/operate/troubleshooting)

Organized by symptom. Find the section that matches what you observe, then follow the diagnosis steps.

## Quick Diagnosis [#quick-diagnosis]

```
What do you see?
│
├─ Operator pod not starting / crashing
│  └─ → TLS / cert-manager
│
├─ Operator running, but no LynqNodes created
│  ├─ Hub status empty or desired=0
│  │  └─ → Hub sync failures
│  └─ Hub looks right, no nodes anyway
│     └─ → Hub sync failures (activate column)
│
├─ LynqNodes exist, resources not created
│  ├─ TemplateRenderError event
│  │  └─ → Template errors
│  ├─ ResourceConflict event
│  │  └─ → Conflict resolution
│  └─ DependencySkipped event
│     └─ → Dependency failures
│
├─ Resources exist but not ready
│  └─ → Readiness / degraded nodes
│
├─ LynqNode stuck Terminating
│  └─ → Stuck finalizer
│
└─ Slow provisioning / OOMKilled
   └─ → Performance
```

## TLS / cert-manager [#tls--cert-manager]

**Symptom:** Operator pod crashes with:
```
open /tmp/k8s-webhook-server/serving-certs/tls.crt: no such file or directory
```

cert-manager is required. Lynq's admission webhooks need TLS certificates that cert-manager provisions automatically.

**Check cert-manager status:**

```bash
kubectl get pods -n cert-manager
kubectl get certificate -n lynq-system
kubectl describe certificate -n lynq-system
```

**Fix A — cert-manager not installed:**

```bash
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml
kubectl wait --for=condition=Available --timeout=300s -n cert-manager \
  deployment/cert-manager \
  deployment/cert-manager-webhook \
  deployment/cert-manager-cainjector
```

**Fix B — cert-manager installed but certificate not ready:**

```bash
kubectl logs -n cert-manager -l app=cert-manager | tail -30
kubectl rollout restart -n lynq-system deployment/lynq-controller-manager
```

## Hub Sync Failures [#hub-sync-failures]

### No LynqNodes created at all [#no-lynqnodes-created-at-all]

**Check hub status:**

```bash
kubectl get lynqhub <name> -n lynq-system -o yaml
```

A healthy hub shows:
```yaml
status:
  conditions:
  - type: Ready
    status: "True"
    reason: SyncSuccess
    message: "Successfully synced 5 nodes from database"
  desired: 10          # activeRows × referencingForms
  ready: 10
  referencingTemplates: 2
  lastSyncTime: "2024-01-15T10:30:00Z"
```

A failing hub shows:
```yaml
status:
  conditions:
  - type: Ready
    status: "False"
    reason: DatabaseConnectionFailed
    message: "Failed to connect to database: connection refused"
  desired: 0
  lastSyncTime: "2024-01-15T10:25:00Z"  # stale
```

**Check operator logs:**

```bash
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep -i "hub\|sync\|query\|error"
```

### Failed datasource reads [#failed-datasource-reads]

Check events on the affected hub with `kubectl describe lynqhub <name> -n <namespace>`. A read error preserves existing LynqNodes. For PostgreSQL, check the Secret in the hub namespace, TLS hostname and trust chain, and the exact schema and table name. For SQLite, check the file and directory mounts on the running manager and the availability of any live WAL files. See the [datasource guide](/docs/guides/datasource).

### Connection refused (MySQL example) [#connection-refused-mysql-example]

```bash
# Test from inside the cluster
kubectl run mysql-test --rm -it --image=mysql:8 -- \
  mysql -h mysql.default.svc.cluster.local -u node_reader -p

# Verify the Secret
kubectl describe secret mysql-credentials -n <hub-namespace>

# Check network reachability from operator
kubectl exec -n lynq-system deployment/lynq-controller-manager -- \
  nc -zv <mysql-host> 3306
```

### Active rows exist but desired=0 [#active-rows-exist-but-desired0]

```bash
# Check what Lynq sees in the activate column
kubectl exec -it deployment/mysql -n <ns> -- \
  mysql -u node_reader -p -e "SELECT node_id, is_active FROM node_configs LIMIT 10"
```

Accepted truthy values for `activate`: `1`, `true`, `TRUE`, `True`, `yes`, `YES`, `Yes`. Any other value — including string `"active"` — is treated as inactive. Use a view in your datasource to normalize the values. See [Datasource Views](/docs/guides/mysql-views).

### Wrong desired count (multi-form) [#wrong-desired-count-multi-form]

```bash
kubectl get lynqhub <name> -o jsonpath='{.status}'
# "referencingTemplates" should match number of forms pointing at this hub

kubectl get lynqforms -o jsonpath='{.items[*].spec.hubId}'
# All forms should match the hub name exactly
```

## Template Errors [#template-errors]

**Symptom:** `TemplateRenderError` event, no resources created.

```bash
kubectl describe lynqnode <name>
# Events section — look for TemplateRenderError
```

**Common causes:**

| Log message | Cause | Fix |
|-------------|-------|-----|
| `map has no entry for key "planId"` | Template uses `.planId` but it's not in `extraValueMappings` | Add `planId: <column>` to `extraValueMappings` |
| `failed to parse template` | Invalid Go template syntax | Check for unmatched `{{}}` or missing `end` |
| `function "myFunc" not defined` | Unknown template function | Use a [supported function](/docs/guides/template-functions) |

**Verify variables reach the node:**

```bash
kubectl get lynqnode <name> -o jsonpath='{.metadata.annotations}' | jq
# Look for lynq.sh/uid and any custom variable annotations
```

## Conflict Resolution [#conflict-resolution]

**Symptom:** LynqNode shows `DEGRADED=true`; `ResourceConflict` event.

```bash
kubectl describe lynqnode <name>
# "Deployment default/acme-app managed by 'helm', not 'lynq'"
```

**Find the owner:**

```bash
kubectl get deployment <resource-name> -o yaml | grep -A10 managedFields
```

**Resolution options:**

| Option | When to use | Action |
|--------|-------------|--------|
| Delete the resource | It should be Lynq-managed going forward | `kubectl delete deployment <name>` |
| Switch to `Force` | Lynq should take ownership | Edit LynqForm `conflictPolicy: Force` |
| Rename the resource | Keep both resources | Change `nameTemplate` to a unique value |
| Remove from LynqForm | Keep the existing resource, stop managing | Remove the block from the form |

After choosing a resolution, trigger reconciliation:

```bash
kubectl annotate lynqnode <name> -n lynq-system \
  lynq.sh/force-reconcile=$(date +%s) --overwrite
```

See [Policy Operations](/docs/guides/change-policies) for step-by-step conflict runbooks.

## Dependency Failures [#dependency-failures]

**Symptom:** `DependencySkipped` event; some resources not created.

```bash
kubectl describe lynqnode <name>
kubectl get lynqnode <name> -o jsonpath='{.status.skippedResources}'
```

**Two distinct states:**

- **Blocked (no event):** A dependency is still starting up. Lynq silently waits — this is normal. Check the dependency's own status:
  ```bash
  kubectl get deployment <dep-name> -o jsonpath='{.status.conditions[?(@.type=="Available")].status}'
  ```

- **Skipped (DependencySkipped event):** A dependency actually failed (apply error or timeout). Fix the failing dependency first, or set `skipOnDependencyFailure: false` on the dependent resource to let it proceed regardless.

## Readiness / Degraded Nodes [#readiness--degraded-nodes]

**Symptom:** `readyResources < desiredResources`; `Ready=False` with reason `NotAllResourcesReady`.

Not-ready alone does **not** degrade a node: `Degraded` stays `False` (reason `Healthy`) while resources roll out or recover lost pods. `Degraded=True` means something needs an operator — failed or conflicted resources, or template/variables/dependency errors. A node that stays not ready is caught by the `LynqNodeNotReady` alert (`Ready` condition false for 15 minutes), not by `LynqNodeDegraded`. The `ResourcesNotReady` degraded reason is no longer emitted.

```bash
kubectl get lynqnode <name> -o jsonpath='{.status.readyResources}/{.status.desiredResources}'
kubectl get events --field-selector involvedObject.name=<name> --sort-by='.lastTimestamp'
```

**Check the specific resource:**

```bash
# Deployments
kubectl rollout status deployment/<name> --timeout=10s
kubectl get deployment <name> -o jsonpath='{.spec.replicas} desired, {.status.updatedReplicas} updated, {.status.availableReplicas} available, {.status.replicas} total'
kubectl logs deployment/<name> --tail=30

# Jobs
kubectl get job <name> -o jsonpath='{.status.succeeded}'

# General pod status
kubectl get pods -l lynq.sh/node=<lynqnode-name>
kubectl describe pod <pod-name>
```

**Increase timeout if the resource is slow to start:**

```yaml
deployments:
  - id: app
    timeoutSeconds: 600  # default is 300
```

**The `Ready` condition returns to `True` automatically** once all resources reach ready state. Status updates every 30 seconds (plus immediately on child resource changes).

### Symptom: `Resource not ready after timeout` — when does a resource time out? [#symptom-resource-not-ready-after-timeout--when-does-a-resource-time-out]

```
Resource not ready after timeout, marking as failed
  id=core-api  name=acme-api-123  elapsed=1m2s  timeout=1m0s
```

`timeoutSeconds` measures one thing: **a change Lynq applied never became Ready**. The clock starts at `lynq.sh/apply-start-time` on the child resource (stamped when Lynq applies a changed desired object, preserved across reconciles so a rolling update accumulates elapsed time) and never earlier than the moment Lynq applied a write that changed the resource's `.spec`.

- **A resource that was Ready after Lynq's last change and later drops out of it** (lost pod, node drain, eviction, external `kubectl rollout restart`) is reported not ready — `Ready=False`, `Degraded=False` — and never timed out. Its workload controller is already recovering it. The only failure verdict for it is the workload controller's own: a Deployment whose `Progressing` condition is `False` with reason `ProgressDeadlineExceeded` is marked failed (event `ProgressDeadlineExceeded`). Such a resource also keeps letting its dependents be applied and drift-corrected.
- **A rollout Lynq starts is timed afresh**, including a periodic force-reapply that reverts external drift on a resource whose `applied-hash` did not change: if that write changes the resource's `.spec`, any earlier Ready observation no longer counts, the resource gets `timeoutSeconds` from that write, and dependents wait for it again. A force-reapply that changes nothing keeps the previous verdict. Because Lynq compares against its cached copy of the resource, a write that lands on a resource changed more recently than that copy (its `metadata.generation` moved by two or more) is also treated as a new rollout — Lynq cannot rule one out, so it times the resource rather than risk never timing it.
- **A change Lynq applies that does not change `.spec` starts no rollout.** Changing only a resource's labels or annotations in the LynqForm re-stamps `lynq.sh/apply-start-time`, but a resource recovering from a disruption at that moment (for example mid `kubectl rollout restart`) is still judged as recovering, not timed from the new stamp. Do not read a Deployment's `metadata.generation` as evidence of a rollout here: Kubernetes also bumps it when the Deployment's annotations change, so such a metadata-only apply moves it without rolling any pods. Only resources with neither a `.spec` nor a `metadata.generation` treat a new `apply-start-time` as a new rollout.
- **After a controller restart** Lynq has no readiness history. A not-ready resource gets one full `timeoutSeconds` from the moment the new process first sees it not ready, so a restart can delay failure detection but not cause a false one.

**Diagnose:**

```bash
# When did Lynq last change the resource, and what does its workload controller say?
kubectl get deploy <name> -o jsonpath='{.metadata.annotations.lynq\.sh/apply-start-time}{"\n"}'
kubectl get deploy <name> -o jsonpath='{range .status.conditions[*]}{.type}={.status} ({.reason}) lastTransitionTime={.lastTransitionTime}{"\n"}{end}'

# Are pods actually unhealthy now?
kubectl get pods -l app=<name> -o wide
kubectl describe pod <unhealthy-pod>
```

If pods are restarting (CrashLoopBackOff, liveness-probe failure, image pull failure, OOMKilled), fix the underlying issue: the timeout fired because Lynq's change never became healthy.

**If the resource is large or rolling slowly**, raise `timeoutSeconds`:

```yaml
deployments:
  - id: app
    timeoutSeconds: 600  # default is 300
```

### Symptom: Burst of reconcile activity after every controller restart [#symptom-burst-of-reconcile-activity-after-every-controller-restart]

On restart, every LynqNode the controller observes has `status.lastFullReconcileAt == nil` (from its first observation in this process). The controller treats nil as **"stamp `now` as the baseline; defer the first force-reapply by one full `ForceReapplyInterval`"** — explicitly so it does NOT force-reapply every node at once.

You'll briefly see one stamp-only status update per LynqNode during the warm-up window (status writes only — no child-resource writes). This is expected and harmless.

### Symptom: `kubectl edit` to a child resource doesn't auto-revert immediately [#symptom-kubectl-edit-to-a-child-resource-doesnt-auto-revert-immediately]

Lynq skips the apply while the object's `lynq.sh/applied-hash` annotation matches what it would apply. An edit that keeps the annotation, such as `kubectl scale`, is therefore not reverted on the next reconcile, even though it moves `metadata.generation`. It is corrected on the next periodic force-reapply (`ForceReapplyInterval`, default 10 minutes), which re-applies every field Lynq sets.

An edit made with `kubectl patch` (or any write that records its own field manager in `managedFields`) is different: that manager now owns the field. With the default `conflictPolicy: Stuck`, the periodic re-apply fails with a `ResourceConflict` event (`conflict with "kubectl-patch" … .spec.replicas`), the edit stays, and the LynqNode reports the resource as conflicted (`Conflicted=True`, `Degraded=True`). Lynq retries the apply on every reconcile (about every 30 seconds) while it fails, so the condition clears within one reconcile of the fix. Until then, as for any standing conflict, every retry emits a `ResourceConflict` event and counts in `lynqnode_conflicts_total`, the resource's dependents are skipped (`DependencySkipped`), and the LynqHub counts the node as failed, which stalls a LynqForm rollout that reaches it. After a controller restart the conflict shows again at the next periodic force-reapply. Set `conflictPolicy: Force` on the resource to have Lynq take the field back, or undo the edit yourself.

An edit that removes or changes `lynq.sh/applied-hash` is re-applied on the next reconcile. To trigger correction sooner, strip the annotation:

```bash
kubectl annotate <kind>/<name> -n <ns> lynq.sh/applied-hash- --overwrite
```

## Stuck Finalizer [#stuck-finalizer]

**Symptom:** LynqNode stuck in `Terminating`.

```bash
kubectl get lynqnode <name> -o jsonpath='{.metadata.finalizers}'
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep "Failed to delete"
```

Lynq's finalizer (`lynqnode.operator.lynq.sh/finalizer`) runs resource cleanup before the CR is removed. If the operator is crashing or the cleanup is failing, investigate the logs first.

**Force-remove the finalizer only as a last resort** (may leave orphaned resources):

```bash
kubectl patch lynqnode <name> -p '{"metadata":{"finalizers":[]}}' --type=merge
```

## Orphaned Resources [#orphaned-resources]

**Symptom:** Resources remain after removing them from a LynqForm template.

This is **expected behavior** when `deletionPolicy: Retain` is set. Retained resources receive orphan markers and stay in the cluster intentionally.

```bash
# Find all retained resources
kubectl get all -A -l lynq.sh/orphaned=true

# Check if a specific resource is orphaned by design
kubectl get deployment <name> -o jsonpath='{.metadata.labels.lynq\.sh/orphaned}'
```

If a resource should have been deleted but wasn't, check the LynqForm's `deletionPolicy`:

```bash
kubectl get lynqform <form-name> -o yaml | grep -A2 deletionPolicy
# Should be Delete, not Retain
```

Force reconciliation to pick up the change:

```bash
kubectl annotate lynqnode <name> -n lynq-system \
  lynq.sh/force-reconcile=$(date +%s) --overwrite
```

## Performance [#performance]

### Slow provisioning [#slow-provisioning]

```bash
# Check reconciliation duration in logs
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep "Reconciliation completed" | tail -20

# Disable readiness waits for fast resources (Services, ConfigMaps)
# waitForReady: false
```

Increase concurrency for large deployments:

```yaml
args:
- --node-concurrency=20
- --form-concurrency=10
- --hub-concurrency=5
```

### OOMKilled / high CPU [#oomkilled--high-cpu]

```bash
kubectl top pod -n lynq-system
kubectl logs -n lynq-system deployment/lynq-controller-manager --previous
```

Increase resource limits in `config/manager/manager.yaml`:

```yaml
resources:
  limits:
    cpu: 2000m
    memory: 2Gi
```

Or reduce concurrency to limit parallel work:

```yaml
args:
- --node-concurrency=5
- --form-concurrency=3
```

## Log Patterns Reference [#log-patterns-reference]

```bash
# All errors
kubectl logs -n lynq-system deployment/lynq-controller-manager --tail=100 | grep -i error

# Failed reconciliations
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep "Reconciliation failed"

# Template errors
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep -E "(map has no entry|failed to render)"

# Conflict errors
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep -i conflict

# Dependency issues
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep -E "(DependencySkipped|cycle detected)"

# Follow live
kubectl logs -n lynq-system deployment/lynq-controller-manager -f --timestamps
```

| Log pattern | Meaning | Fix |
|-------------|---------|-----|
| `map has no entry for key "X"` | Template uses undefined variable | Add `X` to `extraValueMappings` |
| `dependency cycle detected: A -> B -> A` | Circular dependency | Refactor to break cycle |
| `conflict: field manager lynq conflicts` | Another controller owns this field | Use `conflictPolicy: Force` or delete resource |
| `timed out waiting for resource` | Resource didn't become ready in time | Check pod logs, increase `timeoutSeconds` |
| `DependencySkipped` | Dependency failed; resource skipped | Fix the failing dependency |
| `failed to parse template` | Go template syntax error | Check for unmatched `{{}}`, missing `end` |

## Getting Help [#getting-help]

1. `kubectl describe lynqnode <name>` — events are the fastest first signal
2. `kubectl get lynqhub <name> -o yaml` — check `status.conditions`
3. Operator logs (see patterns above)
4. [GitHub Issues](https://github.com/k8s-lynq/lynq/issues) — include operator version, K8s version, CRD YAML, and logs