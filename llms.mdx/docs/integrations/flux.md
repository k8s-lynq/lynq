# Flux Integration Guide (/docs/integrations/flux)

Use Lynq with Flux to give each database row its own GitOps scope: a `GitRepository` and a `Kustomization`. Lynq creates them when the row is activated and deletes them when it is deactivated.

## Overview [#overview]

Flux is a set of GitOps controllers for Kubernetes that keeps a cluster in sync with configuration sources (Git repositories, Helm repositories, OCI artifacts). With Lynq, each row gets its own Flux sources, and Flux deploys that row's applications from them.

```mermaid
flowchart LR
    Node["LynqNode"]
    Sources["GitRepository<br/>Kustomization"]
    Flux["Flux controllers"]
    Git["Git repository"]
    Apps["Workloads"]

    Node --> Sources --> Flux --> Apps
    Git --> Flux

    class Node node
    class Sources k8s
    class Flux,Git ext
    class Apps ok
```

## Prerequisites [#prerequisites]

<Callout type="info" title="Requirements">
- Kubernetes cluster v1.28+
- Lynq installed
- Git repository for storing manifests
- Flux CLI v2.0+ (optional, for installation)
</Callout>

## Installation [#installation]

### 1. Install Flux [#1-install-flux]

Install Flux with its CLI or with its manifests.

#### Installation via Flux CLI (Recommended) [#installation-via-flux-cli-recommended]

```bash
# Install Flux CLI
curl -s https://fluxcd.io/install.sh | sudo bash

# Bootstrap Flux (creates GitOps repository structure)
flux bootstrap github \
  --owner=myorg \
  --repository=fleet-infra \
  --branch=main \
  --path=clusters/my-cluster \
  --personal

# Or bootstrap with GitLab
flux bootstrap gitlab \
  --owner=myorg \
  --repository=fleet-infra \
  --branch=main \
  --path=clusters/my-cluster \
  --personal
```

#### Installation via Manifests [#installation-via-manifests]

```bash
# Install Flux controllers directly
kubectl apply -f https://github.com/fluxcd/flux2/releases/latest/download/install.yaml
```

#### Verify Installation [#verify-installation]

```bash
# Check Flux controllers
kubectl get pods -n flux-system

# Check Flux CRDs
kubectl get crd | grep fluxcd

# Check Flux version
flux --version

# Check cluster status
flux check

# Allow Lynq to manage Flux resources
kubectl apply -f - <<EOF
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: lynq-flux
rules:
- apiGroups:
  - source.toolkit.fluxcd.io
  - kustomize.toolkit.fluxcd.io
  - helm.toolkit.fluxcd.io
  resources: ["*"]
  verbs: [create, delete, get, list, patch, update, watch]
EOF
kubectl create clusterrolebinding lynq-flux \
  --clusterrole=lynq-flux \
  --serviceaccount=lynq-system:lynq-controller-manager
```

### 2. Prepare Git Repository [#2-prepare-git-repository]

Create a Git repository with one directory per row:

```bash
my-fleet/
├── base/                    # Shared base configurations
│   ├── deployment.yaml
│   ├── service.yaml
│   └── kustomization.yaml
├── nodes/                   # Per-node overlays
│   ├── node-alpha/
│   │   ├── kustomization.yaml
│   │   └── patches.yaml
│   ├── node-beta/
│   │   ├── kustomization.yaml
│   │   └── patches.yaml
└── README.md
```

### 3. Create Git Credentials (if private repository) [#3-create-git-credentials-if-private-repository]

```bash
# Create Git credentials secret
kubectl create secret generic git-credentials \
  --namespace default \
  --from-literal=username=git \
  --from-literal=password=your-personal-access-token

# Or use SSH key
kubectl create secret generic git-ssh-credentials \
  --namespace default \
  --from-file=identity=/path/to/private-key \
  --from-file=identity.pub=/path/to/public-key \
  --from-literal=known_hosts="$(ssh-keyscan github.com)"
```

## Basic Example: GitOps Deployment per Node [#basic-example-gitops-deployment-per-node]

This LynqForm creates a `GitRepository` and a `Kustomization` for each row:

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: node-with-gitops
  namespace: default
