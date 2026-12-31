# Crossplane Integration (/docs/integrations/crossplane)

Use Lynq with Crossplane to provision cloud resources (RDS databases, S3 buckets, CloudFront distributions) next to each row's Kubernetes workloads. Lynq creates Crossplane custom resources from database rows, and Crossplane provisions the cloud resources they describe.

<Callout type="info" title="Time to working">
About 15 minutes to install Crossplane and provision the first database for a row.
</Callout>

## How It Works [#how-it-works]

1. The LynqHub controller creates a LynqNode for each active row.
2. The LynqNode controller applies Crossplane managed resources (for example `Database`, `Bucket`) next to the row's Kubernetes resources, through the LynqForm's `manifests` list.
3. Crossplane watches its managed resources and provisions the cloud resources.

The two operators do not call each other. Lynq writes Kubernetes objects; Crossplane acts on the ones it owns.

```mermaid
flowchart LR
    Node["LynqNode"]
    MR["Crossplane<br/>managed resources"]
    K8s["Deployments,<br/>Services"]
    XP["Crossplane"]
    Infra["RDS, S3, CDN"]

    Node --> MR --> XP --> Infra
    Node --> K8s

    class Node node
    class MR,K8s k8s
    class XP ext
    class Infra ok
```

## Prerequisites [#prerequisites]

- Kubernetes cluster v1.28+
- Lynq installed
- Crossplane v1.14+ installed
- AWS/GCP/Azure account with credentials

## Installation [#installation]

### 1. Install Crossplane [#1-install-crossplane]

```bash
helm repo add crossplane-stable https://charts.crossplane.io/stable
helm repo update
helm install crossplane crossplane-stable/crossplane \
  --namespace crossplane-system \
  --create-namespace \
  --wait
```

### 2. Install AWS Providers [#2-install-aws-providers]

```bash
cat <<EOF | kubectl apply -f -
apiVersion: pkg.crossplane.io/v1
kind: Provider
metadata:
  name: provider-aws-rds
spec:
  package: xpkg.upbound.io/upbound/provider-aws-rds:v1.1.0
---
apiVersion: pkg.crossplane.io/v1
kind: Provider
metadata:
  name: provider-aws-s3
spec:
  package: xpkg.upbound.io/upbound/provider-aws-s3:v1.1.0
---
apiVersion: pkg.crossplane.io/v1
kind: Provider
metadata:
  name: provider-aws-cloudfront
spec:
  package: xpkg.upbound.io/upbound/provider-aws-cloudfront:v1.1.0
---
apiVersion: pkg.crossplane.io/v1
kind: Provider
metadata:
  name: provider-sql
spec:
  package: xpkg.upbound.io/crossplane-contrib/provider-sql:v0.10.0
EOF

kubectl wait --for=condition=Healthy provider.pkg.crossplane.io --all --timeout=5m
```

### 3. Configure Credentials [#3-configure-credentials]

```bash
cat > aws-creds.txt <<EOF
[default]
aws_access_key_id = YOUR_ACCESS_KEY
aws_secret_access_key = YOUR_SECRET_KEY
EOF

kubectl create secret generic aws-credentials \
  --namespace crossplane-system \
  --from-file=credentials=aws-creds.txt
rm aws-creds.txt

kubectl apply -f - <<EOF
apiVersion: aws.upbound.io/v1beta1
kind: ProviderConfig
metadata:
  name: default
spec:
  credentials:
    source: Secret
    secretRef:
      namespace: crossplane-system
      name: aws-credentials
      key: credentials
EOF

# The PostgreSQL server for provider-sql. endpoint is the host name, without the port
kubectl create secret generic postgres-admin \
  --namespace crossplane-system \
  --from-literal=endpoint=YOUR_POSTGRES_HOST \
  --from-literal=port=5432 \
  --from-literal=username=YOUR_ADMIN_USER \
  --from-literal=password=YOUR_ADMIN_PASSWORD

kubectl apply -f - <<EOF
apiVersion: postgresql.sql.crossplane.io/v1alpha1
kind: ProviderConfig
metadata:
  name: postgres-provider
spec:
  sslMode: require
  credentials:
    source: PostgreSQLConnectionSecret
    connectionSecretRef:
      namespace: crossplane-system
      name: postgres-admin
EOF

# Allow Lynq to manage Crossplane resources
kubectl apply -f - <<EOF
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: lynq-crossplane
rules:
- apiGroups:
  - postgresql.sql.crossplane.io
  - rds.aws.upbound.io
  - s3.aws.upbound.io
  - cloudfront.aws.upbound.io
  resources: ["*"]
  verbs: [create, delete, get, list, patch, update, watch]
EOF
kubectl create clusterrolebinding lynq-crossplane \
  --clusterrole=lynq-crossplane \
  --serviceaccount=lynq-system:lynq-controller-manager
```

## Minimal Setup: Schema per Node [#minimal-setup-schema-per-node]

This LynqForm creates one PostgreSQL schema per row inside a shared database. It is the cheapest of the patterns on these pages, because all rows share one database. The database `shared_db` must exist.

