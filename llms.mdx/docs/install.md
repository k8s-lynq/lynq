# Installation (/docs/install)

This guide covers deploying Lynq to a production or staging cluster. To try it on a local kind cluster first, see [Quick Start](/docs/quickstart).

## Prerequisites [#prerequisites]

| Component | Minimum version | Notes |
|-----------|----------------|-------|
| Kubernetes | v1.28+ | v1.31+ for latest test coverage |
| kubectl | Matches cluster | |
| cert-manager | **v1.13.0+** | **Required.** Manages webhook TLS automatically. |

### Install cert-manager [#install-cert-manager]

cert-manager must be running before Lynq is deployed. It provisions and renews the TLS certificates that Lynq's admission webhooks require.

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
  --create-namespace \
  --set namespace.create=false
```

`--create-namespace` creates `lynq-system`, so the chart must not create it too: `namespace.create=false`. From the next release the chart leaves the release namespace to Helm by default, but charts up to 1.1.23 default to `true` and without the flag fail with `namespaces "lynq-system" already exists`. Keep the flag: the command works with every version, and the chart then needs no permission to read namespaces.

The chart installs into `namespace.name` (`lynq-system`), not the namespace given with `--namespace`, so keep the two the same. Installed into another release namespace, the chart creates `lynq-system` itself.

See the [Helm Chart README](https://github.com/k8s-lynq/lynq/blob/main/chart/README.md) for all values.

### Kustomize [#kustomize]

```bash
kubectl apply -k https://github.com/k8s-lynq/lynq/config/default
```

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

Increase memory before scaling beyond a few hundred LynqNodes. See [Resource Sizing](/docs/operate/sizing) for benchmarks and a CPU/memory model.

### Concurrency [#concurrency]

```yaml
args:
  - --hub-concurrency=3    # concurrent hub syncs (default: 3)
  - --form-concurrency=5   # concurrent form reconciliations (default: 5)
  - --node-concurrency=10  # concurrent node reconciliations (default: 10)
  - --leader-elect
```

### Multi-Architecture [#multi-architecture]

Pre-built images support `linux/amd64` and `linux/arm64`. Docker automatically selects the right image for your nodes.

## Upgrade [#upgrade]

<Callout type="warn" title="Installed into another namespace with a chart up to 1.1.23?">
If the release lives in a namespace other than `lynq-system` (for example `helm install lynq lynq/lynq` with no `--namespace`), the chart created `lynq-system` itself. Upgrading such a release with a chart up to 1.1.23 **deletes `lynq-system`**, the operator with it. Upgrade it straight to a later chart: from the next release the chart keeps a namespace it created (`helm.sh/resource-policy: keep`) on every upgrade and on uninstall. Check with `kubectl get ns lynq-system -o jsonpath='{.metadata.annotations.meta\.helm\.sh/release-name}'`: a release name there means the chart manages the namespace.

Argo CD, which renders the chart without a cluster, needs nothing: unless `namespace.create` is `false`, the chart then renders the namespace, so it stays in the application's manifest.
</Callout>

Always upgrade CRDs before upgrading the operator:

```bash
# 1. Upgrade CRDs (preserves existing data)
kubectl apply -f config/crd/bases/

# 2. Upgrade operator
helm upgrade lynq lynq/lynq --namespace lynq-system
# or:
kubectl set image -n lynq-system \
  deployment/lynq-controller-manager \
  manager=ghcr.io/k8s-lynq/lynq:v1.1.23
```

To roll back:
```bash
kubectl rollout undo -n lynq-system deployment/lynq-controller-manager
```

## Uninstall [#uninstall]

```bash
# Remove operator (keeps CRDs and node data)
helm uninstall lynq --namespace lynq-system
# lynq-system stays (Helm does not delete the namespace); remove it when nothing else lives there:
# kubectl delete namespace lynq-system
# or: kubectl delete -k config/default

# Remove CRDs — this deletes all LynqHub, LynqForm, and LynqNode resources
make uninstall
# or: kubectl delete crd lynqhubs.operator.lynq.sh lynqforms.operator.lynq.sh lynqnodes.operator.lynq.sh
```

<Callout type="warn" title="CRD deletion is destructive">
Deleting the CRDs deletes all custom resources. Back up your LynqHub and LynqForm manifests before running `make uninstall`.
</Callout>

## Troubleshooting Installation [#troubleshooting-installation]

**`no such file or directory: tls.crt`** — cert-manager is not ready or not installed:
```bash
kubectl get pods -n cert-manager
# If missing: install cert-manager (see Prerequisites above)
kubectl rollout restart -n lynq-system deployment/lynq-controller-manager
```

**`AlreadyExists` on CRDs** — normal during upgrades. The apply is idempotent.

**`namespaces "lynq-system" already exists`** — the install used `--create-namespace` with a chart up to 1.1.23, whose `namespace.create` defaults to `true`. Add `--set namespace.create=false`. `helm install` may have left a failed release behind: `helm uninstall lynq -n lynq-system` first.

**`ImagePullBackOff`** — cluster can't reach `ghcr.io`. Check network policies or configure an image pull secret.

**`Forbidden: cannot create resource`** — RBAC not applied:
```bash
kubectl apply -f config/rbac/
```

## See Also [#see-also]

- [Quick Start](/docs/quickstart) — try the customer-web example on a local kind cluster
- [Configuration](/docs/reference/configuration) — all operator flags and settings
- [Security](/docs/operate/security) — RBAC, credential management, and audit logging
- [Monitoring](/docs/operate/monitoring) — Prometheus metrics and alerting