spec:
  hubId: my-hub

  # Flux GitRepository for source
  manifests:
  - id: git-source
    nameTemplate: "{{ .uid }}-gitrepo"
    spec:
      apiVersion: source.toolkit.fluxcd.io/v1
      kind: GitRepository
      metadata:
        labels:
          lynq.sh/uid: "{{ .uid }}"
      spec:
        interval: 1m
        url: https://github.com/myorg/my-fleet
        ref:
          branch: main
        secretRef:
          name: git-credentials  # Optional, for private repos

  # Flux Kustomization for deployment
  - id: kustomization
    nameTemplate: "{{ .uid }}-kustomization"
    dependIds: ["git-source"]
    waitForReady: true
    timeoutSeconds: 600
    spec:
      apiVersion: kustomize.toolkit.fluxcd.io/v1
      kind: Kustomization
      metadata:
        labels:
          lynq.sh/uid: "{{ .uid }}"
      spec:
        interval: 5m
        path: "./nodes/{{ .uid }}"  # Node-specific path
        prune: true
        wait: true
        timeout: 5m
        sourceRef:
          kind: GitRepository
          name: "{{ .uid }}-gitrepo"

        # Post-build variable substitution
        postBuild:
          substitute:
            NODE_ID: "{{ .uid }}"
            # Use extraValueMappings for custom variables
            NODE_URL: "{{ index . \"nodeUrl\" }}"
            PLAN_ID: "{{ index . \"planId\" | default \"basic\" }}"

        # Health checks
        healthChecks:
        - apiVersion: apps/v1
          kind: Deployment
          name: "{{ .uid }}-app"
          namespace: default
```

What happens:

1. Lynq creates a `GitRepository` for each active row.
2. Flux fetches the repository at the `interval` set on it.
3. The `Kustomization` applies the manifests from the row's path.
4. Flux substitutes the variables listed in `postBuild.substitute`.
5. Flux runs the health checks and reports readiness.
6. When the LynqNode is deleted, Lynq deletes the Flux resources (with the default `deletionPolicy: Delete`).

## How It Works [#how-it-works]

### Workflow [#workflow]

1. **LynqNode created**: the LynqHub controller creates a LynqNode for the row.
2. **Flux sources created**: the LynqNode controller applies `GitRepository`, `HelmRepository` or `OCIRepository` objects.
3. **Flux fetches and applies**: the source controller fetches artifacts, and the kustomize or helm controller applies them.
4. **Applications deployed**: Flux creates the Kubernetes resources from the Git, Helm or OCI source.
5. **Ongoing sync**: Flux polls the sources at `interval` and reverts drift.
6. **Health checks**: Flux reports a `Kustomization` ready when its health checks pass.
7. **LynqNode deleted**: Lynq deletes the Flux resources if `deletionPolicy` is `Delete`.

### State Management [#state-management]

- **Git**: holds all application configuration.
- **Flux state**: kept in the status of Kubernetes objects (`GitRepository`, `Kustomization`).
- **No local state**: the Flux controllers keep no state of their own, so they can be redeployed without losing data.

### Co-Management Rules (Lynq + Flux on the same resource) [#co-management-rules-lynq--flux-on-the-same-resource]

When Lynq and Flux both apply the same resource, follow these rules so they do not revert each other:

1. **Use `patchStrategy: apply` (SSA)** on Lynq's template. Lynq's field manager is `lynq-operator`, and Flux's kustomize controller uses its own. SSA keeps the fields each manager owns.
2. **Do not let a Flux `Kustomization` strip or override Lynq's tracking metadata.** Lynq owns these keys:
   - `lynq.sh/applied-hash` (annotation): removing it triggers a re-apply on every reconcile.
   - `lynq.sh/apply-start-time` (annotation): removing it resets the readiness-timeout clock.
   - `lynq.sh/deletion-policy` (annotation), `lynq.sh/node` and `lynq.sh/node-namespace` (labels): internal tracking.
3. **Decide which controller owns which fields**, and write the templates to match. List the fields you leave to Flux in Lynq's `ignoreFields`, so Lynq keeps the live value instead of applying its own.
4. **Do not use `patchStrategy: replace`** on resources both tools manage. On every apply it wipes each field not in Lynq's template, including labels and annotations Flux added and spec fields of any other manager.

If Flux and Lynq keep reverting each other, find the manager that owns the disputed field:

```bash
kubectl get <resource> -o yaml --show-managed-fields
```

Then move the field to one side in the templates.

## Advanced Examples [#advanced-examples]

### Example 1: Helm Chart Deployment per Node [#example-1-helm-chart-deployment-per-node]

Deploy a Helm chart with values from each row:

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: node-with-helm
  namespace: default
spec:
  hubId: my-hub

  # Helm repository source
  manifests:
  - id: helm-repo
    nameTemplate: "{{ .uid }}-helmrepo"
    spec:
      apiVersion: source.toolkit.fluxcd.io/v1
      kind: HelmRepository
      spec:
        interval: 10m
        url: https://charts.bitnami.com/bitnami

  # Helm release with custom values
  - id: helm-release
    nameTemplate: "{{ .uid }}-app-release"
    dependIds: ["helm-repo"]
    waitForReady: true
    timeoutSeconds: 900
    spec:
      apiVersion: helm.toolkit.fluxcd.io/v2
      kind: HelmRelease
      spec:
        interval: 5m
        chart:
          spec:
            chart: postgresql
            version: "12.x.x"
            sourceRef:
              kind: HelmRepository
              name: "{{ .uid }}-helmrepo"

        # Per-node values
        values:
          auth:
            username: "{{ .uid }}"
            database: "{{ .uid }}_db"
          primary:
            persistence:
              size: 10Gi
          metrics:
            enabled: true

        # Override with ConfigMap/Secret
        valuesFrom:
        - kind: ConfigMap
          name: "{{ .uid }}-helm-values"
          optional: true
```

