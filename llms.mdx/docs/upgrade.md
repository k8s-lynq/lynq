# Upgrade (/docs/upgrade)

An upgrade replaces two things: the three CRDs and the controller Deployment. Your LynqHubs, LynqForms and LynqNodes stay where they are, and so do the resources the LynqNodes created. The new controller picks them up and reconciles them. Most resources need no re-apply, because their `lynq.sh/applied-hash` still matches.

Always upgrade the CRDs before the controller. The API server drops any field the installed CRDs do not define, so a new controller running against old CRDs sees objects with settings missing. Helm handles the order for you. Without Helm you do it yourself.

## Before you upgrade [#before-you-upgrade]

1. **Read the release notes** for every version between yours and the target in the [CHANGELOG](https://github.com/k8s-lynq/lynq/blob/main/CHANGELOG.md). See [Upgrading from 1.3.0 to 1.3.1](#upgrading-from-130-to-131). For 1.2.1 to 1.3.0, see [Upgrading from 1.2.1 to 1.3.0](#upgrading-from-121-to-130), for 1.2.0 to 1.2.1, [Upgrading from 1.2.0 to 1.2.1](#upgrading-from-120-to-121), and for 1.1.23 to 1.2.0, [Upgrading from 1.1.23 to 1.2.0](#upgrading-from-11x-to-120), below.
2. **Back up your LynqHubs and LynqForms.** LynqNodes are created from them, so these two are enough to rebuild:
   ```bash
   kubectl get lynqhubs,lynqforms -A -o yaml > lynq-backup.yaml
   ```
3. **If Lynq uses cert-manager, check that it is running.** Lynq installed with 1.2.1 or earlier does. Do not remove cert-manager before the upgrade, and check [who issues the certificate afterwards](#cert-manager-is-optional): some installs move off cert-manager during it.
   ```bash
   kubectl get pods -n cert-manager
   ```
4. **Find out how Lynq was installed**, and upgrade it the same way:
   ```bash
   helm list -A --filter '^lynq$'
   kubectl get deployment -n lynq-system lynq-controller-manager \
     -o jsonpath='{.metadata.annotations.meta\.helm\.sh/release-name}'
   ```
   If either command shows a release, follow [Upgrade with Helm](#upgrade-with-helm). Otherwise, follow [Upgrade without Helm](#upgrade-without-helm).

<Callout type="warn" title="Do not mix the two methods">
If you upgrade a Helm release with `kubectl apply`, the live objects drift away from the release, and the next `helm upgrade` overwrites or conflicts with your changes. If you run `helm install` over a kubectl install, it fails on objects that already exist. Stay with the method you installed with.
</Callout>

<Callout type="warn" title="Never upgrade by uninstalling and reinstalling">
The CRDs are part of the install in both methods. `kubectl delete -k` and `make undeploy` delete them, and so does `helm uninstall` with a chart up to 1.2.0. Deleting the CRDs deletes every LynqHub, LynqForm and LynqNode in the cluster, and the resources Lynq created with `deletionPolicy: Delete`, the default. Later charts keep the CRDs on uninstall (`crds.keep`, the default), but only once the release has been upgraded to one. Upgrade in place.
</Callout>

## Upgrade with Helm [#upgrade-with-helm]

The chart ships the CRDs as ordinary templates, so `helm upgrade` updates them along with the controller. You need no separate CRD step.

<Steps>
<Step>
### Save the values you installed with [#save-the-values-you-installed-with]

```bash
helm get values lynq -n lynq-system -o yaml > lynq-values.yaml
```

Pass this file to the upgrade instead of `--reuse-values`. With `--reuse-values`, Helm keeps the old release's values and never picks up new chart defaults, such as the `namespace.create` change in 1.2.0.
</Step>

<Step>
### Fetch the new chart [#fetch-the-new-chart]

```bash
helm repo update
helm search repo lynq/lynq --versions
```
</Step>

<Step>
### Preview the upgrade (optional) [#preview-the-upgrade-optional]

```bash
helm upgrade lynq lynq/lynq --namespace lynq-system --version 1.3.1 \
  -f lynq-values.yaml --dry-run=server
```

`--dry-run=server` (Helm 3.13+) renders the chart against the cluster, including its namespace lookups. Check the output for a `kind: Namespace` you did not expect. A `kind: Certificate` in it means that cert-manager keeps issuing the webhook certificate.
</Step>

<Step>
### Upgrade [#upgrade]

```bash
helm upgrade lynq lynq/lynq --namespace lynq-system --version 1.3.1 \
  -f lynq-values.yaml
```

Pin `--version`. Without it, Helm installs the latest chart, which can be newer than the release notes you read.
</Step>

<Step>
### Verify [#verify]

See [After the upgrade](#after-the-upgrade).
</Step>
</Steps>

### Helm: things to watch [#helm-things-to-watch]

- **A release in a namespace other than `lynq-system`.** Run `helm list -A` and look at the `NAMESPACE` column. If the release lives elsewhere (for example, it was installed without `--namespace`), the chart created `lynq-system` itself. Upgrading such a release with a chart up to 1.1.23 **deletes `lynq-system` and the operator in it**. Upgrade it straight to 1.2.0 or later. From 1.2.0, the chart keeps a namespace it created (`helm.sh/resource-policy: keep`) on every upgrade and on uninstall. To check whether the chart manages the namespace:
  ```bash
  kubectl get ns lynq-system -o jsonpath='{.metadata.annotations.meta\.helm\.sh/release-name}'
  ```
  If this prints a release name, the chart manages it.
- **Namespace permissions.** Unless `namespace.create` is `false`, the 1.2.0 chart looks namespaces up, so the identity running Helm needs `get` on namespaces. To re-apply a namespace the release created, it also needs `patch`. If the release lives in `lynq-system` and Helm cannot read namespaces, add `--set namespace.create=false`.
- **Argo CD and `helm template`.** Rendered without a cluster, the chart still renders the namespace unless `namespace.create` is `false`, so an Argo CD application keeps it across the upgrade. You need to change nothing.
- **Rolling back.** `helm rollback lynq <REVISION> -n lynq-system` restores the old chart, **including its CRDs**. A rollback to a chart up to 1.2.0 also drops the CRDs' keep policy, so `helm uninstall` would delete them again. See [Rolling back](#rolling-back) before you roll back past a release that added CRD fields.

## Upgrade without Helm [#upgrade-without-helm]

Use this path if you installed with `kubectl apply -k` (Kustomize) or `make deploy` from a source checkout. `config/default` contains everything: the CRDs, RBAC, the webhooks, the `lynq-system` namespace and the controller Deployment.

<Callout type="warn" title="Always set the image">
`config/default` on its own points the controller at the image `lynq:latest`, which no registry serves, so the pod ends up in `ImagePullBackOff`. Always set the image to a release tag. Image tags have **no** `v` prefix (`ghcr.io/k8s-lynq/lynq:1.3.1`), but Git refs **do** (`?ref=v1.3.1`).
</Callout>

### Kustomize [#kustomize]

<Steps>
<Step>
### Write an overlay that pins the release [#write-an-overlay-that-pins-the-release]

Keep this file somewhere version-controlled. Each later upgrade then changes two lines: `ref` and `newTag`.

```yaml title="lynq/kustomization.yaml"
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - https://github.com/k8s-lynq/lynq/config/default?ref=v1.3.1
images:
  - name: lynq
    newName: ghcr.io/k8s-lynq/lynq
    newTag: 1.3.1
```

From 1.3.0, `config/default` does not use cert-manager. To keep it, write `config/certmanager` there instead. [Lynq no longer needs cert-manager](/blog/lynq-without-cert-manager) explains how to move an existing install.

If you changed the live Deployment (flags, resources, replicas) with `kubectl edit`, move those changes into this overlay as `patches`. Otherwise `kubectl apply` puts the manifest's values back.
</Step>

<Step>
### Upgrade the CRDs first [#upgrade-the-crds-first]

```bash
kubectl apply -k "https://github.com/k8s-lynq/lynq/config/crd?ref=v1.3.1"
```

The output says `configured` or `unchanged`: the apply updates the CRDs in place and keeps your resources.
</Step>

<Step>
### Preview and apply the rest [#preview-and-apply-the-rest]

```bash
kubectl diff -k lynq/
kubectl apply -k lynq/
```
</Step>

<Step>
### Verify [#verify-1]

See [After the upgrade](#after-the-upgrade).
</Step>
</Steps>

### From a source checkout [#from-a-source-checkout]

```bash
git fetch --tags
git checkout v1.3.1
make install                                  # CRDs
make deploy IMG=ghcr.io/k8s-lynq/lynq:1.3.1   # everything else
```

`make deploy` applies `config/default`, so from 1.3.0 the operator issues the webhook certificate.

`make deploy` runs `kustomize edit set image`, which changes `config/manager/kustomization.yaml` in your working tree. Do not commit that change.

### Image only [#image-only]

Changing only the image is enough when the CRDs, RBAC and webhooks did not change between the two versions:

```bash
kubectl set image -n lynq-system deployment/lynq-controller-manager \
  manager=ghcr.io/k8s-lynq/lynq:1.3.1
```

From 1.3.0 to 1.3.1, update the LynqHub CRD before changing the image. From 1.2.1 to 1.3.0, the new image keeps running on the 1.2.1 manifests, with cert-manager. From 1.2.0 to 1.2.1, the LynqForm and LynqNode CRDs changed. From 1.1.23 to 1.2.0, only the LynqHub CRD changed. For those two, run the CRD step above first, then `kubectl set image`. From an earlier 1.1.x, apply the whole overlay. RBAC or webhook changes between your version and the target are missed by an image-only upgrade. The controller then fails at runtime with `Forbidden` or webhook errors.

## After the upgrade [#after-the-upgrade]

```bash
# The controller rolled out and runs the new image
kubectl rollout status -n lynq-system deployment/lynq-controller-manager
kubectl get deployment -n lynq-system lynq-controller-manager \
  -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'

# The CRDs are the new ones (1.2.1 and later print "object", 1.2.0 and earlier print an empty line)
kubectl get crd lynqforms.operator.lynq.sh \
  -o jsonpath='{.spec.versions[0].schema.openAPIV3Schema.properties.spec.properties.hooks.type}{"\n"}'

# Hubs keep syncing and nodes stay Ready
kubectl get lynqhubs,lynqforms -A
kubectl get lynqnodes -A
kubectl logs -n lynq-system deployment/lynq-controller-manager --tail=100
```

Compare each LynqHub's `READY` and `FAILED` counts with what they were before the upgrade. A jump in `FAILED` right after an upgrade is usually one of the behavior changes listed in the release notes, not a broken upgrade. For 1.2.0 and later, see below.

## Rolling back [#rolling-back]

| Method | Command | What it restores |
|---|---|---|
| Helm | `helm history lynq -n lynq-system`, then `helm rollback lynq <REVISION> -n lynq-system` | The old chart: controller **and** CRDs |
| Kustomize | Set `ref` and `newTag` back, then `kubectl apply -k lynq/` | The old controller **and** CRDs |
| Image only | `kubectl rollout undo -n lynq-system deployment/lynq-controller-manager` | The controller only. The CRDs stay new |

From 1.3.0 to 1.2.1, cert-manager must be running again. LynqHub and LynqForm writes may be rejected until it has put its CA back.

After a rollback from a version after 1.3.1 to 1.3.1 or earlier, the older version repeats an `OrphanCleanupFailed` warning for some resources that are still in the LynqForm: those without a `nameTemplate`, and `manifests` entries whose kind has no list of its own. It does not delete them, and the warnings stop when you upgrade again.

Before you roll back past a release that added CRD fields, remove what the older version cannot read. From 1.2.1 to 1.2.0, remove `spec.hooks` and `spec.rollout.restartedAt` from every LynqForm: the 1.2.0 CRD has no such fields, so the API server drops them, hooks stop running, and the next restart never happens. From 1.2.0 to 1.1.x, move every LynqHub with `source.type: postgresql` or `sqlite` back to MySQL, or delete it. The 1.1.x CRD has no such fields, so the API server drops them and the 1.1.x controller cannot sync such a hub. Keeping the new CRDs under an old controller (image-only rollback) is safe for everything else: the 1.2.0 CRDs are a superset of the 1.1.23 ones.

## Upgrading from 1.3.0 to 1.3.1 [#upgrading-from-130-to-131]

The Kubernetes minimum is unchanged (v1.28). Apply the updated LynqHub CRD as part of the upgrade.

### Breaking changes [#breaking-changes]

Lynq removes the Sprig functions `env`, `expandenv` and `getHostByName`. Templates that call them fail to render. Replace those calls before upgrading. Lynq uses row values as data and never evaluates them as templates.

In `spec.source.mysql.table`, use a bare table or view name, or `database.table` without backticks. If you used a SQL expression such as a subquery, put the query in a database view and use its name. Lynq now quotes table and column identifiers and those old settings fail at sync time.

Check `spec.source.syncInterval` on existing LynqHubs. Use a positive integer without leading zeros followed by `s`, `m` or `h`. For example, replace `01m` with `1m`. The default is `30s`.

### Resource reconciliation after the upgrade [#resource-reconciliation-after-the-upgrade]

Lynq re-applies resources that use `ignoreFields` once to record a new applied hash. It preserves each ignored live value at its own path. This happens during reconciliation without any manifest edits.

A resource fails to render if its `targetNamespace` value contains `{{`. An older LynqNode may still store the original template, such as `{{ .uid }}-ns`. If that template differs from the current LynqForm, the resource fails with `invalid targetNamespace` until Lynq applies the LynqForm update to that LynqNode. The update can wait for `maxSkew`. Earlier releases continued to apply the resource in its old namespace while the update was waiting.

The Dashboard listens on `127.0.0.1:8080` by default in local mode. Set `-addr` explicitly if you need access through a different interface. If you installed the Dashboard with Helm, upgrade the chart to update its read permissions.

## Upgrading from 1.2.1 to 1.3.0 [#upgrading-from-121-to-130]

The Kubernetes minimum is unchanged (v1.28).

### cert-manager is optional [#cert-manager-is-optional]

The operator can now issue and renew its own webhook certificate. Who issues it after the upgrade depends on how you install:

| Installed with | After the upgrade |
|---|---|
| Helm, or a Flux `HelmRelease` | cert-manager, as before. Move when you want to. |
| Helm, with `certManager.enabled: false` in your values | The operator |
| Argo CD, or anything else that runs `helm template` | The operator, unless your values say `certManager.enabled: true` |
| Kustomize `config/default`, or `make deploy` | The operator. To keep cert-manager, use `config/certmanager` in your overlay. |
| Image only | cert-manager, as before |

LynqHubs, LynqForms, LynqNodes and the resources they created do not change, and neither do the CRD fields or what the webhooks accept.

The operator's ClusterRole gains `get` and `patch` on Lynq's two webhook configurations. With `rbac.create=false`, grant them yourself before you move, and `get`, `create` and `update` on Secrets in `lynq-system` if your role leaves them out. A Kustomize patch that replaces the manager's whole `args` list drops the three new `--webhook-*` flags, and the new pod never becomes Ready: add the flags to the patch ([Configuration](/docs/reference/configuration#controller-flags)). The operator pod is now Ready only once its webhook server answers, with cert-manager too.

### Alert rules [#alert-rules]

1.3.0 adds the `LynqWebhookCertExpiring` alert. Re-apply the rules:

```bash
kubectl apply -f https://raw.githubusercontent.com/k8s-lynq/lynq/v1.3.0/config/prometheus/alerts.yaml
```

### Stop using cert-manager [#stop-using-cert-manager]

Upgrade first, and remove cert-manager last.

<Steps>
<Step>
#### Upgrade [#upgrade-1]

```bash
# Helm
helm upgrade lynq lynq/lynq --namespace lynq-system --version 1.3.0 \
  -f lynq-values.yaml --set certManager.enabled=false

# Kustomize: your overlay on config/default
kubectl apply -k lynq/
```

If `lynq-values.yaml` sets `certManager.enabled: true`, change it there. Both the old and the new certificate stay trusted while the pods are replaced, so no write is rejected because of a certificate. A write can still fail to connect while a pod stops; retry it. Resources already in the cluster are not affected.
</Step>

<Step>
#### Check [#check]

```bash
kubectl rollout status -n lynq-system deployment/lynq-controller-manager
kubectl get secret -n lynq-system lynq-webhook-cert

# Calls the webhook and saves nothing: no error means that the certificate works
kubectl annotate lynqhub <name> -n <namespace> lynq-check=1 --dry-run=server
```

To go back, see [Rolling back](#rolling-back). It needs cert-manager, so uninstall that last.
</Step>

<Step>
#### Clean up [#clean-up]

```bash
# Helm: what cert-manager leaves behind
kubectl delete secret -n lynq-system lynq-serving-cert

# Kustomize: kubectl apply does not delete what the manifests no longer contain
kubectl delete -n lynq-system certificate/lynq-serving-cert issuer/lynq-selfsigned-issuer secret/webhook-server-cert
```

Uninstall cert-manager only if nothing else in the cluster uses it. That includes the Ingresses your LynqForms create. List what does:

```bash
kubectl get certificates.cert-manager.io -A
```

Uninstalling cert-manager with its CRDs deletes every Certificate in this list, and those TLS certificates are no longer renewed.
</Step>
</Steps>

**If you removed cert-manager first**, `helm upgrade` fails with `no matches for kind "Certificate"`, because the release still contains one. Install cert-manager's CRDs, upgrade as above, then remove them:

```bash
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.16.3/cert-manager.crds.yaml
```

## Upgrading from 1.2.0 to 1.2.1 [#upgrading-from-120-to-121]

The Kubernetes minimum is unchanged (v1.28), and RBAC and webhook configuration did not change. The changes below are the ones an operator running 1.2.0 notices. The full list is in the [CHANGELOG](https://github.com/k8s-lynq/lynq/blob/main/CHANGELOG.md).

### LynqForm and LynqNode CRDs: lifecycle hooks and `restartedAt` [#lynqform-and-lynqnode-crds-lifecycle-hooks-and-restartedat]

A LynqForm gains `spec.hooks` ([Lifecycle hooks](/docs/concepts/lifecycle-hooks)) and `spec.rollout.restartedAt` ([LynqForm reference](/docs/reference/lynqform#rollout-configuration-v1116)), and a LynqNode gains `spec.hooks` and `status.hooks`. Apply the CRDs before the controller (Helm does this for you). Until then, the API server rejects or drops both fields (strict field validation rejects them; otherwise they are pruned). ([#68](https://github.com/k8s-lynq/lynq/pull/68), [#78](https://github.com/k8s-lynq/lynq/pull/78))

### Helm: the CRDs survive `helm uninstall` [#helm-the-crds-survive-helm-uninstall]

The 1.2.1 chart marks the CRDs `helm.sh/resource-policy: keep` (`crds.keep`, default `true`), so `helm uninstall` no longer deletes every LynqHub, LynqForm and LynqNode. The policy takes effect only once the release has been upgraded to 1.2.1: until then, uninstalling deletes the CRDs. ([#66](https://github.com/k8s-lynq/lynq/pull/66))

### Labels and annotations from `spec.metadata` reach the cluster [#labels-and-annotations-from-specmetadata-reach-the-cluster]

Labels and annotations written in a resource's `spec.metadata` are now applied, merged under `labelsTemplate` and `annotationsTemplate`. 1.2.0 dropped them. **Resources that set them are re-applied once after the upgrade**, with the labels and annotations added. Check that nothing selects on a label that is about to appear, such as a Service selector or a NetworkPolicy. ([#76](https://github.com/k8s-lynq/lynq/pull/76))

### Removed NetworkPolicies, HPAs and PDBs are cleaned up [#removed-networkpolicies-hpas-and-pdbs-are-cleaned-up]

A NetworkPolicy, HorizontalPodAutoscaler or PodDisruptionBudget removed from a LynqForm under 1.2.0 or earlier stayed in the cluster, and its LynqNode forgot it. 1.2.1 cleans up only the ones still listed in `status.appliedResources`. Delete the others yourself. ([#75](https://github.com/k8s-lynq/lynq/pull/75))

### Alert rules and the Grafana dashboard [#alert-rules-and-the-grafana-dashboard]

1.2.1 adds four alert rules for lifecycle hooks and a Lifecycle Hooks row to the Grafana dashboard. Re-apply them:

```bash
kubectl apply -f https://raw.githubusercontent.com/k8s-lynq/lynq/v1.2.1/config/prometheus/alerts.yaml
# Grafana: re-import config/monitoring/grafana-dashboard.json from the v1.2.1 tag
```

## Upgrading from 1.1.23 to 1.2.0 [#upgrading-from-11x-to-120]

The Kubernetes minimum is unchanged (v1.28). The changes below are the ones an operator running 1.1.23 notices, each with a link to its pull request. From an earlier 1.1.x, also read the [CHANGELOG](https://github.com/k8s-lynq/lynq/blob/main/CHANGELOG.md) up to 1.1.23. For example, `progressDeadlineSeconds` had no effect before 1.1.23, which also added the `LynqFormRolloutFailed` alert. For an overview of the release, read [Lynq 1.2: PostgreSQL and SQLite datasources](/blog/lynq-1-2-postgresql-sqlite).

### LynqHub CRD: PostgreSQL and SQLite [#lynqhub-crd-postgresql-and-sqlite]

`spec.source` gains `postgresql` and `sqlite`, and `type` accepts `postgresql` and `sqlite` besides `mysql`. A new validation rule requires the block that matches `type` and no other one. Existing MySQL hubs already satisfy it. Apply the CRDs before the controller (Helm does this for you). For SQLite, the manager needs a read-only mount per namespace (Helm: `manager.volumes` and `manager.volumeMounts`). See [Datasource Configuration](/docs/guides/datasource). ([#56](https://github.com/k8s-lynq/lynq/pull/56))

### Helm: `namespace.create` defaults to unset [#helm-namespacecreate-defaults-to-unset]

`helm install ... --namespace lynq-system --create-namespace` now works without `--set namespace.create=false`. A namespace the chart created is never deleted on upgrade or uninstall. See [Helm: things to watch](#helm-things-to-watch) for the namespace permissions this needs, and for releases outside `lynq-system`. ([#55](https://github.com/k8s-lynq/lynq/pull/55))

### Conflicts are no longer counted as failures [#conflicts-are-no-longer-counted-as-failures]

A LynqNode whose only problem is a conflict now reports `Degraded=True` / `ResourceConflicts` and `failedResources: 0`. 1.1.x reported `ResourceFailuresAndConflicts` for every conflict. As a result:

- `lynqnode_resources_failed` and the critical `LynqNodeResourcesFailed` alert leave out pure conflicts. Those still raise the warning `LynqNodeResourcesConflicted`, and the critical `LynqNodeDegraded` and `LynqNodeNotReady`, because the node is `Degraded=True` and `Ready=False`.
- `LynqNodeResourcesMismatch` now also requires `lynqnode_resources_conflicted == 0`.
- The LynqHub's `failed` count, `maxSkew` and the LynqForm rollout still count such a node as failed, and its dependents are still skipped.

If your own alerts, dashboards or scripts match on `ResourceFailuresAndConflicts`, or treat `failedResources > 0` as "has a conflict", update them. ([#54](https://github.com/k8s-lynq/lynq/pull/54))

Neither install method updates the alert rules or the Grafana dashboard. Re-apply them yourself. In 1.2.0, the alerts' `runbook_url` also moved to `/docs/operate/runbooks`.

```bash
kubectl apply -f https://raw.githubusercontent.com/k8s-lynq/lynq/v1.2.1/config/prometheus/alerts.yaml
# Grafana: re-import config/monitoring/grafana-dashboard.json from the v1.2.1 tag
```

### A conflict found by the periodic force-reapply now stays visible [#a-conflict-found-by-the-periodic-force-reapply-now-stays-visible]

In 1.1.x, an external `kubectl patch` that took over a field Lynq manages showed up as a single `ResourceConflict` event, and the next reconcile reported the node as healthy again. In 1.2.0, the conflict stays on the LynqNode until it is resolved. A conflict shows on the node within about 10 minutes of the upgrade (one force-reapply interval), and the alerts fire once it has lasted their `for` duration. **Expect the critical `LynqNodeDegraded` within about 15 minutes of the upgrade, `LynqNodeResourcesConflicted` within about 20, and the critical `LynqNodeNotReady` within about 25.** These conflicts already existed under 1.1.x. Resolve each one by giving the field back, or set `conflictPolicy: Force` on that resource. ([#51](https://github.com/k8s-lynq/lynq/pull/51))

### Stricter Deployment readiness [#stricter-deployment-readiness]

A Deployment is Ready only once no pod of an older ReplicaSet is left, the same condition `kubectl rollout status` waits for. A Deployment whose RollingUpdate cannot finish (new pods crash while old ones keep serving) looked Ready under 1.1.x. After the upgrade, it becomes not ready and fails after `timeoutSeconds`. If its LynqForm sets `maxSkew` and the node is already on the current LynqForm generation, the rollout turns `Failed` as soon as the node does. It does not wait for `progressDeadlineSeconds`, which only limits nodes that have neither failed nor finished their update. To find such Deployments before you upgrade:

```bash
kubectl get deployments -A -o json | jq -r '.items[]
  | select((.status.replicas // 0) > (.status.updatedReplicas // 0))
  | "\(.metadata.namespace)/\(.metadata.name)"'
```

A Deployment that stays on this list is one 1.2.0 will report. Fix its rollout, or expect the failure. ([#48](https://github.com/k8s-lynq/lynq/pull/48))

### Templated `targetNamespace` is rendered into the LynqNode [#templated-targetnamespace-is-rendered-into-the-lynqnode]

On its first sync after the upgrade, each LynqHub rewrites the LynqNodes that still store a templated `targetNamespace` (such as `"{{ .uid }}-ns"`). It writes the rendered namespace, which is the one their objects already live in. The write is outside `maxSkew` and does not start a rollout. Resources stuck as failed for this reason recover by themselves.

One case changes tracking. A templated `targetNamespace` that renders to the LynqNode's own namespace now makes a same-namespace resource. It gets an ownerReference and loses the `lynq.sh/node` and `lynq.sh/node-namespace` labels. If you select those resources by those labels, switch to the ownerReference. ([#50](https://github.com/k8s-lynq/lynq/pull/50))

## See Also [#see-also]

- [Installation](/docs/install): first-time install and uninstall
- [Helm Chart README](https://github.com/k8s-lynq/lynq/blob/main/chart/README.md): every chart value, including `namespace.create`
- [Runbooks](/docs/operate/runbooks): what to do when an alert fires after the upgrade
- [CHANGELOG](https://github.com/k8s-lynq/lynq/blob/main/CHANGELOG.md): every release's changes