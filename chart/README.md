# Lynq Operator Helm Chart

The official Helm chart for installing the Lynq Operator.

## Overview

The Lynq Operator reads rows from a datasource and creates, updates and deletes a set of Kubernetes resources for each row. This chart installs the operator, its CRDs, RBAC and admission webhooks.

## Prerequisites

- **Kubernetes** 1.23+
- **Helm** 3.8+
- **cert-manager** v1.13+, required in every environment for the webhook certificates
  - The webhooks validate and default the CRDs
  - Installation: `kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml`
  - Install it before installing lynq

### Why cert-manager is Required

The Lynq Operator uses admission webhooks for:
- **Validation**: rejects an invalid LynqHub or LynqForm when it is created or updated (for example duplicate resource IDs, dependency cycles, template syntax errors)
- **Defaulting**: sets default values on LynqHub and LynqForm objects
- **References**: checks that every `dependIds` entry names a resource in the same LynqForm. `hubId` must be set; whether that LynqHub exists is checked by the LynqForm controller, not the webhook

The API server calls the webhooks over TLS, so they need a certificate. cert-manager issues and renews it.

cert-manager is required in every environment, local development included, so that the same validation runs everywhere.

[CERT-MANAGER.md](./CERT-MANAGER.md) covers the dependency in detail, with troubleshooting and an FAQ.

## Installation

### Add Helm Repository

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm repo update
```

### Install the Chart

#### Quick Start (Local Development)

For local development with minikube or kind:

```bash
# Step 1: Install cert-manager (REQUIRED)
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml

# Wait for cert-manager to be ready
kubectl wait --for=condition=Available --timeout=300s -n cert-manager \
  deployment/cert-manager \
  deployment/cert-manager-webhook \
  deployment/cert-manager-cainjector

# Step 2: Install lynq with local values
helm install lynq lynq/lynq \
  -f https://raw.githubusercontent.com/k8s-lynq/lynq/main/chart/values-local.yaml \
  --namespace lynq-system \
  --create-namespace

# or pin a specific release (add --devel to allow -alpha pre-releases)
helm install lynq lynq/lynq \
  -f https://raw.githubusercontent.com/k8s-lynq/lynq/v1.2.0/chart/values-local.yaml \
  --version 1.2.0 \
  --namespace lynq-system \
  --create-namespace
```

**Note**: The local values use a lower CPU limit and a self-signed certificate issuer. Webhooks stay enabled, as in production.

#### Production Installation

For production environments with webhooks and monitoring:

```bash
# ⚠️  STEP 1: Install cert-manager FIRST (REQUIRED)
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml

# Wait for cert-manager to be ready (IMPORTANT: Do not proceed until ready)
kubectl wait --for=condition=Available --timeout=300s deployment/cert-manager -n cert-manager
kubectl wait --for=condition=Available --timeout=300s deployment/cert-manager-webhook -n cert-manager
kubectl wait --for=condition=Available --timeout=300s deployment/cert-manager-cainjector -n cert-manager

# Verify cert-manager is working
kubectl get pods -n cert-manager

# STEP 2: Install lynq
helm install lynq lynq/lynq \
  -f https://raw.githubusercontent.com/k8s-lynq/lynq/main/chart/values-prod.yaml \
  --namespace lynq-system \
  --create-namespace
```

**Important**: Without cert-manager the installation fails, because the webhook certificate cannot be issued.

#### Custom Installation

```bash
helm install lynq lynq/lynq \
  --set image.tag=v1.0.0 \
  --set webhook.enabled=true \
  --set monitoring.enabled=true \
  --namespace lynq-system \
  --create-namespace