The admin user of a managed PostgreSQL such as RDS is not a superuser, so the `Grant` first makes it a member of the row's role. Without that, PostgreSQL refuses to create a schema the role owns (`must be able to SET ROLE`, or `must be member of role` before PostgreSQL 16):

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: node-database
spec:
  hubId: customer-hub

  manifests:
    - id: postgres-role
      nameTemplate: "{{ .uid }}-role"
      waitForReady: true
      spec:
        apiVersion: postgresql.sql.crossplane.io/v1alpha1
        kind: Role
        metadata:
          annotations:
            crossplane.io/external-name: "{{ .uid | replace \"-\" \"_\" }}_user"
        spec:
          forProvider:
            privileges:
              login: true
          writeConnectionSecretToRef:
            name: "{{ .uid }}-db-creds"
            namespace: default
          providerConfigRef:
            name: postgres-provider

    - id: postgres-grant
      nameTemplate: "{{ .uid }}-grant"
      dependIds: ["postgres-role"]
      waitForReady: true
      spec:
        apiVersion: postgresql.sql.crossplane.io/v1alpha1
        kind: Grant
        spec:
          deletionPolicy: Orphan
          forProvider:
            role: YOUR_ADMIN_USER  # The username in the postgres-admin Secret
            memberOf: "{{ .uid | replace \"-\" \"_\" }}_user"
          providerConfigRef:
            name: postgres-provider

    - id: postgres-schema
      nameTemplate: "{{ .uid }}-schema"
      dependIds: ["postgres-grant"]
      waitForReady: true
      spec:
        apiVersion: postgresql.sql.crossplane.io/v1alpha1
        kind: Schema
        metadata:
          annotations:
            crossplane.io/external-name: "node_{{ .uid | replace \"-\" \"_\" }}"
        spec:
          forProvider:
            database: shared_db
            role: "{{ .uid | replace \"-\" \"_\" }}_user"  # the schema's owner
          providerConfigRef:
            name: postgres-provider
```

For a full setup with RDS, S3, CloudFront, Deployments and an Ingress, see the [Full-Stack Walkthrough](/docs/integrations/crossplane-fullstack).

## Crossplane vs Terraform Operator [#crossplane-vs-terraform-operator]

| Feature | Crossplane | Terraform Operator |
|---------|------------|--------------------|
| API style | Kubernetes-native CRs | HCL in YAML |
| GitOps | Native | Requires abstraction |
| State storage | Kubernetes etcd | Separate backend |
| Provider count | 80+ | 3000+ |
| Composition | Built-in XRDs | Terraform modules |
| Best for | K8s-native teams | Terraform-heavy orgs |

## Caveats [#caveats]

- **Provider install time**: Crossplane providers are OCI packages that are pulled and started after `kubectl apply`. Allow 2 to 5 minutes before they report Healthy.
- **Cloud costs**: Crossplane provisions real infrastructure, which is billed. Set `deletionPolicy: Retain` on databases, so deactivating a row does not delete its data. To take a final dump or snapshot before a node's database is deleted, add a `preDelete` [lifecycle hook](/docs/concepts/lifecycle-hooks). Its `.deleteReason` tells a deactivated row from a deleted one.
- **Timeout sizing**: an RDS instance takes 10 to 20 minutes. Set `timeoutSeconds: 1200` on dedicated instances (the default is 300). Set `waitForReady: false` on CloudFront (15 to 30 minutes): Lynq then counts the resource as ready once it is applied, and the LynqNode does not wait for it.
- **Provider credentials**: each Crossplane provider needs its own `ProviderConfig`. If it is missing or wrong, every managed resource of that provider stays `NotSynced`.

## Troubleshooting [#troubleshooting]

**Provider stuck in unhealthy state**

```bash
kubectl get providers
kubectl describe provider provider-aws-rds
kubectl logs -n crossplane-system -l pkg.crossplane.io/provider=provider-aws-rds
```

**Managed resource not syncing**

```bash
# Check provider config reference
kubectl describe schema.postgresql.sql.crossplane.io <name> | grep -A 5 "Conditions"
# "cannot get provider config" → ProviderConfig is missing or named incorrectly
```

**Node not becoming Ready**

```bash
kubectl describe lynqnode <name>
# Look for: ReadinessTimeout on Crossplane resources
# Fix: increase timeoutSeconds, or set waitForReady: false for slow resources (CloudFront)
```

## See Also [#see-also]

- [Full-Stack Walkthrough](/docs/integrations/crossplane-fullstack): RDS, S3, CloudFront and Kubernetes workloads per row.
- [Dependencies](/docs/concepts/dependencies): `waitForReady` and `dependIds` for ordered provisioning.
- [Policies](/docs/concepts/policies): `deletionPolicy: Retain` for stateful cloud resources.
- [Crossplane Docs](https://docs.crossplane.io/): provider CRD reference.
- [Upbound Provider Marketplace](https://marketplace.upbound.io/): the list of available providers.