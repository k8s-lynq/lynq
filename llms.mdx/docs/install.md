# Installation (/docs/install)

Install Lynq on a production or staging cluster with Helm, Kustomize or from source. To try it on a local kind cluster first, see [Quick Start](/docs/quickstart).

## Prerequisites [#prerequisites]

| Component | Minimum version | Notes |
|-----------|----------------|-------|
| Kubernetes | v1.28+ | Run in production from v1.28. E2E-tested on v1.32–v1.34 |
| kubectl | Matches cluster | |
| cert-manager | v1.13.0+ | Required. Issues and renews the webhook TLS certificates. |

### Install cert-manager [#install-cert-manager]

cert-manager must be running before you deploy Lynq. It issues and renews the TLS certificates for Lynq's admission webhooks:

```bash
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml

# Wait for all three cert-manager components to be ready
kubectl wait --for=condition=Available --timeout=300s -n cert-manager \
  deployment/cert-manager \
  deployment/cert-manager-webhook \
  deployment/cert-manager-cainjector
```

If cert-manager is already installed (v1.13.0+), skip this step.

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
  - https://github.com/k8s-lynq/lynq/config/default?ref=v1.2.1
images:
  - name: lynq
    newName: ghcr.io/k8s-lynq/lynq
    newTag: 1.2.1
```

```bash
kubectl apply -k lynq/
```

Keep the overlay: [upgrading](/docs/upgrade#kustomize) changes its `ref` and `newTag`.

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

If the operator pod is crashing, check webhook TLS first:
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

See [Upgrade](/docs/upgrade) for the Helm and the non-Helm steps, rollback, and what changes from 1.1.23 to 1.2.0 and from 1.2.0 to 1.2.1. The commands for each path:

```bash
# Helm: the chart updates the CRDs too
helm upgrade lynq lynq/lynq --namespace lynq-system --version 1.2.1 -f lynq-values.yaml

# Without Helm: CRDs first, then the rest (image tags have no "v")
kubectl apply -k "https://github.com/k8s-lynq/lynq/config/crd?ref=v1.2.1"
kubectl apply -k lynq/   # your overlay pinned to ?ref=v1.2.1 and ghcr.io/k8s-lynq/lynq:1.2.1
```

<Callout type="warn" title="Installed into another namespace with a chart up to 1.1.23?">
Upgrading such a release with a chart up to 1.1.23 **deletes `lynq-system`**, the operator with it. Upgrade it straight to 1.2.0 or later. See [Helm: things to watch](/docs/upgrade#helm-things-to-watch).
</Callout>

## Uninstall [#uninstall]

If your LynqForms use [lifecycle hooks](/docs/concepts/lifecycle-hooks), deleting LynqNodes or the CRDs while the operator runs fires the `preDelete` and `postDelete` hooks of every node. Delete LynqNodes and CRDs before the operator: once it is gone, nodes keep their finalizer, hooks or not, and are not deleted. To uninstall without running delete hooks, mark every node first, while the operator still runs:

```bash
kubectl annotate lynqnodes --all -A lynq.sh/skip-hooks=true
```

```bash
# Remove operator (keeps CRDs and node data; crds.keep, the default).
# A release still on a chart up to 1.2.0 deletes the CRDs and every LynqHub,
# LynqForm and LynqNode instead: upgrade it first (see the warning below).
helm uninstall lynq --namespace lynq-system
# lynq-system stays (Helm does not delete the namespace); remove it when nothing else lives there:
# kubectl delete namespace lynq-system
# or: kubectl delete -k config/default

# Remove CRDs — this deletes all LynqHub, LynqForm, and LynqNode resources
make uninstall
# or: kubectl delete crd lynqhubs.operator.lynq.sh lynqforms.operator.lynq.sh lynqnodes.operator.lynq.sh
```

<Callout type="warn" title="CRD deletion is destructive">
Deleting the CRDs deletes every LynqHub, LynqForm and LynqNode. Back up your LynqHub and LynqForm manifests before you run `make uninstall` or `kubectl delete -k`. Both delete the CRDs.

Helm charts up to 1.2.0 ignore `crds.keep`, so `helm uninstall` of such a release deletes the CRDs too. Later charts keep them, once the release has been upgraded to one.
</Callout>

## Troubleshooting Installation [#troubleshooting-installation]

**`no such file or directory: tls.crt`**: cert-manager is not installed or not ready.
```bash
kubectl get pods -n cert-manager
# If missing: install cert-manager (see Prerequisites above)
kubectl rollout restart -n lynq-system deployment/lynq-controller-manager
```

**`AlreadyExists` on CRDs**: normal during upgrades. The apply is idempotent.

**`namespaces "lynq-system" already exists`**: the install used `--create-namespace` with a chart up to 1.1.23, whose `namespace.create` defaults to `true`. Add `--set namespace.create=false`. If `helm install` left a failed release behind, run `helm uninstall lynq -n lynq-system` first.

**`ImagePullBackOff`**: the cluster cannot reach `ghcr.io`. Check network policies, or configure an image pull secret.

**`Forbidden: cannot create resource`**: RBAC is not applied.
```bash
kubectl apply -f config/rbac/
```

## See Also [#see-also]

- [Quick Start](/docs/quickstart): try the customer-web example on a local kind cluster
- [Configuration](/docs/reference/configuration): every operator flag and setting
- [Security](/docs/operate/security): RBAC, credentials and audit logging
- [Monitoring](/docs/operate/monitoring): Prometheus metrics and alerting