```

## Uninstallation

```bash
helm uninstall lynq -n lynq-system
```

The CRDs, and every LynqHub, LynqForm and LynqNode, stay: with `crds.keep` (the default) they
carry `helm.sh/resource-policy: keep`, and `helm uninstall` lists them as kept. A later
`helm install` takes them over again.

**Charts up to 1.2.0 delete them.** Those charts ignored `crds.keep`, so `helm uninstall` of a
release still on one deletes the CRDs and every LynqHub, LynqForm and LynqNode. Upgrade the release
to a later chart first: the policy takes effect once a release has been upgraded to a chart that
sets it. Back up your LynqHubs and LynqForms either way
(`kubectl get lynqhubs,lynqforms -A -o yaml > lynq-backup.yaml`).

To remove the CRDs, and with them every LynqHub, LynqForm and LynqNode:

```bash
kubectl delete crd lynqhubs.operator.lynq.sh
kubectl delete crd lynqforms.operator.lynq.sh
kubectl delete crd lynqnodes.operator.lynq.sh
```

## Upgrading

The chart ships the CRDs as templates, so `helm upgrade` updates them along with the operator.
Pass the values you installed with rather than `--reuse-values`, which keeps the old chart's
defaults:

```bash
helm get values lynq -n lynq-system -o yaml > lynq-values.yaml
helm repo update
helm upgrade lynq lynq/lynq \
  --namespace lynq-system \
  --version 1.2.0 \
  -f lynq-values.yaml
```

Never upgrade by uninstalling and reinstalling: with a chart up to 1.2.0, `helm uninstall` deletes
the CRDs and, with them, every LynqHub, LynqForm and LynqNode. See the [upgrade guide](https://lynq.sh/docs/upgrade) for
what to check before and after, rollback, and the changes from 1.1.x to 1.2.0.

## Configuration

### Key Configuration Parameters

| Parameter | Description | Default |
|-----------|-------------|---------|
| `replicaCount` | Number of operator replicas | `1` |
| `image.registry` | Container image registry | `ghcr.io` |
| `image.repository` | Container image repository | `k8s-lynq/lynq` |
| `image.tag` | Container image tag | `""` (uses Chart appVersion) |
| `image.pullPolicy` | Image pull policy | `IfNotPresent` |
| `manager.logLevel` | Log level (debug, info, error) | `info` |
| `webhook.enabled` | Enable admission webhooks | `true` |
| `certManager.enabled` | Enable cert-manager integration | `true` |
| `monitoring.enabled` | Enable Prometheus ServiceMonitor | `false` |
| `rbac.create` | Create RBAC resources | `true` |
| `serviceAccount.create` | Create ServiceAccount | `true` |
| `namespace.name` | Namespace the operator is installed into (empty: the release namespace) | `lynq-system` |
| `namespace.create` | Whether the chart creates `namespace.name`; see [Namespace](#namespace). Leave unset with `--create-namespace`; pass `false` if Helm cannot read namespaces, or with a chart up to 1.1.23 (which defaults to `true` and fails without it) | unset |
| `crds.keep` | Keep the CRDs, and every LynqHub, LynqForm and LynqNode, on `helm uninstall` and Argo CD application deletion; see [Uninstallation](#uninstallation). Charts up to 1.2.0 ignored it | `true` |
| `crds.annotations` | Annotations added to each CRD | `{}` |

### Manager Configuration

| Parameter | Description | Default |
|-----------|-------------|---------|
| `manager.leaderElection` | Enable leader election | `true` |
| `manager.healthProbeBindAddress` | Health probe bind address | `:8081` |
| `manager.metricsBindAddress` | Metrics bind address | `:8443` |
| `manager.logLevel` | Log verbosity level | `info` |
| `manager.args` | Additional command-line arguments | `[]` |
| `manager.env` | Additional environment variables | `[]` |
| `manager.volumes` | Additional volumes for the manager pod, for example a SQLite datasource directory | `[]` |
| `manager.volumeMounts` | Additional volume mounts for the manager container | `[]` |

**Log Levels:**
- `info` (default): Shows important events (creation, deletion, errors)
- `debug`: Shows detailed reconciliation logs (useful for troubleshooting)
- `error`: Shows only errors

### Resource Configuration

| Parameter | Description | Default |
|-----------|-------------|---------|
| `resources.limits.cpu` | CPU limit | `500m` |
| `resources.limits.memory` | Memory limit | `128Mi` |
| `resources.requests.cpu` | CPU request | `10m` |
| `resources.requests.memory` | Memory request | `64Mi` |

### Webhook Configuration

| Parameter | Description | Default |
|-----------|-------------|---------|
| `webhook.enabled` | Enable webhooks | `true` |
| `webhook.port` | Webhook server port | `9443` |
| `webhook.certificate.issuerName` | Certificate issuer name | `selfsigned-issuer` |
| `webhook.certificate.issuerKind` | Certificate issuer kind | `Issuer` |
| `webhook.certificate.duration` | Certificate duration | `2160h` (90 days) |

### Monitoring Configuration

| Parameter | Description | Default |
|-----------|-------------|---------|
| `monitoring.enabled` | Enable Prometheus ServiceMonitor | `false` |
| `monitoring.interval` | Scrape interval | `30s` |
| `monitoring.scrapeTimeout` | Scrape timeout | `10s` |

### Namespace

The chart installs into `namespace.name` (`lynq-system`), whatever `--namespace` says. Install
with `--namespace lynq-system --create-namespace`: Helm creates the namespace and the chart
leaves it to Helm. If the identity running Helm cannot read namespaces, add
`--set namespace.create=false`: the chart then neither renders nor looks it up.

`namespace.create` for the release namespace (the one given to `--namespace`):

| Value | In a cluster | Rendered without a cluster (`helm template`, Argo CD) |
|---|---|---|
| `false` | not rendered, nothing looked up | not rendered |
| unset (default) or `true` | not rendered (Helm creates it), unless an earlier release of this chart created it | rendered, as charts up to 1.1.23 did |

Installed into another release namespace, the chart creates `namespace.name` itself when it is
missing, unless `namespace.create` is `false`; even then it looks the namespace up, to keep one an
earlier release created.

A namespace the chart created is kept on every upgrade and on uninstall
(`helm.sh/resource-policy: keep`, and `argocd.argoproj.io/sync-options: Prune=false,Delete=false`,
so Argo CD neither prunes it nor deletes it with the application);
delete it yourself when nothing else lives there. Charts up to 1.1.23 did not keep it: upgrading
such a release with one of them deletes the namespace and the operator in it, so upgrade it
straight to a later chart.

With the default, an Argo CD application installed into `lynq-system` keeps the Namespace in its
manifest across the upgrade (charts up to 1.1.23 rendered it), so a prune cannot remove it. If
another application or `CreateNamespace=true` owns the namespace, set `namespace.create=false`.
A client-side preview (`helm template`, `helm diff`) shows the Namespace where the real install
leaves it to Helm, unless `namespace.create` is `false`.

Unless `namespace.create` is `false` for the release namespace, the chart looks namespaces up
(`namespace.name`, and `kube-system` to tell a cluster from a cluster-less render), which needs
`get` on namespaces for the identity running Helm. A namespace the release created is re-applied on
every upgrade (its chart labels change), which needs `patch` too. A namespace created by a Helm
older than 3.2, which set no release annotations, is not recognised as the release's.

### Full Configuration

See [values.yaml](./values.yaml) for all available configuration options.

## Examples

### Example 1: Custom Resource Limits

```bash
# Install cert-manager first (if not already installed)
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml

