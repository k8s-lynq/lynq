# Security Guide (/docs/operate/security)

## Security Checklist [#security-checklist]

Check these before you run Lynq in production:

- [ ] MySQL and PostgreSQL passwords are stored in Secrets in the hub namespace and referenced via `passwordRef`.
- [ ] PostgreSQL hubs keep `sslMode: verify-full` (the default) unless the server is a local test instance. The MySQL block has no TLS setting.
- [ ] For SQLite, only trusted administrators can populate or replace files in the namespace directory. Mount it read-only on eligible manager replicas. All hubs in the namespace can query its files.
- [ ] The operator ClusterRole covers only the API groups your nodes need.
- [ ] The operator can write `secrets` only in the namespaces where node Secrets are created, and in `lynq-system`, where it keeps its webhook certificate ([single-namespace role](#minimal-single-namespace-role)).
- [ ] The Kubernetes audit policy records changes to `operator.lynq.sh` resources.
- [ ] Container images are scanned for vulnerabilities.
- [ ] A node isolation model is chosen (namespace-per-node is recommended).
- [ ] NetworkPolicies are applied if nodes should not reach each other.
- [ ] LynqForm write access is limited to people allowed to run workloads in the LynqNode namespaces ([lifecycle hook Jobs](#lifecycle-hook-jobs)).

## Credentials Management [#credentials-management]

Keep credentials in Kubernetes Secrets, never in CRDs or templates. Create the Secret:

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: mysql-credentials
  namespace: lynq-system
type: Opaque
stringData:
  password: your-secure-password
```

Reference it from the LynqHub:

```yaml
spec:
  source:
    mysql:
      passwordRef:
        name: mysql-credentials
        key: password
```

A `postgresql` block takes the same `passwordRef`. A SQLite hub has no credentials: access is controlled by who can write to the mounted directory.

**Rotating credentials**: update the Secret. On its next sync, the LynqHub sees the changed password and rebuilds its datasource connection. No pod restart is needed.

**Sensitive data in templates**: store only references in database columns, never the secrets themselves.

```sql
-- Store a reference, not the value
api_key_ref = "secret-acme-api-key"
```

```yaml
# Resolve the reference in templates
env:
  - name: API_KEY
    valueFrom:
      secretKeyRef:
        name: "{{ .uid }}-secrets"
        key: api-key
```

## RBAC [#rbac]

### Operator Permissions [#operator-permissions]

The names on this page (`lynq-controller-manager`, `lynq-manager-role`) are those of the plain manifests and of a Helm release named `lynq`, as in [Install](/docs/install). The chart derives them from the release name: a release named `ops` creates `ops-lynq-controller-manager`. The controller Deployment names its service account: `kubectl get deployment -n lynq-system -o jsonpath='{.items[*].spec.template.spec.serviceAccountName}'`.

The default RBAC in `config/rbac/` grants the operator service account (`lynq-controller-manager`):

| Resource | Verbs | Scope |
|----------|-------|-------|
| `lynqhubs`, `lynqforms`, `lynqnodes` | `create`, `delete`, `get`, `list`, `patch`, `update`, `watch` | Cluster |
| `lynqhubs/status`, `lynqforms/status`, `lynqnodes/status` | `get`, `update`, `patch` | Cluster |
| `namespaces` | `create`, `delete`, `get`, `list`, `patch`, `update`, `watch` | Cluster |
| Managed resources (Deployments, Services, etc.) | `create`, `delete`, `get`, `list`, `patch`, `update`, `watch` | Cluster |
| `jobs` (`batch`) | `create`, `delete`, `get`, `list`, `patch`, `update`, `watch` | Cluster. Also used for [lifecycle hook Jobs](#lifecycle-hook-jobs) |
| `events` | `create`, `patch` | Cluster |
| `leases` | `get`, `list`, `watch`, `create`, `update`, `patch`, `delete` | `lynq-system` |
| `secrets` | `create`, `delete`, `get`, `list`, `patch`, `update`, `watch` | Cluster |
| Lynq's own `validatingwebhookconfigurations` and `mutatingwebhookconfigurations` | `get`, `patch` | These two objects, for the CA of its [webhook certificate](/docs/install#webhook-certificate) |

### Lifecycle hook Jobs [#lifecycle-hook-jobs]

A LynqForm with `spec.hooks` makes the operator create Jobs with the image, command and `serviceAccountName` the form gives, in the LynqNode's namespace. Anyone who can edit a LynqForm can therefore run a pod as any ServiceAccount in those namespaces, through the operator's Job permission. Grant LynqForm write access only to people allowed to run workloads there.

- Pod Security Admission and ResourceQuotas of the namespace apply to hook pods.
- Delete hook Jobs have no ownerReference. They expire by `ttlSecondsAfterFinished` (3600 seconds unless the hook sets it).
- The operator reads Namespaces to skip delete hooks when the node's namespace is terminating.

See [Lifecycle hooks](/docs/concepts/lifecycle-hooks).

### Minimal Single-Namespace Role [#minimal-single-namespace-role]

The operator watches the kinds it manages in every namespace, so it does not start without cluster-wide `get`, `list` and `watch` on them, Secrets included. What you can limit is where it writes. In a copy of the operator's ClusterRole, reduce the managed resources to those three verbs, and grant the writes with a Role in each namespace that holds LynqNode resources. Also grant `create` and `update` on `secrets` with a Role in `lynq-system`, where the operator keeps its webhook certificate. The Role for a LynqNode namespace:

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: lynq-role
  namespace: production
rules:
- apiGroups: [""]
  resources: ["services", "configmaps", "secrets", "serviceaccounts", "persistentvolumeclaims"]
  verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
- apiGroups: ["apps"]
  resources: ["deployments", "statefulsets", "daemonsets"]
  verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
- apiGroups: ["networking.k8s.io"]
  resources: ["ingresses", "networkpolicies"]
  verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
- apiGroups: ["batch"]
  resources: ["jobs", "cronjobs"]
  verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
- apiGroups: [""]
  resources: ["events"]
  verbs: ["create", "patch"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: lynq-binding
  namespace: production
subjects:
- kind: ServiceAccount
  name: lynq-controller-manager
  namespace: lynq-system
roleRef:
  kind: Role
  name: lynq-role
  apiGroup: rbac.authorization.k8s.io
```

### Read-Only Viewer Role [#read-only-viewer-role]

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: lynq-viewer
rules:
- apiGroups: ["operator.lynq.sh"]
  resources: ["lynqhubs", "lynqforms", "lynqnodes"]
  verbs: ["get", "list", "watch"]
```

### Verify Permissions [#verify-permissions]

```bash
# Check a specific permission
kubectl auth can-i create deployments -n production \
  --as=system:serviceaccount:lynq-system:lynq-controller-manager

# List all permissions
kubectl auth can-i --list \
  --as=system:serviceaccount:lynq-system:lynq-controller-manager

# Debug "forbidden" errors in logs
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep forbidden
```

## Audit Logging [#audit-logging]

Configure the Kubernetes audit policy to record every change to Lynq resources:

```yaml
# audit-policy.yaml
apiVersion: audit.k8s.io/v1
kind: Policy
rules:
- level: RequestResponse
  resources:
  - group: "operator.lynq.sh"
    resources: ["lynqhubs", "lynqforms", "lynqnodes"]
```

Watch events for lifecycle changes:

```bash
kubectl get events --all-namespaces --field-selector involvedObject.kind=LynqNode
```

## Compliance Patterns [#compliance-patterns]

To isolate node resources with namespace-per-node, NetworkPolicy and ResourceQuota, see [Multi-Tenant Isolation](/docs/operate/security#multi-tenant-isolation).

Lynq policies that support common compliance requirements:

```yaml
# Retain PVC data after node deletion (compliance/audit)
persistentVolumeClaims:
  - id: data
    deletionPolicy: Retain

# Immutable audit log ConfigMap
configMaps:
  - id: audit-log
    creationPolicy: Once
```

## Vulnerability Management [#vulnerability-management]

```bash
# Scan operator image
trivy image ghcr.io/k8s-lynq/lynq:latest

# Check Go dependency vulnerabilities
go list -json -m all | nancy sleuth
```

## See Also [#see-also]

- [Multi-Tenant Isolation](/docs/operate/security#multi-tenant-isolation): namespace isolation, NetworkPolicy, ResourceQuota.
- [Configuration](/docs/reference/configuration): controller flags and resource limits.
- [Installation](/docs/install): initial RBAC setup with Helm or Kustomize.

## Multi-Tenant Isolation [#multi-tenant-isolation]

Each node can get its own namespace, NetworkPolicies and ResourceQuota from the same LynqForm. When a row is added, the LynqHub creates its LynqNode on the next sync, and the node's namespace, policies and quota are applied with its other resources.

<Callout type="info" title="Time to working">
About 10 minutes to apply the complete isolation template. A new node gets its isolation resources on the first sync that sees its row.
</Callout>

### How It Works [#how-it-works]

- **Namespace-per-node**: `targetNamespace: "{{ .uid }}"` puts each node's resources in a namespace of its own.
- **NetworkPolicy**: default-deny plus allow-internal rules keep traffic inside the node's namespace.
- **ResourceQuota**: CPU, memory and pod limits keep one node from using up cluster resources.

### Prerequisites [#prerequisites]

- A CNI that enforces NetworkPolicy (Calico, Cilium, Weave Net, or similar). Flannel does not enforce policies by default.
- Operator RBAC must allow `create` and `delete` on `namespaces` and all verbs on `networkpolicies`. The default `config/rbac/role.yaml` does.
- The templates below apply a ResourceQuota as a raw manifest, and the default role does not cover that kind. Grant it before you apply them:

```bash
kubectl create clusterrole lynq-resourcequotas \
  --verb=get,list,watch,create,update,patch,delete --resource=resourcequotas
kubectl create clusterrolebinding lynq-resourcequotas \
  --clusterrole=lynq-resourcequotas \
  --serviceaccount=lynq-system:lynq-controller-manager
```

### Isolation Models [#isolation-models]

#### Namespace-per-Node (Recommended) [#namespace-per-node-recommended]

Each node gets a namespace of its own. The examples on this page mark a node's namespace and pods with a `node-id` label. Do not use `lynq.sh/node` for this: Lynq sets it to the LynqNode's name on every resource it tracks by label, a Namespace included, and overwrites any value you give it.

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: isolated-node
spec:
  hubId: customer-hub
  namespaces:
    - id: node-ns
      nameTemplate: "{{ .uid }}"
      spec:
        apiVersion: v1
        kind: Namespace
        metadata:
          labels:
            node-id: "{{ .uid }}"
            environment: production
  deployments:
    - id: app
      targetNamespace: "{{ .uid }}"
      nameTemplate: "{{ .uid }}-app"
      dependIds: ["node-ns"]
      spec:
        # ... deployment spec
```

To build this step by step from a MySQL table, follow [Provision a namespace per customer](/blog/namespace-per-customer).

#### Shared Namespace with Labels [#shared-namespace-with-labels]

Several nodes share a namespace and are separated by label selectors. This is simpler, and the security boundary is weaker:

```yaml
deployments:
  - id: app
    nameTemplate: "{{ .uid }}-app"
    labelsTemplate:
      node-id: "{{ .uid }}"
      tenant: "{{ .uid }}"
    spec:
      template:
        metadata:
          labels:
            node-id: "{{ .uid }}"
```

### Network Isolation with NetworkPolicy [#network-isolation-with-networkpolicy]

#### Default Deny All [#default-deny-all]

Apply as the first policy in every node namespace:

```yaml
networkPolicies:
  - id: default-deny
    nameTemplate: "default-deny"
    targetNamespace: "{{ .uid }}"
    dependIds: ["node-ns"]
    spec:
      apiVersion: networking.k8s.io/v1
      kind: NetworkPolicy
      spec:
        podSelector: {}
        policyTypes:
          - Ingress
          - Egress
```

#### Allow Internal Communication [#allow-internal-communication]

Let pods in the same node namespace reach each other. The policy selects pods by their `node-id` label, so the node's Deployments must set it in `spec.template.metadata.labels`:

```yaml
networkPolicies:
  - id: allow-internal
    nameTemplate: "allow-internal"
    targetNamespace: "{{ .uid }}"
    dependIds: ["default-deny"]
    spec:
      apiVersion: networking.k8s.io/v1
      kind: NetworkPolicy
      spec:
        podSelector:
          matchLabels:
            node-id: "{{ .uid }}"
        policyTypes: [Ingress, Egress]
        ingress:
          - from:
              - podSelector:
                  matchLabels:
                    node-id: "{{ .uid }}"
        egress:
          - to:
              - podSelector:
                  matchLabels:
                    node-id: "{{ .uid }}"
```

#### Allow DNS Resolution [#allow-dns-resolution]

Any pod that resolves service names needs this:

```yaml
networkPolicies:
  - id: allow-dns
    nameTemplate: "allow-dns"
    targetNamespace: "{{ .uid }}"
    dependIds: ["default-deny"]
    spec:
      apiVersion: networking.k8s.io/v1
      kind: NetworkPolicy
      spec:
        podSelector: {}
        policyTypes: [Egress]
        egress:
          - to:
              - namespaceSelector:
                  matchLabels:
                    kubernetes.io/metadata.name: kube-system
                podSelector:
                  matchLabels:
                    k8s-app: kube-dns
            ports:
              - protocol: UDP
                port: 53
              - protocol: TCP
                port: 53
```

#### Allow External Ingress [#allow-external-ingress]

Allow traffic from your ingress controller:

```yaml
networkPolicies:
  - id: allow-ingress
    nameTemplate: "allow-ingress"
    targetNamespace: "{{ .uid }}"
    dependIds: ["default-deny"]
    spec:
      apiVersion: networking.k8s.io/v1
      kind: NetworkPolicy
      spec:
        podSelector:
          matchLabels:
            node-id: "{{ .uid }}"
        policyTypes: [Ingress]
        ingress:
          - from:
              - namespaceSelector:
                  matchLabels:
                    kubernetes.io/metadata.name: ingress-nginx
                podSelector:
                  matchLabels:
                    app.kubernetes.io/name: ingress-nginx
            ports:
              - protocol: TCP
                port: 8080
```

### Resource Quotas per Node [#resource-quotas-per-node]

Limit CPU, memory and object counts per namespace:

```yaml
manifests:
  - id: quota
    nameTemplate: "resource-quota"
    targetNamespace: "{{ .uid }}"
    dependIds: ["node-ns"]
    spec:
      apiVersion: v1
      kind: ResourceQuota
      spec:
        hard:
          requests.cpu: "2"
          requests.memory: "4Gi"
          limits.cpu: "4"
          limits.memory: "8Gi"
          pods: "20"
          services: "10"
          persistentvolumeclaims: "5"
```

### Complete Isolation Template [#complete-isolation-template]

The namespace, network policies and quota in one LynqForm:

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: secure-node
spec:
  hubId: customer-hub

  namespaces:
    - id: node-ns
      nameTemplate: "{{ .uid }}"
      spec:
        apiVersion: v1
        kind: Namespace
        metadata:
          labels:
            node-id: "{{ .uid }}"

  networkPolicies:
    - id: default-deny
      nameTemplate: "default-deny"
      targetNamespace: "{{ .uid }}"
      dependIds: ["node-ns"]
      spec:
        apiVersion: networking.k8s.io/v1
        kind: NetworkPolicy
        spec:
          podSelector: {}
          policyTypes: [Ingress, Egress]

    - id: allow-dns
      nameTemplate: "allow-dns"
      targetNamespace: "{{ .uid }}"
      dependIds: ["default-deny"]
      spec:
        apiVersion: networking.k8s.io/v1
        kind: NetworkPolicy
        spec:
          podSelector: {}
          policyTypes: [Egress]
          egress:
            - to:
                - namespaceSelector:
                    matchLabels:
                      kubernetes.io/metadata.name: kube-system
              ports:
                - protocol: UDP
                  port: 53

    - id: allow-internal
      nameTemplate: "allow-internal"
      targetNamespace: "{{ .uid }}"
      dependIds: ["default-deny"]
      spec:
        apiVersion: networking.k8s.io/v1
        kind: NetworkPolicy
        spec:
          podSelector:
            matchLabels:
              node-id: "{{ .uid }}"
          policyTypes: [Ingress, Egress]
          ingress:
            - from:
                - podSelector:
                    matchLabels:
                      node-id: "{{ .uid }}"
          egress:
            - to:
                - podSelector:
                    matchLabels:
                      node-id: "{{ .uid }}"

  manifests:
    - id: quota
      nameTemplate: "resource-quota"
      targetNamespace: "{{ .uid }}"
      dependIds: ["node-ns"]
      spec:
        apiVersion: v1
        kind: ResourceQuota
        spec:
          hard:
            requests.cpu: "2"
            requests.memory: "4Gi"
            limits.cpu: "4"
            limits.memory: "8Gi"
            pods: "20"

  deployments:
    - id: app
      nameTemplate: "app"
      targetNamespace: "{{ .uid }}"
      dependIds: ["allow-internal", "allow-dns", "quota"]
      spec:
        # ... deployment spec
```

### Verify It Works [#verify-it-works]

```bash
# List namespaces created by Lynq
kubectl get namespaces -l lynq.sh/node

# List NetworkPolicies for a specific node
kubectl get networkpolicies -n acme-corp

# Test cross-node traffic is blocked. Run it from the app's own pod (its image needs wget):
# the quota rejects a pod without requests and limits, and the policies select the node-id label
kubectl exec -n acme-corp deployment/app -- \
  wget -T 5 -qO- http://app.other-node.svc.cluster.local
# Expected: wget: download timed out

# Test internal traffic succeeds
kubectl exec -n acme-corp deployment/app -- \
  wget -T 5 -qO- http://app.acme-corp.svc.cluster.local
# Expected: the app's response

# Verify resource quota
kubectl describe resourcequota resource-quota -n acme-corp
```

### Caveats [#caveats]

- **CNI requirement**: NetworkPolicy enforcement requires a compatible CNI plugin. Flannel does not enforce policies without an additional plugin.
- **Namespace deletion lag**: when a node is deactivated, Lynq deletes the namespace. Kubernetes deletes namespaces asynchronously: the namespace stays `Terminating` while its resources are cleaned up. This can take 30–60 seconds for namespaces with many resources.
- **ResourceQuota needs requests and limits**: a namespace whose quota covers CPU and memory rejects every pod that does not declare them. Set `resources.requests` and `resources.limits` in the Deployment's pod template.
- **NetworkPolicy scope**: policies apply only within the cluster. They do not control traffic to or from external services unless you add egress rules for those CIDRs.

### See Also [#see-also-1]

- [Security Guide](/docs/operate/security): RBAC, credentials and audit logging.
- [Dependencies](/docs/concepts/dependencies): create the namespace before the workloads in it.
- [Policies](/docs/concepts/policies): `deletionPolicy: Retain` keeps namespaces after a node is deactivated.
- [Templates](/docs/guides/templates): namespace names from templates, and `targetNamespace`.