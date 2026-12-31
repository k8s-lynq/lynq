# Installation (/docs/install)

Install Lynq on a production or staging cluster with Helm, Kustomize or from source. To try it on a local kind cluster first, see [Quick Start](/docs/quickstart).

## Prerequisites [#prerequisites]

| Component | Minimum version | Notes |
|-----------|----------------|-------|
| Kubernetes | v1.28+ | Run in production from v1.28. E2E-tested on v1.32–v1.34 |
| kubectl | Matches cluster | |

cert-manager is not required. A release up to 1.2.1 does require it.

## Install [#install]

### Helm (Recommended) [#helm-recommended]

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm repo update

helm install lynq lynq/lynq \
  --namespace lynq-system \
  --create-namespace
```

`--create-namespace` creates `lynq-system`, and the chart leaves the namespace to Helm. To decide this, the chart reads namespaces (`get` on namespaces). If the identity running Helm cannot, add `--set namespace.create=false` and the chart looks nothing up.

If you pin a chart version up to 1.1.23 (`--version`), add the same flag. Otherwise the install fails with `namespaces "lynq-system" already exists`.

The chart installs into `namespace.name` (`lynq-system`), not the namespace given with `--namespace`, so keep the two the same. If the release namespace is a different one, the chart creates `lynq-system` itself.

See the [Helm Chart README](https://github.com/k8s-lynq/lynq/blob/main/chart/README.md) for all values.

### Kustomize [#kustomize]

`config/default` on its own sets the image to `lynq:latest`, which no registry serves. Install through a small overlay that pins the release and the image (image tags have no `v`):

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

```bash
kubectl apply -k lynq/
```

Keep the overlay: [upgrading](/docs/upgrade#kustomize) changes its `ref` and `newTag`.

### Webhook Certificate [#webhook-certificate]

The API server calls Lynq's admission webhooks over TLS. The operator issues the certificate itself, keeps it in Secret `lynq-webhook-cert`, and renews it 120 days before it expires.

What you do depends on your cluster:

| Your cluster | What to do |
|---|---|
| New to Lynq, with or without cert-manager | Nothing. The operator issues the certificate. |
| New to Lynq, and cert-manager must issue the certificate | Install [cert-manager](https://cert-manager.io) v1.13+ first. Then add `--set certManager.enabled=true` (Helm), or use `config/certmanager` in place of `config/default` (Kustomize). |
| Already runs Lynq 1.2.1 or earlier | Read [who issues the certificate after the upgrade](/docs/upgrade#cert-manager-is-optional). Do not remove cert-manager first. |

This is about the certificate of Lynq's own webhooks. If your LynqForms create Ingresses whose certificates come from cert-manager, as in [Custom Domain Provisioning](/examples/custom-domains), you still need it for those.

For why Lynq stopped needing cert-manager and how the move was tested, read [Lynq no longer needs cert-manager](/blog/lynq-without-cert-manager).

### From Source [#from-source]

```bash
git clone https://github.com/k8s-lynq/lynq.git
cd lynq
make install                                    # install CRDs
make deploy IMG=ghcr.io/k8s-lynq/lynq:latest  # deploy operator
```

## Verify [#verify]

```bash
kubectl get deployment -n lynq-system lynq-controller-manager
kubectl get crd | grep operator.lynq.sh
```

Expected CRDs:
```
lynqhubs.operator.lynq.sh
lynqforms.operator.lynq.sh
lynqnodes.operator.lynq.sh
```

If the operator pod is not Ready, look at its events, then see [Webhook certificate](/docs/operate/troubleshooting#webhook-certificate):
```bash
kubectl describe pod -n lynq-system -l control-plane=controller-manager
```

## Configuration [#configuration]

### Resource Limits [#resource-limits]

```yaml
# config/manager/manager.yaml (shipped defaults)
resources:
  limits:
    cpu: 500m
    memory: 128Mi
  requests:
    cpu: 10m
    memory: 64Mi
```

Raise the memory before you go past a few hundred LynqNodes. [Resource Sizing](/docs/operate/sizing) has the benchmarks and a CPU and memory model.

### Concurrency [#concurrency]

```yaml
args:
  - --hub-concurrency=3    # concurrent hub syncs (default: 3)
  - --form-concurrency=5   # concurrent form reconciliations (default: 5)
  - --node-concurrency=10  # concurrent node reconciliations (default: 10)
  - --leader-elect
```

### Multi-Architecture [#multi-architecture]

Images are published for `linux/amd64` and `linux/arm64` as one multi-arch tag. Each node pulls the image for its own architecture.

## Upgrade [#upgrade]

See [Upgrade](/docs/upgrade) for the Helm and the non-Helm steps, rollback, and what changes in each release. The commands for each path:

```bash
# Helm: the chart updates the CRDs too
helm upgrade lynq lynq/lynq --namespace lynq-system --version 1.3.1 -f lynq-values.yaml