# Install with custom resource limits
helm install lynq lynq/lynq \
  --set resources.limits.cpu=1000m \
  --set resources.limits.memory=256Mi \
  --namespace lynq-system \
  --create-namespace
```

### Example 2: Production with Monitoring

```bash
helm install lynq lynq/lynq \
  --set webhook.enabled=true \
  --set certManager.enabled=true \
  --set monitoring.enabled=true \
  --set monitoring.labels.prometheus=kube-prometheus \
  --set resources.limits.cpu=1000m \
  --set resources.limits.memory=512Mi \
  --namespace lynq-system \
  --create-namespace
```

### Example 3: High Availability

```bash
helm install lynq lynq/lynq \
  --set replicaCount=3 \
  --set affinity.podAntiAffinity.preferredDuringSchedulingIgnoredDuringExecution[0].weight=100 \
  --set affinity.podAntiAffinity.preferredDuringSchedulingIgnoredDuringExecution[0].podAffinityTerm.topologyKey=kubernetes.io/hostname \
  --namespace lynq-system \
  --create-namespace
```

### Example 4: SQLite Datasource Directory

A LynqHub with `source.type: sqlite` in namespace `production` reads files from `/var/lib/lynq/sqlite/production` in the manager container. Mount that directory read-only, from a volume in the operator's namespace:

```yaml
manager:
  volumes:
    - name: sqlite-production
      persistentVolumeClaim:
        claimName: lynq-sqlite-production
  volumeMounts:
    - name: sqlite-production
      mountPath: /var/lib/lynq/sqlite/production
      readOnly: true