### Example 2: Multi-Source Kustomization [#example-2-multi-source-kustomization]

Combine base configuration from one repository with overlays from another:

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: node-multi-source
  namespace: default
spec:
  hubId: my-hub

  manifests:
  # Base configuration source
  - id: base-source
    nameTemplate: "{{ .uid }}-base-gitrepo"
    spec:
      apiVersion: source.toolkit.fluxcd.io/v1
      kind: GitRepository
      spec:
        interval: 5m
        url: https://github.com/myorg/app-base
        ref:
          tag: v1.0.0

  # Node-specific overlays source
  - id: overlay-source
    nameTemplate: "{{ .uid }}-overlay-gitrepo"
    spec:
      apiVersion: source.toolkit.fluxcd.io/v1
      kind: GitRepository
      spec:
        interval: 1m
        url: https://github.com/myorg/node-configs
        ref:
          branch: "nodes/{{ .uid }}"
        include:                     # Copy the base repository into ./base
        - repository:
            name: "{{ .uid }}-base-gitrepo"
          toPath: base

  # The overlay's kustomization.yaml lists ./base in its resources
  - id: multi-kustomization
    nameTemplate: "{{ .uid }}-multi-kustomization"
    dependIds: ["base-source", "overlay-source"]
    spec:
      apiVersion: kustomize.toolkit.fluxcd.io/v1
      kind: Kustomization
      spec:
        interval: 5m
        path: "./"
        prune: true
        sourceRef:
          kind: GitRepository
          name: "{{ .uid }}-overlay-gitrepo"

        # Values from the row
        patches:
        - patch: |
            apiVersion: apps/v1
            kind: Deployment
            metadata:
              name: app
            spec:
              template:
                metadata:
                  labels:
                    lynq.sh/uid: "{{ .uid }}"
          target:
            kind: Deployment
```

## Best Practices [#best-practices]

### 1. Use Branch-per-Node Strategy [#1-use-branch-per-node-strategy]

Keep each row's configuration on its own branch:

```yaml
spec:
  manifests:
  - id: git-source
    spec:
      apiVersion: source.toolkit.fluxcd.io/v1
      kind: GitRepository
      spec:
        ref:
          branch: "nodes/{{ .uid }}"  # Per-node branch
