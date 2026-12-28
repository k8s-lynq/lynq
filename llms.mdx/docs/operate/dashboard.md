# Dashboard (/docs/operate/dashboard)

Lynq Dashboard is a web UI that shows the Hub → Form → Node topology and resource status. Use it to find degraded nodes and open the resources behind them.

<Callout type="info" title="Time to working">
~2 minutes with Docker. ~10 minutes for an in-cluster Kubernetes deployment.
</Callout>

## How It Works [#how-it-works]

- The Dashboard reads LynqHub, LynqForm, and LynqNode CRs via the Kubernetes API.
- It renders the Hub → Form → Node hierarchy and shows resource status (Ready, Degraded, Failed counts) per node.
- It stores no data. It is a read-only view of cluster state, and the UI refetches it every 30 seconds.
- For a LynqNode whose LynqForm has [lifecycle hooks](/docs/concepts/lifecycle-hooks), it shows `status.hooks`: the phase on the node's card, and on the node's page the hook run, its Job and attempt, and the command that retries a failed apply hook or skips a stuck delete hook.

## What It Shows [#what-it-shows]

These screens come from a real cluster: the `customer-web` example in the `customers` namespace,
and the three deliberately broken LynqForms of
[`examples/troubleshooting`](https://github.com/k8s-lynq/lynq/tree/main/examples/troubleshooting) in
`troubleshoot`.

**Overview** counts every LynqHub, LynqForm, LynqNode and resource by status.

A LynqNode is Failed if it has failed resources or if Conflicted or Degraded is True. Otherwise, it is Ready when its Ready condition is True and Pending while it rolls out or recovers. A LynqForm is Failed when its rollout phase is Failed. Otherwise, Applied=True shows Ready and the other states show Pending.

The topology counts failed LynqNodes for each LynqForm. The Forms list and detail show total and ready node counts. The screenshots below show the status rules from the release in which they were captured.

<DashboardShot name="overview" alt="Lynq Dashboard Overview: 2 LynqHubs, both ready; 4 LynqForms, 1 ready and 3 failed; 8 LynqNodes, 3 ready and 5 failed; 14 resources, 5 ready, 4 failed and 5 pending. Below, a bar chart of status by type, a ring of node status, and the most recent hubs, forms and nodes in the customers and troubleshoot namespaces." />

**Topology** draws Hub → Form → Node. A node's color is its status.

The Dashboard hides Secret contents. The topology omits orphaned Secrets.

The Dashboard reuses the cluster-wide list of orphaned resources for up to one minute between topology requests.

<DashboardShot name="topology" alt="Lynq Dashboard Topology view. Two LynqHubs named customers: the one in namespace customers has 2 of 2 nodes ready, acme-web and gamma-web under the web LynqForm; the one in troubleshoot has 1 of 6 ready, under the typo, slow and settings LynqForms, and its failed nodes are red." />

**Problems** dims everything healthy, so what needs you stands out.

<DashboardShot name="topology-problems" alt="Topology view in Problem Mode reporting 8 problems: the typo, slow and settings LynqForms and the failed LynqNodes acme-typo, gamma-typo, acme-slow, gamma-slow and acme-settings are outlined in red; the healthy hub, the web LynqForm and its nodes are faded." />

**Nodes** lists every LynqNode with its resource counts, filtered by status, hub, form or namespace.

<DashboardShot name="nodes" alt="Lynq Dashboard Nodes list: 8 nodes, 3 ready, 5 failed, 0 pending. acme-web and gamma-web in customers and gamma-settings in troubleshoot are Ready; acme-settings, acme-slow, acme-typo, gamma-slow and gamma-typo in troubleshoot are Failed, each card showing desired, ready, failed and skipped resources." />

## Choose Installation Method [#choose-installation-method]

| Method | Use Case | Difficulty |
|--------|----------|------------|
| [Docker (Local)](#docker-local) | Quick local testing | Easy |
| [Local Dev Server](#local-dev-server) | Dashboard development | Easy |
| [Kubernetes Deployment](#kubernetes-deployment) | Running in cluster | Medium |
| [Helm Chart](#helm-chart) | Managed in-cluster install | Medium |

## Docker (Local) [#docker-local]

Run the Dashboard on your local machine and connect to a cluster using your existing kubeconfig.

### Basic Usage [#basic-usage]

```bash
docker run -d \
  --name lynq-dashboard \
  -p 127.0.0.1:8080:8080 \
  -v ~/.kube/config:/kubeconfig:ro \
  ghcr.io/k8s-lynq/lynq-dashboard:latest \
  /app/bff-server -mode local -addr :8080 -kubeconfig /kubeconfig
```

The image starts in cluster mode (for running inside Kubernetes), so the command after the image
switches it to `-mode local`. The container runs as a non-root user, so `-kubeconfig` gives the
mounted file's path.

Open `http://localhost:8080` in your browser.

In local mode, the Dashboard accepts only `localhost`, `127.0.0.1` or `[::1]` as the HTTP Host.
The Host check does not authenticate requests.
Requests that change state require `Content-Type: application/json`. If one of these requests
includes an `Origin` header, it must match the request's scheme, host and port.

### Using a Specific Context [#using-a-specific-context]

To use a specific context from a kubeconfig with multiple clusters:

```bash
docker run -d \
  --name lynq-dashboard \
  -p 127.0.0.1:8080:8080 \
  -v ~/.kube/config:/kubeconfig:ro \
  ghcr.io/k8s-lynq/lynq-dashboard:latest \
  /app/bff-server -mode local -addr :8080 -kubeconfig /kubeconfig -context my-cluster-context
```

### EKS or Exec-Plugin Clusters (AWS, GKE, etc.) [#eks-or-exec-plugin-clusters-aws-gke-etc]

If your kubeconfig uses an exec-based credential plugin (such as `aws-iam-authenticator` or `gke-gcloud-auth-plugin`), the plugin binary is not available inside the Docker container. Run `kubectl proxy` on the host to handle authentication instead.

**Terminal 1**: start the proxy with host access enabled:

```bash
kubectl proxy --port=8001 \
  --context=<your-context> \
  --accept-hosts='.*'
```

**Terminal 2**: create a kubeconfig that points to the proxy, and run the Dashboard:

```bash
cat > /tmp/lynq-proxy.kubeconfig << 'EOF'
apiVersion: v1
kind: Config
clusters:
- cluster:
    server: http://host.docker.internal:8001
  name: proxy
contexts:
- context:
    cluster: proxy
    user: ""
  name: proxy
current-context: proxy
users: []
EOF

docker run --rm -p 127.0.0.1:8080:8080 \
  -v /tmp/lynq-proxy.kubeconfig:/app/.kube/config:ro \
  -e KUBECONFIG=/app/.kube/config \
  ghcr.io/k8s-lynq/lynq-dashboard:latest \
  /app/bff-server -mode local -addr :8080 -context proxy
```

Open `http://localhost:8080` in your browser. `kubectl proxy` handles cluster authentication, so no credentials enter the container.

<Callout type="info">
`--accept-hosts='.*'` is required because Docker containers connect via `host.docker.internal`, not `127.0.0.1`. Without it, kubectl proxy rejects the requests with `403 Forbidden`.
</Callout>

### Flags and Environment Variables [#flags-and-environment-variables]

The server (`/app/bff-server`) takes flags; the image runs it with `-mode cluster -addr :8080`.

| Flag | Default | Description |
|------|---------|-------------|
| `-mode` | `local` (image: `cluster`) | `local` reads a kubeconfig; `cluster` uses the Pod's ServiceAccount |
| `-addr` | `127.0.0.1:8080` in local mode, `:8080` in cluster mode | Address to listen on |
| `-kubeconfig` | `$KUBECONFIG`, then `~/.kube/config` | Kubeconfig path (local mode) |
| `-context` | current context | Kubeconfig context (local mode) |

| Variable | Default | Description |
|----------|---------|-------------|
| `KUBECONFIG` | (none) | Kubeconfig path when `-kubeconfig` is not given |
| `STATIC_DIR` | `/app/public` | Path to UI static files |

### Stop and Cleanup [#stop-and-cleanup]

```bash
docker stop lynq-dashboard
docker rm lynq-dashboard
```

## Local Dev Server [#local-dev-server]

Run the BFF and the UI dev server from source. Use this to work on the Dashboard itself, with hot reload.

### Prerequisites [#prerequisites]

- Go 1.25+
- Node.js 20+
- Source code cloned: `git clone https://github.com/k8s-lynq/lynq && cd lynq/dashboard`

### EKS or Exec-Plugin Clusters [#eks-or-exec-plugin-clusters]

If your cluster uses an exec-based credential plugin (such as `aws-iam-authenticator` or `gke-gcloud-auth-plugin`), run `kubectl proxy` on the host to handle authentication.

**Terminal 1**: start kubectl proxy:

```bash
kubectl proxy --port=8001 --context=<your-context>
```

**Terminal 2**: create a kubeconfig that points to the proxy, and start the BFF:

```bash
cat > /tmp/lynq-proxy.kubeconfig << 'EOF'
apiVersion: v1
kind: Config
clusters:
- cluster:
    server: http://localhost:8001
  name: proxy
contexts:
- context:
    cluster: proxy
    user: ""
  name: proxy
current-context: proxy
users: []
EOF

cd dashboard
KUBECONFIG=/tmp/lynq-proxy.kubeconfig go run ./bff/cmd/server -mode local -addr :8080 -context proxy
```

**Terminal 3**: start the UI dev server:

```bash
cd dashboard
npm --prefix ui run dev
```

Open `http://localhost:5173` (or the next available port if 5173 is in use).

<Callout type="info">
Unlike the Docker method, `kubectl proxy` does not need `--accept-hosts='.*'` here because the BFF runs on the host and connects to `localhost:8001` directly.
</Callout>

### Standard Clusters (kubeconfig with certificates) [#standard-clusters-kubeconfig-with-certificates]

If your kubeconfig uses certificate-based auth:

**Terminal 1**: start the BFF:

```bash
cd dashboard
make dev-bff
# or: go run ./bff/cmd/server -mode local -context <your-context>
```

**Terminal 2**: start the UI dev server:

```bash
cd dashboard
make dev-ui
```

Open `http://localhost:5173`.

## Kubernetes Deployment [#kubernetes-deployment]

Run the Dashboard as a Deployment in the cluster. It authenticates with its ServiceAccount, so it needs no kubeconfig.

### 1. Create Namespace (Optional) [#1-create-namespace-optional]

If Lynq Operator is already installed, the `lynq-system` namespace exists:

```bash
kubectl create namespace lynq-system --dry-run=client -o yaml | kubectl apply -f -
```

### 2. RBAC Setup [#2-rbac-setup]

Grant the Dashboard permission to read Lynq resources and the related Kubernetes resources:

```yaml
# dashboard-rbac.yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: lynq-dashboard
  namespace: lynq-system
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: lynq-dashboard
rules:
  # Lynq CRDs
  - apiGroups: ["operator.lynq.sh"]
    resources: ["lynqhubs", "lynqforms", "lynqnodes"]
    verbs: ["get", "list", "watch"]
  # Managed resources (read-only)
  - apiGroups: [""]
    resources: ["services", "configmaps", "persistentvolumeclaims", "serviceaccounts", "events", "namespaces"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["apps"]
    resources: ["deployments", "statefulsets", "daemonsets"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["batch"]
    resources: ["jobs", "cronjobs"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["networking.k8s.io"]
    resources: ["ingresses", "networkpolicies"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["policy"]
    resources: ["poddisruptionbudgets"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["autoscaling"]
    resources: ["horizontalpodautoscalers"]
    verbs: ["get", "list", "watch"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: lynq-dashboard
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: lynq-dashboard
subjects:
  - kind: ServiceAccount
    name: lynq-dashboard
    namespace: lynq-system
```

```bash
kubectl apply -f dashboard-rbac.yaml
```

### 3. Deployment and Service [#3-deployment-and-service]

```yaml
# dashboard-deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: lynq-dashboard
  namespace: lynq-system
  labels:
    app.kubernetes.io/name: lynq-dashboard
    app.kubernetes.io/component: dashboard
spec:
  replicas: 1
  selector:
    matchLabels:
      app.kubernetes.io/name: lynq-dashboard
  template:
    metadata:
      labels:
        app.kubernetes.io/name: lynq-dashboard
    spec:
      serviceAccountName: lynq-dashboard
      securityContext:
        runAsNonRoot: true
        runAsUser: 65532
        runAsGroup: 65532
        fsGroup: 65532
      containers:
        - name: dashboard
          image: ghcr.io/k8s-lynq/lynq-dashboard:latest
          command: ["/app/bff-server"]
          args:
            - "-mode"
            - "cluster"
            - "-addr"
            - ":8080"
          ports:
            - name: http
              containerPort: 8080
              protocol: TCP
          livenessProbe:
            httpGet:
              path: /healthz
              port: http
            initialDelaySeconds: 10
            periodSeconds: 30
          readinessProbe:
            httpGet:
              path: /readyz
              port: http
            initialDelaySeconds: 5
            periodSeconds: 10
          resources:
            requests:
              cpu: 50m
              memory: 64Mi
            limits:
              cpu: 200m
              memory: 256Mi
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities:
              drop:
                - ALL
---
apiVersion: v1
kind: Service
metadata:
  name: lynq-dashboard
  namespace: lynq-system
  labels:
    app.kubernetes.io/name: lynq-dashboard
spec:
  type: ClusterIP
  ports:
    - port: 80
      targetPort: http
      protocol: TCP
      name: http
  selector:
    app.kubernetes.io/name: lynq-dashboard
```

```bash
kubectl apply -f dashboard-deployment.yaml
```

### 4. Access Methods [#4-access-methods]

#### Port Forward (Development/Testing) [#port-forward-developmenttesting]

```bash
kubectl port-forward -n lynq-system svc/lynq-dashboard 8080:80
# Open http://localhost:8080 in browser
```

#### Ingress (Production) [#ingress-production]

The Dashboard has no built-in authentication. Put it behind an authenticating proxy such as
oauth2-proxy before exposing it. This example routes both the UI and API through an `oauth2-proxy`
Service on port `4180`. Configure the proxy to forward authenticated requests to
`http://lynq-dashboard.lynq-system.svc:80`.

```yaml
# dashboard-ingress.yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: lynq-dashboard
  namespace: lynq-system
  annotations:
    # Modify according to your Ingress Controller
    kubernetes.io/ingress.class: nginx
spec:
  rules:
    - host: lynq.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: oauth2-proxy
                port:
                  number: 4180
  tls:
    - hosts:
        - lynq.example.com
      secretName: lynq-dashboard-tls
```

```bash
kubectl apply -f dashboard-ingress.yaml
```

## Helm Chart [#helm-chart]

The Dashboard is included in the Lynq Helm Chart.

### Installation [#installation]

```bash
# Add Helm repo
helm repo add lynq https://k8s-lynq.github.io/lynq
helm repo update

# Install with Dashboard
helm install lynq lynq/lynq \
  --namespace lynq-system \
  --create-namespace \
  --set dashboard.enabled=true
```

### Key Configuration Options [#key-configuration-options]

```yaml
# values.yaml
dashboard:
  enabled: true
  replicaCount: 1
  image:
    repository: k8s-lynq/lynq-dashboard
    tag: latest
    pullPolicy: IfNotPresent
  resources:
    requests:
      cpu: 50m
      memory: 64Mi
    limits:
      cpu: 200m
      memory: 256Mi
  service:
    type: ClusterIP
    port: 80
  ingress:
    enabled: false
    className: nginx
    hosts:
      - host: lynq.example.com
        paths:
          - path: /
            pathType: Prefix
    tls: []
```

### Enable Ingress [#enable-ingress]

Before enabling the Helm Ingress, configure your Ingress controller to require authentication
through a proxy such as oauth2-proxy for both the UI and API.

```bash
helm get values lynq -n lynq-system -o yaml > lynq-values.yaml
helm upgrade lynq lynq/lynq \
  --namespace lynq-system \
  -f lynq-values.yaml \
  --set dashboard.enabled=true \
  --set dashboard.ingress.enabled=true \
  --set dashboard.ingress.hosts[0].host=lynq.example.com
```

## Feature Customization [#feature-customization]

### Hide External Links [#hide-external-links]

To hide the Documentation and GitHub links at the bottom of the Dashboard:

```yaml
# Add environment variables to Deployment
env:
  - name: VITE_HIDE_DOCS_LINK
    value: "true"
  - name: VITE_HIDE_GITHUB_LINK
    value: "true"
```

### Custom Links [#custom-links]

Point the external links to your own URLs:

```yaml
env:
  - name: VITE_DOCS_URL
    value: "https://internal-docs.company.com/lynq"
  - name: VITE_GITHUB_URL
    value: "https://github.internal.company.com/platform/lynq"
```

## Troubleshooting [#troubleshooting]

### CRDs Not Found [#crds-not-found]

If the Dashboard shows "No resources found":

1. Check that the Lynq CRDs are installed:
```bash
kubectl get crd | grep lynq
```

2. Check the RBAC permissions:
```bash
kubectl auth can-i list lynqhubs --as=system:serviceaccount:lynq-system:lynq-dashboard
```

### Permission Errors [#permission-errors]

```bash
# Check if ServiceAccount has correct permissions
kubectl describe clusterrolebinding lynq-dashboard
```

### Connection Errors [#connection-errors]

If Docker local mode cannot connect to the cluster:

1. Check that the kubeconfig file is mounted.
2. Check that the current context points to an accessible cluster:
```bash
kubectl config current-context
kubectl cluster-info
```

## See Also [#see-also]

- [Quickstart](/docs/quickstart): get started with Lynq.
- [Monitoring](/docs/operate/monitoring): Prometheus metrics and the Grafana dashboard.
- [Architecture](/docs/concepts/how-it-works): the Hub → Form → Node model the Dashboard draws.
- [Introducing Lynq Dashboard](/blog/introducing-lynq-dashboard): a video walkthrough, and the `kubectl` and `jq` commands it replaces.