```

The manager runs as UID 65532, so the files must be readable by that user. See the [datasource guide](https://lynq.sh/docs/guides/datasource#sqlite-connection) for snapshots and WAL files.

### Example 5: Custom Image

```bash
helm install lynq lynq/lynq \
  --set image.registry=my-registry.io \
  --set image.repository=my-org/lynq \
  --set image.tag=custom-v1.0.0 \
  --namespace lynq-system \
  --create-namespace
```

## Environment-Specific Values

### Local Development (`values-local.yaml`)

For minikube, kind or k3d:
- Webhooks enabled (validation and defaulting)
- cert-manager required (install it first)
- Lower CPU limit (`200m`)
- Shorter probe delays and periods
- Self-signed certificate issuer

```bash
# Install cert-manager first (REQUIRED)
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml
kubectl wait --for=condition=Available --timeout=300s -n cert-manager deployment/cert-manager-webhook

# Install lynq
helm install lynq lynq/lynq \
  -f values-local.yaml \
  --namespace lynq-system \
  --create-namespace
```

### Production (`values-prod.yaml`)

For production clusters:
- Webhooks enabled, with a `ClusterIssuer` (`letsencrypt-prod`; change it to your issuer)
- cert-manager required (install it first)
- Prometheus ServiceMonitor enabled
- NetworkPolicy enabled
- Higher resource limits
- Two replicas with pod anti-affinity

```bash
# Install cert-manager first
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml
kubectl wait --for=condition=Available --timeout=300s -n cert-manager deployment/cert-manager-webhook

# Install lynq
helm install lynq lynq/lynq \
  -f values-prod.yaml \
  --namespace lynq-system \
  --create-namespace
```

## Troubleshooting

### Operator Pod Not Starting

Check logs:
```bash
kubectl logs -n lynq-system -l control-plane=controller-manager
```

### Webhook Certificate Issues

**Symptom**: Operator pod fails to start with webhook certificate errors, or ValidatingWebhookConfiguration shows no CA bundle.

**Diagnosis**:
```bash
# Check if cert-manager is installed
kubectl get pods -n cert-manager

# Check if certificate is created
kubectl get certificate -n lynq-system

# Check certificate details
kubectl describe certificate -n lynq-system

# Check if secret is created
kubectl get secret -n lynq-system | grep cert
```

**Solution**:
1. If cert-manager is not installed:
   ```bash
   kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml
   kubectl wait --for=condition=Available --timeout=300s -n cert-manager deployment/cert-manager-webhook
   ```

2. If certificate is not ready, check cert-manager logs:
   ```bash
   kubectl logs -n cert-manager -l app=cert-manager
   ```

cert-manager cannot be skipped by setting `webhook.enabled=false`. The manager always registers its
webhooks (`cmd/main.go`), and the webhook server exits at startup when it finds no certificate, so a
release without the certificate never becomes Ready.

### CRDs Not Installed

Check if CRDs exist:
```bash
kubectl get crd | grep operator.lynq.sh
```

If missing, manually install:
```bash
kubectl apply -f https://raw.githubusercontent.com/k8s-lynq/lynq/main/config/crd/bases/
```

## Development

### Testing Locally

```bash
# Lint the chart
helm lint ./chart

# Dry-run installation
helm install lynq ./chart \
  --dry-run --debug \
  --namespace lynq-system

# Template rendering
helm template lynq ./chart \
  -f ./chart/values-local.yaml
```

## Support

- **Documentation**: https://lynq.sh/
- **GitHub**: https://github.com/k8s-lynq/lynq
- **Issues**: https://github.com/k8s-lynq/lynq/issues
- **Discussions**: https://github.com/k8s-lynq/lynq/discussions

## License

Apache License 2.0