```

### 2. Implement Progressive Rollouts [#2-implement-progressive-rollouts]

Deploy to staging rows first, then production:

```yaml
# LynqForm for staging nodes
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: staging-nodes
spec:
  hubId: my-hub
  manifests:
  - id: git-source
    spec:
      apiVersion: source.toolkit.fluxcd.io/v1
      kind: GitRepository
      spec:
        ref:
          branch: staging  # Staging branch

---
# LynqForm for production nodes
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: production-nodes
spec:
  hubId: my-hub
  manifests:
  - id: git-source
    spec:
      apiVersion: source.toolkit.fluxcd.io/v1
      kind: GitRepository
      spec:
        ref:
          branch: production  # Production branch (stable)
```

### 3. Use Kustomize for Environment-Specific Configuration [#3-use-kustomize-for-environment-specific-configuration]

Lay out the repository as a base and overlays:

```
my-fleet/
├── base/
│   ├── deployment.yaml
│   ├── service.yaml
│   └── kustomization.yaml
└── overlays/
    ├── staging/
    │   ├── kustomization.yaml
    │   └── patches.yaml
    └── production/
        ├── kustomization.yaml
        └── patches.yaml
```

### 4. Set Appropriate Sync Intervals [#4-set-appropriate-sync-intervals]

A shorter interval picks up changes sooner and puts more load on Git and the API server:

```yaml
spec:
  manifests:
  - id: git-source
    spec:
      apiVersion: source.toolkit.fluxcd.io/v1
      kind: GitRepository
      spec:
        interval: 1m  # Fast sync for development
        # interval: 10m  # Slower sync for production (reduce API calls)
```

### 5. Use Health Checks [#5-use-health-checks]

Have Flux check that the resources are ready before it reports the `Kustomization` ready:

```yaml
spec:
  manifests:
  - id: kustomization
    spec:
      apiVersion: kustomize.toolkit.fluxcd.io/v1
      kind: Kustomization
      spec:
        wait: true  # Wait for resources to be ready
        timeout: 5m
        healthChecks:
        - apiVersion: apps/v1
          kind: Deployment
          name: app
          namespace: default
```

### 6. Use Webhook Receivers [#6-use-webhook-receivers]

A Git webhook tells Flux to fetch on each push, instead of waiting for the next `interval`:

```bash
# Install Flux webhook receiver
flux create receiver github-receiver \
  --namespace default \
  --type github \
  --event ping \
  --event push \
  --secret-ref webhook-token \
  --resource GitRepository/my-gitrepo

# Configure GitHub webhook to POST to receiver URL
```

### 7. Monitor Flux Resources [#7-monitor-flux-resources]

```bash
# Check Flux sources
kubectl get gitrepositories,helmrepositories,ocirepositories -A

# Check Flux deployments
kubectl get kustomizations,helmreleases -A

# Check specific node's Flux resources
kubectl get gitrepository,kustomization -l lynq.sh/uid=node-alpha

# View Flux events
flux events --for Kustomization/node-alpha-kustomization -n default

# View Flux logs
flux logs --follow --level=info
```

## Verification Commands [#verification-commands]

After deploying, check each side:

```bash
# 1. Check LynqNodes created Flux resources
kubectl get gitrepositories,kustomizations -l lynq.sh/uid

# Example output:
# NAME                                              URL                                      READY   STATUS
# gitrepository.source.toolkit.fluxcd.io/acme-gitrepo   https://github.com/myorg/my-fleet   True    Fetched revision: main@sha1:abc123
# gitrepository.source.toolkit.fluxcd.io/beta-gitrepo   https://github.com/myorg/my-fleet   True    Fetched revision: main@sha1:abc123

# NAME                                                  READY   STATUS
# kustomization.kustomize.toolkit.fluxcd.io/acme-kustomization   True    Applied revision: main@sha1:abc123
# kustomization.kustomize.toolkit.fluxcd.io/beta-kustomization   True    Applied revision: main@sha1:abc123

# 2. Verify GitRepository is fetching
kubectl get gitrepository acme-gitrepo -o jsonpath='{.status.conditions[?(@.type=="Ready")].message}'
# Expected: stored artifact for revision 'main@sha1:abc123def456...'

# 3. Verify Kustomization is applied
kubectl get kustomization acme-kustomization -o jsonpath='{.status.conditions[?(@.type=="Ready")].message}'
# Expected: Applied revision: main@sha1:abc123def456...

