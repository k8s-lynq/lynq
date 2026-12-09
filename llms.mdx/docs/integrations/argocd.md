# Argo CD Integration Guide (/docs/integrations/argocd)

Map each LynqNode to one Argo CD `Application`. Lynq renders the `Application` from a database row, and Argo CD syncs the workloads it points at from Git.

## Overview [#overview]

Lynq renders an Argo CD `Application` for every active row, through the LynqForm's `manifests` list. The LynqNode for that row owns the `Application`. Argo CD then deploys what the `Application` points at.

```mermaid
flowchart LR
    Hub["LynqHub<br/>DB rows"]
    Template["LynqForm<br/>Argo CD manifest"]
    Node["LynqNode CR"]
    ArgoApp["Argo CD Application"]
    ArgoCD["Argo CD Controller"]
    Targets["Target Cluster / Namespace"]

    Hub --> Template --> Node --> ArgoApp --> ArgoCD --> Targets

    class Hub hub
    class Template form
    class Node node
    class ArgoApp k8s
    class ArgoCD ext
    class Targets ok
```

### Core Benefits [#core-benefits]

- **One Application per LynqNode**: the template below renders exactly one `Application` for each LynqNode.
- **Paths from row data**: the `Application` source path is built from row values (UID, plan, region).
- **Cleanup**: when a LynqNode is deleted (the row is deleted or deactivated), Lynq deletes the `Application`. Argo CD removes the downstream workloads if the `Application` has `prune: true` (see [Caveats](#caveats)).
- **Delivery stays in Git**: the manifests for each row's workloads live in Git. Lynq creates, updates and deletes the `Application` that points at them.

## Prerequisites [#prerequisites]

- Argo CD installed (v2.8 or later recommended) and reachable from the LynqNode namespace.
- ServiceAccount and RBAC granting Lynq permission to create Argo CD `Application` objects in the Argo CD namespace (often `argocd`).
- Lynq chart deployed with namespace permissions covering the Argo CD API group.
- A Git repository that holds each row's application configuration.

## Baseline Template (1 LynqNode ➝ 1 Application) [#baseline-template-1-lynqnode--1-application]

This template renders one `Application` per LynqNode. Each `Application` points at its own Git path, built from the row's UID:

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: argocd-app-template
spec:
  hubId: saas-registry

  manifests:
    - id: argocd-app
      nameTemplate: "{{ printf \"%s-app\" (.uid | trunc63) }}"
      targetNamespace: argocd
      labelsTemplate:
        lynq.sh/uid: "{{ .uid }}"
        lynq.sh/region: "{{ index . \"region\" | default \"global\" }}"
      spec:
        apiVersion: argoproj.io/v1alpha1
        kind: Application
        spec:
          project: nodes
          source:
            repoURL: https://github.com/your-org/node-configs.git
            targetRevision: main
            path: "nodes/{{ .uid }}"
          destination:
            server: https://kubernetes.default.svc
            namespace: "{{ .uid }}-workspace"
          syncPolicy:
            automated:
              prune: true
              selfHeal: true
            syncOptions:
              - CreateNamespace=true
              - ApplyOutOfSyncOnly=true
```

### Flow [#flow]

```mermaid
sequenceDiagram
    participant DB as Datasource (Node Data)
    participant Hub as LynqHub Controller
    participant Node as LynqNode CR
    participant Operator as LynqNode Controller
    participant Argo as Argo CD Controller

    Hub->>DB: SELECT active nodes
    DB-->>Hub: Node rows
    Hub->>Node: Create/Update LynqNode CR
    Operator->>Node: Render Argo CD manifest
    Operator->>Argo: Apply Application (SSA)
    Argo->>Argo: Sync Git repo
    Argo->>Argo: Deploy node workloads
```

## Advanced Sync Patterns [#advanced-sync-patterns]

| Pattern | Description | LynqForm Template Hints |
| --- | --- | --- |
| **Environment Branching** | Target different Git branches per region or plan (`targetRevision: "{{ ternary \"main\" \"staging\" (eq .planId \"enterprise\") }}"`). | Use extra value mappings for `planId`, `region`. |
| **Dynamic Paths** | Compose repo paths from UID segments (`path: "nodes/{{ .region }}/{{ .uid }}"`). | Use Sprig `splitList`, `join`, `default`. |
| **App-of-Apps** | Point each node to an `Application` that references node-specific sub-apps. | Render Application with `path: nodes/{{ .uid }}/apps`. |
| **Multi-Cluster Delivery** | Route nodes to dedicated clusters using Argo CD credentials (`destination.server`). | Map datasource columns to `clusterServer`, `clusterName`. |
| **Progressive Rollouts** | Annotate Applications for Argo Rollouts or Progressive Sync plugins. | Add them with `annotationsTemplate`. |

## Additional Use Cases [#additional-use-cases]

### 1. AppSet Fan-Out per Node Plan [#1-appset-fan-out-per-node-plan]

Lynq renders one control-plane `Application` per row that references an Argo CD ApplicationSet. The ApplicationSet generator reads row data (from a ConfigMap or Secret) and produces one `Application` per feature for each plan tier.

### 2. Multi-Cluster Nodes with Cluster Secrets [#2-multi-cluster-nodes-with-cluster-secrets]

Map the cluster credentials with `extraValueMappings`. The LynqForm then creates two resources per row:

1. An Argo CD cluster Secret in the Argo CD namespace (a Secret labeled `argocd.argoproj.io/secret-type: cluster`).
2. An `Application` whose destination is that cluster.

Each enterprise row gets its own cluster.

### 3. Canary and Blue/Green Releases [#3-canary-and-bluegreen-releases]

Render two `Application` objects per row (`node-app-canary`, `node-app-stable`) with different `targetRevision` values. Set `creationPolicy: Once` on the stable one, so Lynq creates it once and never re-applies it. Leave the canary on `WhenNeeded`, so it follows template changes. To add Argo Rollouts, template its `analysis` and promotion hooks.

```mermaid
flowchart TD
    NodeA["LynqNode (Enterprise)"]
    Canary["Application<br/>targetRevision=canary"]
    Stable["Application<br/>targetRevision=stable"]
    Rollouts["Argo Rollouts / Analysis"]
    Namespace["LynqNode Namespace"]

    NodeA --> Canary --> Rollouts --> Namespace
    NodeA --> Stable --> Namespace

    class NodeA node
    class Canary,Stable k8s
    class Rollouts ext
    class Namespace ok
```

## Verification Commands [#verification-commands]

After deploying, check each side:

```bash
# 1. Check LynqNodes created Argo CD Applications
kubectl get applications -n argocd -l lynq.sh/uid

# Example output:
# NAME              SYNC STATUS   HEALTH STATUS   AGE
# acme-corp-app     Synced        Healthy         5m
# beta-inc-app      Synced        Healthy         5m

# 2. Verify Application points to correct Git path
kubectl get application acme-corp-app -n argocd -o jsonpath='{.spec.source.path}'
# Expected: nodes/acme-corp

# 3. Check sync status
kubectl get application acme-corp-app -n argocd -o jsonpath='{.status.sync.status}'
# Expected: Synced

# 4. Check health status
kubectl get application acme-corp-app -n argocd -o jsonpath='{.status.health.status}'
# Expected: Healthy

# 5. View sync history
argocd app history acme-corp-app

# 6. Force sync (if needed)
argocd app sync acme-corp-app

# 7. Check downstream workloads
kubectl get all -n acme-corp-workspace

# 8. View Application events
kubectl describe application acme-corp-app -n argocd | tail -20
```

Check both systems in one command:

```bash
# Combined health check
echo "=== LynqNode Status ===" && \
kubectl get lynqnode acme-corp-web-app -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}' && \
echo "" && \
echo "=== Argo CD Application Status ===" && \
kubectl get application acme-corp-app -n argocd -o jsonpath='{.status.sync.status}/{.status.health.status}'

# Expected: True (LynqNode Ready) + Synced/Healthy (Argo CD)
```

## Troubleshooting [#troubleshooting]

**Application not created after LynqNode is Ready**

The operator may lack permission to create `Application` objects in the `argocd` namespace.

```bash
# Check operator RBAC
kubectl auth can-i create applications.argoproj.io -n argocd \
  --as=system:serviceaccount:lynq-system:lynq-controller-manager
# Should return: yes

# Check for apply errors in operator logs
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep "argocd"
```

**Application created but not syncing**

```bash
# Check Argo CD project allows the destination namespace
kubectl get appproject nodes -n argocd -o jsonpath='{.spec.destinations}'

# Check source repo is accessible
argocd repo list
```

**Application deleted but workloads remain**

Argo CD's `prune: true` removes only the resources it manages from Git. Resources created outside the Git path stay. Run `argocd app sync --prune` to clean them up.

**LynqNode Ready but Application Degraded**

Lynq manages only the `Application` object. Argo CD sync failures (a wrong Git path, missing manifests) are outside Lynq's scope. Run `argocd app get <name>` for details.

**LynqNode not Ready while the Application has a condition**

For a custom resource, Lynq's readiness check reads `status.conditions` (`hasReadyCondition` in `internal/readiness/checker.go`). With no conditions, the resource is Ready. With any conditions, it is Ready only if one of them has `type: Ready` and `status: "True"`. An `Application` never sets a `Ready` condition; Argo CD records errors and warnings there instead (for example `ComparisonError` or `SyncError`). So an `Application` with any condition is not ready, and with the default `waitForReady: true` it fails after `timeoutSeconds`, skips its dependents and degrades the LynqNode. Fix the condition in Argo CD, or set `waitForReady: false` on the `argocd-app` entry if the LynqNode should not wait on the `Application`.

```bash
kubectl get application <name> -n argocd -o jsonpath='{.status.conditions}'
```

## Caveats [#caveats]

- **Namespace**: Lynq sets each resource's namespace to its `targetNamespace`, or to the LynqNode's namespace when `targetNamespace` is empty. A `metadata.namespace` written inside `spec` is replaced. To create the `Application` in `argocd`, set `targetNamespace: argocd` on the manifest entry.
- **Labels and annotations**: set them in `spec.metadata`, in `labelsTemplate` and `annotationsTemplate`, or both. Lynq merges them: a key in `labelsTemplate` or `annotationsTemplate` wins over the same key in `spec.metadata`. Lynq's own keys win over both: the `lynq.sh/node` and `lynq.sh/node-namespace` tracking labels on an `Application` in `argocd`, and the `lynq.sh/deletion-policy` annotation.
- **RBAC across namespaces**: the operator ClusterRole must allow the `argoproj.io` API group with the verbs `create`, `update`, `patch`, `delete`, `get`, `list` and `watch`.
- **Deletion cascade**: when a LynqNode is deleted, Lynq deletes the `Application`. Argo CD then prunes the downstream workloads, only if `prune: true` is set. Set `deletionPolicy: Retain` on the `argocd-app` entry to keep the `Application` for inspection afterwards.
- **Application name length**: Argo CD `Application` names must be 63 characters or fewer. Use `trunc63` in `nameTemplate`.
- **Tracking across namespaces**: when the `Application` is in another namespace than the LynqNode, Lynq tracks it with the labels `lynq.sh/node` and `lynq.sh/node-namespace` instead of an ownerReference.

## Co-Management Rules (Lynq + Argo CD on the same resource) [#co-management-rules-lynq--argo-cd-on-the-same-resource]

Lynq manages the `Application`, and Argo CD writes back to it (`status.sync`, `status.health`, `operationState`). Follow these rules:

1. **Use `patchStrategy: apply` (SSA)** for the `Application`. Lynq's field manager is `lynq-operator`, and Argo CD writes status as its own manager. SSA keeps the fields each manager owns.
2. **Argo CD's status updates do not trigger Lynq.** They are status-subresource writes and do not bump `metadata.generation`. Lynq does not watch `Application` objects at all: it reads them when it reconciles the LynqNode.
3. **Do not strip Lynq's tracking metadata** from the `Application`: the annotations `lynq.sh/applied-hash`, `lynq.sh/apply-start-time` and `lynq.sh/deletion-policy`, and the labels `lynq.sh/node` and `lynq.sh/node-namespace`. They are written in the same apply as the spec. Removing them makes Lynq re-apply on every reconcile.
4. **Do not use `patchStrategy: replace`** for the `Application`. On every apply it wipes each field not in Lynq's template, including Argo CD's `operation` and `status` blocks.

If Lynq and Argo CD keep reverting the same field, find its owner:

```bash
kubectl get application <name> -n argocd -o yaml --show-managed-fields
```

Then change Lynq's template. Declare the field if Lynq owns it. If Argo CD owns it, omit it and list it in `ignoreFields`.

## See Also [#see-also]

- [Templates](/docs/guides/templates): template syntax and functions.
- [Policies](/docs/concepts/policies): `deletionPolicy` (Retain or Delete).
- [Monitoring](/docs/operate/monitoring): Lynq metrics, to watch alongside Argo CD's.