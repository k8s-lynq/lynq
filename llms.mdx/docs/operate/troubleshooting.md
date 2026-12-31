# Troubleshooting (/docs/operate/troubleshooting)

Find the section that matches what you see, then follow its diagnosis steps.

## Quick Diagnosis [#quick-diagnosis]

| What you see | Go to |
|---|---|
| The operator pod is never Ready, or LynqHub and LynqForm writes fail with `failed calling webhook` | [Webhook Certificate](#webhook-certificate) |
| No LynqNodes, and the LynqHub has an empty status or `desired: 0` | [Hub Sync Failures](#hub-sync-failures) |
| No LynqNodes, and the LynqHub looks right | [The activate column](#active-rows-exist-but-desired0) |
| `TemplateRenderError` event | [Template Errors](#template-errors) |
| `ResourceConflict` event | [Conflict Resolution](#conflict-resolution) |
| `DependencySkipped` event | [Dependency Failures](#dependency-failures) |
| Resources exist but are not ready | [Readiness / Degraded Nodes](#readiness--degraded-nodes) |
| `Ready=False` with reason `HookRunning` or `HookFailed` | [Lifecycle Hooks](#lifecycle-hooks) |
| A LynqNode stuck in `Terminating` | [Stuck Finalizer](#stuck-finalizer) |
| Slow provisioning, or `OOMKilled` | [Performance](#performance) |

## Webhook Certificate [#webhook-certificate]

**Symptom**: the operator pod runs but is never Ready, or LynqHub and LynqForm writes fail with `x509`, `no endpoints available` or `failed calling webhook`.

Find out who issues the webhook certificate:

```bash
kubectl get validatingwebhookconfiguration lynq-validating-webhook-configuration \
  -o jsonpath='{.metadata.annotations.cert-manager\.io/inject-ca-from}{"\n"}'
```

**An empty line: the operator.** Its log names the request that fails:

```bash
kubectl logs -n lynq-system -l control-plane=controller-manager --tail=-1 | grep webhook-cert
```

- `forbidden`: the operator's ClusterRole may not `get` and `patch` its two webhook configurations. The chart and `config/default` grant this. With `rbac.create=false`, grant it yourself.
- `exists without the label lynq.sh/webhook-cert`: another Secret has that name. Delete it.

**A name: cert-manager.** It must be running, and the Certificate must be Ready:

```bash
kubectl get pods -n cert-manager
kubectl get certificate -n lynq-system
kubectl logs -n cert-manager -l app=cert-manager --tail=30
```

After a fix, run `kubectl rollout restart -n lynq-system deployment/lynq-controller-manager`.

### Replace a Leaked Key [#replace-a-leaked-key]

This applies to a certificate issued by the operator. Deleting its Secret is not enough: the API server trusts the old certificate until it expires, up to a year later. Issue a new one, wait until every replica uses it, then trust only that one:

```bash
kubectl delete secret -n lynq-system lynq-webhook-cert
sleep 30

CA=$(kubectl get secret -n lynq-system lynq-webhook-cert -o jsonpath='{.data.ca\.crt}')
for kind in validating mutating; do
  kubectl patch "${kind}webhookconfiguration" "lynq-$kind-webhook-configuration" --type=json -p "[
    {\"op\":\"replace\",\"path\":\"/webhooks/0/clientConfig/caBundle\",\"value\":\"$CA\"},
    {\"op\":\"replace\",\"path\":\"/webhooks/1/clientConfig/caBundle\",\"value\":\"$CA\"}]"
done
```

## Hub Sync Failures [#hub-sync-failures]

### No LynqNodes created at all [#no-lynqnodes-created-at-all]

**Check hub status**:

```bash
kubectl get lynqhub <name> -n lynq-system -o yaml
```

A healthy hub shows:
```yaml
status:
  conditions:
  - type: Ready
    status: "True"
    reason: DatabaseConnected
    message: "Successfully connected to database and queried node data"
  desired: 10          # Valid pairs of active rows and referencing LynqForms
  ready: 10
  referencingTemplates: 2
```

A failing hub shows:
```yaml
status:
  conditions:
  - type: Ready
    status: "False"
    reason: DatabaseConnectionFailed
    message: "Failed to connect to database or query node data"
  desired: 0
```

**Check operator logs**:

```bash
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep -i "hub\|sync\|query\|error"
```

### Failed datasource reads [#failed-datasource-reads]

Check the events on the hub with `kubectl describe lynqhub <name> -n <namespace>`. A failed connection or query emits a `DatabaseQueryFailed` Warning event with the error, a missing Secret or key included. The hub then reports `Ready=False` with reason `DatabaseConnectionFailed`. Both names are the same for every datasource. A read error leaves existing LynqNodes in place.

For PostgreSQL, check the Secret in the hub namespace, the TLS hostname and trust chain, and the exact schema and table name. For SQLite, check the file and directory mounts on the running manager and that any live WAL files are available. See the [datasource guide](/docs/guides/datasource).

### Connection refused (MySQL example) [#connection-refused-mysql-example]

```bash
# Test from inside the cluster
kubectl run mysql-test --rm -it --image=mysql:8 -- \
  mysql -h mysql.default.svc.cluster.local -u node_reader -p

# Verify the Secret
kubectl describe secret mysql-credentials -n <hub-namespace>

# Check network reachability from the operator's namespace
# (the manager image is distroless and has no shell or nc, so use a throwaway pod)
kubectl run netcheck -n lynq-system --rm -it --restart=Never --image=busybox:1.36 -- \
  nc -zv <mysql-host> 3306
```

### Active rows exist but desired=0 [#active-rows-exist-but-desired0]

```bash
# Check what Lynq sees in the activate column (MySQL; use psql or sqlite3 for the others)
kubectl exec -it deployment/mysql -n <ns> -- \
  mysql -u node_reader -p -e "SELECT node_id, is_active FROM node_configs LIMIT 10"
```

These `activate` values count as active: `1`, `true`, `TRUE`, `True`, `yes`, `YES`, `Yes`. Any other value, including the string `"active"`, counts as inactive. Use a view in your datasource to normalize the values. See [Datasource Views](/docs/guides/mysql-views).

### Wrong desired count (multi-form) [#wrong-desired-count-multi-form]

```bash
kubectl get lynqhub <name> -o jsonpath='{.status}'
# "referencingTemplates" should match number of forms pointing at this hub

kubectl get lynqforms -o jsonpath='{.items[*].spec.hubId}'
# All forms should match the hub name exactly
```

## Template Errors [#template-errors]

**Symptom**: a `TemplateRenderError` event, and no resources are created.

```bash
kubectl describe lynqnode <name>
# Events section — look for TemplateRenderError
```

**Common causes**:

| Log message | Cause | Fix |
|-------------|-------|-----|
| `map has no entry for key "planId"` | The template uses `.planId`, which is not in `extraValueMappings` | Add `planId: <column>` to `extraValueMappings` |
| `failed to parse template` | Invalid Go template syntax | Check for unmatched `{{}}` or missing `end` |
| `function "myFunc" not defined` | Unknown template function | Use a [supported function](/docs/guides/template-functions) |

**Check that the variables reach the node**:

```bash
kubectl get lynqnode <name> -o jsonpath='{.metadata.annotations}' | jq
# Look for lynq.sh/uid and any custom variable annotations
```

## Conflict Resolution [#conflict-resolution]

**Symptom**: the LynqNode shows `CONFLICTED=True`, with a `ResourceConflict` event.

```bash
kubectl describe lynqnode <name>
# "Deployment default/acme-app managed by 'helm', not 'lynq'"
```

**Find the owner**:

```bash
kubectl get deployment <resource-name> -o yaml | grep -A10 managedFields
```

**Resolution options**:

| Option | When to use | Action |
|--------|-------------|--------|
| Delete the resource | Lynq should manage it from now on | `kubectl delete deployment <name>` |
| Switch to `Force` | Lynq should take ownership | Edit LynqForm `conflictPolicy: Force` |
| Rename the resource | Lynq did not create the existing object, and both should exist | Change `nameTemplate` to a unique value |
| Remove from LynqForm | Lynq did not create the existing object, and it should stay as it is | Remove the block from the form |

An object with an `ownerReference` to the LynqNode or a `lynq.sh/node` label is tracked by Lynq. Renaming or removing it deletes it by default: see [Rename or Remove a Managed Resource](/docs/guides/change-policies#rename-or-remove-a-managed-resource).

After you apply one of the options, trigger a reconcile:

```bash
kubectl annotate lynqnode <name> -n lynq-system \
  lynq.sh/force-reconcile=$(date +%s) --overwrite
```

[Policy Operations](/docs/guides/change-policies) has step-by-step conflict runbooks.

## Dependency Failures [#dependency-failures]

**Symptom**: a `DependencySkipped` event, and some resources are not created.

```bash
kubectl describe lynqnode <name>
kubectl get lynqnode <name> -o jsonpath='{.status.skippedResources}'
```

A dependent resource is in one of two states:

- **Blocked (no event)**: a dependency is still starting up, and Lynq waits without an event. This is normal. Check the dependency's own status:
  ```bash
  kubectl get deployment <dep-name> -o jsonpath='{.status.conditions[?(@.type=="Available")].status}'
  ```

- **Skipped (`DependencySkipped` event)**: a dependency failed (apply error or timeout). Fix the failing dependency first, or set `skipOnDependencyFailure: false` on the dependent resource so it is applied anyway. With `skipOnDependencyFailure: false`, a resource waits for dependencies that are still progressing, even when another dependency has failed.

## Readiness / Degraded Nodes [#readiness--degraded-nodes]

**Symptom**: `readyResources < desiredResources`, and `Ready=False` with reason `NotAllResourcesReady`.

Not-ready alone does not degrade a node. `Degraded` stays `False` (reason `Healthy`) while resources roll out or recover lost pods. A running hook is `Ready=False` with reason `HookRunning`, and `Degraded=False`.

`Degraded=True` means something needs an operator: failed or conflicted resources, a failed lifecycle hook (`HookFailed`), or template, variable or dependency errors. A node that stays not ready raises the `LynqNodeNotReady` alert (`Ready` false for 15 minutes), not `LynqNodeDegraded`. The `ResourcesNotReady` degraded reason is no longer emitted.

[LynqNode condition reasons](/docs/reference/conditions) lists what each reason means and what to do about it. [How to debug a Degraded LynqNode](/blog/debug-degraded-lynqnode) finds and fixes a template typo, a field conflict and a missing image on a real cluster.

```bash
kubectl get lynqnode <name> -o jsonpath='{.status.readyResources}/{.status.desiredResources}'
kubectl get events --field-selector involvedObject.name=<name> --sort-by='.lastTimestamp'
```

**Check the resource**:

```bash
# Deployments
kubectl rollout status deployment/<name> --timeout=10s
kubectl get deployment <name> -o jsonpath='{.spec.replicas} desired, {.status.updatedReplicas} updated, {.status.availableReplicas} available, {.status.replicas} total'
kubectl logs deployment/<name> --tail=30

# Jobs
kubectl get job <name> -o jsonpath='{.status.conditions[?(@.type=="Complete")].status}'

# General pod status, by a label of your pod template
kubectl get pods -l <label>=<value>
kubectl describe pod <pod-name>
```

**Raise the timeout if the resource is slow to start**:

```yaml
deployments:
  - id: app
    timeoutSeconds: 600  # default is 300
```

The `Ready` condition returns to `True` once all resources are ready. While the node is waiting, the controller checks on watch events and every 30 seconds.

### Symptom: `Resource not ready after timeout` [#symptom-resource-not-ready-after-timeout]

```
Resource not ready after timeout, marking as failed
  id=core-api  name=acme-api-123  elapsed=1m2s  timeout=1m0s
```

`timeoutSeconds` measures one thing: a change Lynq applied never became Ready.

The clock starts at `lynq.sh/apply-start-time` on the child resource. Lynq stamps it when it applies a changed desired object and keeps it across reconciles, so a rolling update accumulates elapsed time. The clock never starts earlier than the last Lynq write that changed the resource's `.spec`.

- **A resource that was Ready after Lynq's last change and later drops out of it** (lost pod, node drain, eviction, external `kubectl rollout restart`) is reported not ready (`Ready=False`, `Degraded=False`) and is never timed out. Its workload controller is already recovering it. The only failure verdict for it is the workload controller's own: a Deployment whose `Progressing` condition is `False` with reason `ProgressDeadlineExceeded` is marked failed (event `ProgressDeadlineExceeded`). Its dependents are still applied and drift-corrected.
- **A rollout Lynq starts is timed afresh.** This includes a periodic force-reapply that reverts external drift on a resource whose `applied-hash` did not change. If that write changes the resource's `.spec`, earlier Ready observations no longer count, the resource gets `timeoutSeconds` from that write, and dependents wait for it again. A force-reapply that changes nothing keeps the previous verdict.

  Lynq compares against its cached copy of the resource. A write that lands on a resource changed more recently than that copy (its `metadata.generation` moved by two or more) is also treated as a new rollout. Lynq cannot rule one out, so it times the resource rather than risk never timing it.
- **A change Lynq applies that does not change `.spec` starts no rollout.** Changing only a resource's labels or annotations in the LynqForm re-stamps `lynq.sh/apply-start-time`. A resource recovering from a disruption at that moment (for example in the middle of a `kubectl rollout restart`) is still judged as recovering, not timed from the new stamp.

  A Deployment's `metadata.generation` is not evidence of a rollout here. Kubernetes also bumps it when the Deployment's annotations change, so a metadata-only apply moves it without rolling any pods. Only resources with neither a `.spec` nor a `metadata.generation` treat a new `apply-start-time` as a new rollout.
- **After a controller restart**, Lynq has no readiness history. A not-ready resource gets one full `timeoutSeconds` from the moment the new process first sees it not ready. A restart can delay failure detection but not cause a false one.

**Diagnose**:

```bash
# When did Lynq last change the resource, and what does its workload controller say?
kubectl get deploy <name> -o jsonpath='{.metadata.annotations.lynq\.sh/apply-start-time}{"\n"}'
kubectl get deploy <name> -o jsonpath='{range .status.conditions[*]}{.type}={.status} ({.reason}) lastTransitionTime={.lastTransitionTime}{"\n"}{end}'

# Are pods actually unhealthy now?
kubectl get pods -l app=<name> -o wide
kubectl describe pod <unhealthy-pod>
```

If pods are restarting (CrashLoopBackOff, liveness-probe failure, image pull failure, OOMKilled), fix that cause. The timeout fired because Lynq's change never became healthy.

**If the resource is large or rolling slowly**, raise `timeoutSeconds`:

```yaml
deployments:
  - id: app
    timeoutSeconds: 600  # default is 300
```

### Symptom: Burst of reconcile activity after every controller restart [#symptom-burst-of-reconcile-activity-after-every-controller-restart]

On restart, every LynqNode the controller observes has `status.lastFullReconcileAt == nil` on its first observation in this process. The controller treats nil as "stamp `now` as the baseline, and defer the first force-reapply by one full `ForceReapplyInterval`". This keeps it from force-reapplying every node at once.

During the warm-up you see one status update per LynqNode that only sets the stamp. These are status writes only, with no child-resource writes, and are expected.

### Symptom: `kubectl edit` to a child resource doesn't auto-revert immediately [#symptom-kubectl-edit-to-a-child-resource-doesnt-auto-revert-immediately]

Lynq skips the apply while the object's `lynq.sh/applied-hash` annotation matches what it would apply. An edit that keeps the annotation, such as `kubectl scale`, is therefore not reverted on the next reconcile, even though it moves `metadata.generation`. It is corrected on the next periodic force-reapply (`ForceReapplyInterval`, default 10 minutes), which re-applies every field Lynq sets.

An edit made with `kubectl patch` (or any write that records its own field manager in `managedFields`) is different: that manager now owns the field. With the default `conflictPolicy: Stuck`, the periodic re-apply fails with a `ResourceConflict` event (`conflict with "kubectl-patch" … .spec.replicas`). The edit stays, and the LynqNode reports the resource as conflicted (`Conflicted=True`, `Degraded=True`).

While the apply fails, Lynq retries it on every reconcile (about every 30 seconds), so the condition clears within one reconcile of the fix. Until then it behaves like any standing conflict:

- every retry emits a `ResourceConflict` event and counts in `lynqnode_conflicts_total`;
- the resource's dependents are skipped (`DependencySkipped`);
- the LynqHub counts the node as failed, which stalls a LynqForm rollout that reaches it.

After a controller restart, the conflict shows again at the next periodic force-reapply. Set `conflictPolicy: Force` on the resource to have Lynq take the field back, or undo the edit yourself.

If an edit removes or changes `lynq.sh/applied-hash`, Lynq re-applies the resource on the next reconcile. To trigger correction sooner, remove the annotation, then annotate the LynqNode. Removing the annotation alone does not start a reconcile, because Lynq ignores changes to its own annotations:

```bash
kubectl annotate <kind>/<name> -n <ns> lynq.sh/applied-hash-
kubectl annotate lynqnode <lynqnode-name> -n <lynqnode-ns> "reconcile-at=$(date +%s)" --overwrite
```

With `conflictPolicy: Stuck`, a field that another manager owns still ends in a conflict.

## Lifecycle Hooks [#lifecycle-hooks]

**Symptom:** the `HOOK` column of `kubectl get lynqnode` shows `PreApply`, `PostApply` or `Failed`; `Ready=False` with reason `HookRunning` or `HookFailed`.

A LynqForm with [lifecycle hooks](/docs/concepts/lifecycle-hooks) runs a Job per hook around each revision. A running or failed `preApply` hook holds the revision: nothing of it is applied. A `postApply` hook runs after the resources are applied and keeps the node not Ready until it succeeds.

```bash
kubectl get lynqnode <name> -o jsonpath='{.status.hooks}'
kubectl logs -n <namespace> job/<job-name>   # job name from .status.hooks.current.job
```

Lynq never retries a failed apply hook. Fix the cause, then push a new revision (change the LynqForm or the row), or retry the same revision:

```bash
kubectl annotate lynqnode <name> lynq.sh/retry-hooks="$(date +%s)" --overwrite
```

See the [LynqHookFailed runbook](/docs/operate/runbooks#lynqhookfailed).

## Stuck Finalizer [#stuck-finalizer]

**Symptom**: a LynqNode is stuck in `Terminating`.

```bash
kubectl get lynqnode <name> -o jsonpath='{.metadata.finalizers}'
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep "cleanup failed"
```

Lynq's finalizer (`lynqnode.operator.lynq.sh/finalizer`) runs the `preDelete` hooks, cleans up resources, then runs the `postDelete` hooks before the LynqNode is removed. If the operator is crashing or the cleanup fails, read the logs first.

If `.status.hooks.phase` is `PreDelete` or `PostDelete`, a delete hook holds the deletion. Lynq retries a failed delete hook with backoff (30s, up to 5 minutes). Read the Job's logs (`.status.hooks.current.job`) and fix the hook, or let the deletion finish without it:

```bash
kubectl annotate lynqnode <name> lynq.sh/skip-hooks=true
```

See the [LynqDeletionBlockedByHook runbook](/docs/operate/runbooks#lynqdeletionblockedbyhook).

Remove the finalizer by hand only as a last resort. It skips the delete hooks and the resource cleanup, and can leave orphaned resources:

```bash
kubectl patch lynqnode <name> -p '{"metadata":{"finalizers":[]}}' --type=merge
```

## Orphaned Resources [#orphaned-resources]

**Symptom**: resources remain after you remove them from a LynqForm.

This is expected with `deletionPolicy: Retain`. Retained resources get orphan markers and stay in the cluster.

```bash
# Find retained resources: name each kind your LynqForm declares
kubectl get deployment,service,ingress,configmap,secret,pvc -A -l lynq.sh/orphaned=true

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
# Check reconciliation duration (P95), in Prometheus
# histogram_quantile(0.95, sum by (le) (rate(lynqnode_reconcile_duration_seconds_bucket[5m])))

# Disable readiness waits for fast resources (Services, ConfigMaps)
# waitForReady: false
```

Raise the concurrency for many LynqNodes:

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

Or lower the concurrency to limit parallel work:

```yaml
args:
- --node-concurrency=5
- --form-concurrency=3
```

## Log Patterns Reference [#log-patterns-reference]

```bash
# All errors
kubectl logs -n lynq-system deployment/lynq-controller-manager --tail=100 | grep -i error

# Failed applies
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep "Failed to apply resource"

# Template errors
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep -E "(map has no entry|failed to render)"

# Conflict errors
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep -i conflict

# Dependency issues
kubectl get events -A --field-selector reason=DependencySkipped
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep "circular dependency"

# Follow live
kubectl logs -n lynq-system deployment/lynq-controller-manager -f --timestamps
```

| Log pattern | Meaning | Fix |
|-------------|---------|-----|
| `map has no entry for key "X"` | The template uses an undefined variable | Add `X` to `extraValueMappings` |
| `circular dependency detected: A -> B` | Circular dependency | Break the cycle in `dependIds` |
| `conflict with "<manager>"` | Another controller owns this field | Use `conflictPolicy: Force` or delete resource |
| `Resource '<id>' not ready after <elapsed>` (`ReadinessTimeout`) | The resource did not become Ready within `timeoutSeconds` | Check pod logs, raise `timeoutSeconds` |
| `DependencySkipped` | A dependency failed, so the resource was skipped | Fix the failing dependency |
| `failed to parse template` | Go template syntax error | Check for unmatched `{{}}`, missing `end` |

## Getting Help [#getting-help]

1. `kubectl describe lynqnode <name>`: start with the events.
2. `kubectl get lynqhub <name> -o yaml`: check `status.conditions`.
3. The operator logs (see the patterns above).
4. [GitHub Issues](https://github.com/k8s-lynq/lynq/issues): include the operator version, Kubernetes version, CRD YAML and logs.