# 4. Check last applied revision
flux get kustomizations acme-kustomization -n default
# Expected output:
# NAME                  REVISION            SUSPENDED   READY   MESSAGE
# acme-kustomization    main@sha1:abc123    False       True    Applied revision: main@sha1:abc123

# 5. Force reconciliation
flux reconcile kustomization acme-kustomization --with-source -n default

# 6. Check deployed resources by node
kubectl get all -l node-id=acme

# 7. View Flux events for a specific Kustomization
flux events --for Kustomization/acme-kustomization -n default

# 8. View source-controller logs
kubectl logs -n flux-system deploy/source-controller --tail=50
```

Check both systems together:

```bash
# Combined health check
echo "=== LynqNode Status ===" && \
kubectl get lynqnode acme-node-with-gitops -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}' && \
echo "" && \
echo "=== Flux GitRepository Status ===" && \
kubectl get gitrepository acme-gitrepo -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}' && \
echo "" && \
echo "=== Flux Kustomization Status ===" && \
kubectl get kustomization acme-kustomization -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}'

# Expected: True / True / True (all Ready)
```

Find why a row is not syncing:

```bash
# Compare revisions across all node GitRepositories
kubectl get gitrepositories -o custom-columns='NAME:.metadata.name,REVISION:.status.artifact.revision,READY:.status.conditions[?(@.type=="Ready")].status'

# Example output (healthy):
# NAME              REVISION                        READY
# acme-gitrepo      main@sha1:abc123def456...      True
# beta-gitrepo      main@sha1:abc123def456...      True
# gamma-gitrepo     main@sha1:abc123def456...      True

# Example output (unhealthy - one node out of sync):
# NAME              REVISION                        READY
# acme-gitrepo      main@sha1:abc123def456...      True
# beta-gitrepo      main@sha1:old789xyz...         False   # ← Sync failed
# gamma-gitrepo     main@sha1:abc123def456...      True
```

## Troubleshooting [#troubleshooting]

### GitRepository Sync Fails [#gitrepository-sync-fails]

**Problem:** Flux fails to sync from Git repository.

**Solution:**

1. **Check GitRepository status:**
   ```bash
   kubectl describe gitrepository node-alpha-gitrepo
   ```

2. **Verify Git credentials:**
   ```bash
   kubectl get secret git-credentials -o yaml
   ```

3. **Test Git connectivity:**
   ```bash
   flux reconcile source git node-alpha-gitrepo -n default
   ```

4. **Check Flux logs:**
   ```bash
   kubectl logs -n flux-system deploy/source-controller
   ```

### Kustomization Apply Fails [#kustomization-apply-fails]

**Problem:** Flux fails to apply manifests from Git.

**Solution:**

1. **Check Kustomization status:**
   ```bash
   kubectl describe kustomization node-alpha-kustomization
   ```

2. **View last applied revision:**
   ```bash
   flux get kustomizations node-alpha-kustomization -n default
   ```

3. **Manually reconcile:**
   ```bash
   flux reconcile kustomization node-alpha-kustomization --with-source -n default
   ```

4. **Check for invalid manifests:**
   ```bash
   # Clone repo and validate
   kustomize build ./path/to/manifests
   ```

### Health Check Timeout [#health-check-timeout]

**Problem:** Kustomization fails with health check timeout.

**Solution:**

1. **Check resource status directly:**
   ```bash
   kubectl get deployment node-alpha-app -o wide
   kubectl describe deployment node-alpha-app
   ```

2. **Increase timeout:**
   ```yaml
   spec:
     timeout: 10m  # Increase from 5m
   ```

3. **Disable wait for troubleshooting:**
   ```yaml
   spec:
     wait: false  # Temporarily disable
   ```

### Suspended Flux Resources [#suspended-flux-resources]

**Problem:** Flux resources are suspended and not reconciling.

**Solution:**

```bash
# Check if suspended
flux get sources git -n default
flux get kustomizations -n default