# Without Helm: CRDs first, then the rest (image tags have no "v")
kubectl apply -k "https://github.com/k8s-lynq/lynq/config/crd?ref=v1.3.1"
kubectl apply -k lynq/   # your overlay pinned to ?ref=v1.3.1 and ghcr.io/k8s-lynq/lynq:1.3.1
```

<Callout type="warn" title="Installed into another namespace with a chart up to 1.1.23?">
Upgrading such a release with a chart up to 1.1.23 **deletes `lynq-system`**, the operator with it. Upgrade it straight to 1.2.0 or later. See [Helm: things to watch](/docs/upgrade#helm-things-to-watch).
</Callout>

## Uninstall [#uninstall]

[Removing only the operator](#remove-only-the-operator) keeps the workloads Lynq created running. [Deleting everything](#delete-everything) deletes them. It needs a running operator, so if you want it, do it before you remove the operator.

### Remove only the operator [#remove-only-the-operator]

The CRDs, every LynqHub, LynqForm and LynqNode, and the resources Lynq created all stay. Until you install Lynq again, it no longer updates or repairs those resources.

With Helm, check the chart version first (`helm list -n lynq-system`). Charts up to 1.2.0 ignore `crds.keep`, so uninstalling such a release deletes the CRDs. Upgrade the release first. A release with `crds.keep: false` deletes them too: set it to `true` first.

```bash
helm uninstall lynq --namespace lynq-system
```

With Kustomize or from source, do not run `kubectl delete -k lynq/` or `make undeploy`: both delete the CRDs. This command leaves out the CRDs and the namespace (from a checkout, use `config/default` in place of `lynq/`):

```bash
kubectl delete -k lynq/ --dry-run=client -o name \
  | grep -vE '^(namespace|customresourcedefinition)' \
  | xargs kubectl delete -n lynq-system
```

Both ways leave the `lynq-system` namespace and the Secret with the webhook certificate (`lynq-webhook-cert`, or `lynq-serving-cert` with cert-manager). A later install reuses `lynq-webhook-cert`. Delete the namespace only if it holds no LynqHub, LynqForm, LynqNode or workload: they would be deleted with it.

### Delete everything [#delete-everything]

<Callout type="warn" title="CRD deletion is destructive">
Deleting the CRDs deletes every LynqHub, LynqForm and LynqNode. It also deletes the resources Lynq created or took over with `deletionPolicy: Delete`, the default, in every namespace. Resources with `Retain` stay. Three cases can lose data:

- **A PersistentVolumeClaim with `Delete`**: its data is lost too, unless the volume's `persistentVolumeReclaimPolicy` is `Retain`.
- **A Namespace with `Delete`**: everything in it is deleted, including resources with `Retain`.
- **A custom resource with `Delete` that manages a database or storage**, for example through Crossplane: its controller can delete the real database or bucket and its data.

Back up your LynqHub and LynqForm manifests first. `make uninstall`, `make undeploy` and `kubectl delete -k` delete the CRDs too.
</Callout>

If your LynqForms use [lifecycle hooks](/docs/concepts/lifecycle-hooks), deleting the CRDs runs the `preDelete` and `postDelete` hooks of every node. To skip them, mark every node first:

```bash
kubectl annotate lynqnodes --all -A lynq.sh/skip-hooks=true
```

Delete the CRDs while the operator runs. This also deletes the resources Lynq created with `deletionPolicy: Delete`; those with `Retain` stay. Without the operator, nodes keep their finalizer, hooks or not, and the deletion never finishes.

```bash
kubectl delete crd lynqhubs.operator.lynq.sh lynqforms.operator.lynq.sh lynqnodes.operator.lynq.sh
# or, from a checkout: make uninstall
```

Then remove the operator. `helm uninstall` keeps the `lynq-system` namespace. The Kustomize and `make` commands delete it with everything in it, including resources with `Retain`.

```bash
helm uninstall lynq --namespace lynq-system
# or, for a Kustomize install: kubectl delete -k lynq/ --ignore-not-found
# or, from a checkout: make undeploy ignore-not-found=true
```

If the CRDs hang in `Terminating` because the operator was removed first, install the operator again. It finishes the deletion. Then remove the operator again.

## Troubleshooting Installation [#troubleshooting-installation]

**The operator pod is running but never Ready**: it has no webhook certificate yet. See [Webhook certificate](/docs/operate/troubleshooting#webhook-certificate).

**`AlreadyExists` on CRDs**: normal during upgrades. The apply is idempotent.

**`namespaces "lynq-system" already exists`**: the install used `--create-namespace` with a chart up to 1.1.23, whose `namespace.create` defaults to `true`. Add `--set namespace.create=false`. If `helm install` left a failed release behind, run `helm uninstall lynq -n lynq-system` first.

**`ImagePullBackOff`**: the cluster cannot reach `ghcr.io`. Check network policies, or configure an image pull secret.

**`Forbidden: cannot create resource`**: the operator's ClusterRole is missing or does not cover that kind. Check with the command below. If it prints `no` for a kind that has its own field in LynqForm, run your install command again. For any other kind, grant the access yourself, as [Multi-Tenant Isolation](/docs/operate/security#multi-tenant-isolation) does for ResourceQuota.
```bash
kubectl auth can-i create <resource> \
  --as=system:serviceaccount:lynq-system:lynq-controller-manager
```

## See Also [#see-also]

- [Quick Start](/docs/quickstart): try the customer-web example on a local kind cluster
- [Configuration](/docs/reference/configuration): every operator flag and setting
- [Security](/docs/operate/security): RBAC, credentials and audit logging
- [Monitoring](/docs/operate/monitoring): Prometheus metrics and alerting