# Resume reconciliation
flux resume source git node-alpha-gitrepo -n default
flux resume kustomization node-alpha-kustomization -n default
```

### Post-Build Substitution Fails [#post-build-substitution-fails]

**Problem:** Variables not substituted in manifests.

**Solution:**

1. **Check variable syntax in manifests:**
   ```yaml
   # Correct syntax
   value: ${NODE_ID}

   # NOT this
   value: {{ .NODE_ID }}
   ```

2. **Verify substitution config:**
   ```yaml
   spec:
     postBuild:
       substitute:
         NODE_ID: "node-alpha"
       substituteFrom:  # Optional: Load from ConfigMap/Secret
       - kind: ConfigMap
         name: cluster-vars
   ```

3. **Check Kustomization logs:**
   ```bash
   kubectl logs -n flux-system deploy/kustomize-controller | grep node-alpha
   ```

## Integration with Other Tools [#integration-with-other-tools]

### SOPS [#sops]

Encrypt Secrets with SOPS before you commit them to Git, and let Flux decrypt them:

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: node-with-sops
spec:
  hubId: my-hub
  manifests:
  - id: git-source
    nameTemplate: "{{ .uid }}-gitrepo"
    spec:
      apiVersion: source.toolkit.fluxcd.io/v1
      kind: GitRepository
      spec:
        interval: 1m
        url: https://github.com/myorg/my-fleet
        ref:
          branch: main

  - id: kustomization
    nameTemplate: "{{ .uid }}-kustomization"
    dependIds: ["git-source"]
    spec:
      apiVersion: kustomize.toolkit.fluxcd.io/v1
      kind: Kustomization
      spec:
        interval: 5m
        path: "./nodes/{{ .uid }}"
        prune: true
        sourceRef:
          kind: GitRepository
          name: "{{ .uid }}-gitrepo"

        # Decrypt SOPS-encrypted Secrets
        decryption:
          provider: sops
          secretRef:
            name: sops-gpg
```

### External Secrets Operator [#external-secrets-operator]

Sync Secrets from an external vault:

```yaml
# In your Git repository
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: ${NODE_ID}-db-credentials
spec:
  refreshInterval: 1h
  secretStoreRef:
    name: vault-backend
    kind: SecretStore
  target:
    name: ${NODE_ID}-db-credentials
  data:
  - secretKey: password
    remoteRef:
      key: nodes/${NODE_ID}/db-password
```

### Prometheus Monitoring [#prometheus-monitoring]

Monitor Flux resources with Prometheus:

```bash
# Flux exports metrics on :8080/metrics
kubectl port-forward -n flux-system deploy/source-controller 8080:8080

# Sample metrics
gotk_reconcile_duration_seconds_bucket
```

## Performance Considerations [#performance-considerations]

### Optimize Git Repository Structure [#optimize-git-repository-structure]

- **Shallow clones**: Flux clones Git repositories shallowly by default.
- **Split large repositories**: use several `GitRepository` objects for a large monorepo.
- **Sparse checkout** (Flux v2.6 or later): clone only the paths you need.

### Reduce API Load [#reduce-api-load]

- **Longer sync intervals** for environments that rarely change.
- **Webhook receivers** instead of polling.
- **[Persistent storage](https://fluxcd.io/flux/installation/configuration/vertical-scaling/#persistent-storage-for-flux-internal-artifacts)** for the source-controller cache.

### Scale Flux Controllers [#scale-flux-controllers]

```yaml
# flux-system/kustomization.yaml: more workers in the one active replica.
# A second replica only waits for the leader election.
patches:
- patch: |
    - op: add
      path: /spec/template/spec/containers/0/args/-
      value: --concurrent=10
  target:
    kind: Deployment
    name: kustomize-controller
```

## See Also [#see-also]

- [Templates](/docs/guides/templates): template variables and functions for Flux resource names.
- [Policies](/docs/concepts/policies): `deletionPolicy: Retain` keeps Flux resources after a LynqNode is deleted.
- [ExternalDNS Integration](/docs/integrations/external-dns): a DNS record per row, next to the Flux deployments.
- [Flux OCI Sources](https://fluxcd.io/docs/components/source/ocirepositories/): deploy from OCI registries (`OCIRepository` and `Kustomization`).
- [Flux Image Automation](https://fluxcd.io/docs/components/image/): Flux updates image tags in Git when a new version is pushed.