# Crossplane Full-Stack Production Walkthrough (/docs/integrations/crossplane-fullstack)

This walkthrough deploys one application per row, with these resources:

- **PostgreSQL database**: a database of its own on a shared RDS instance.
- **S3 bucket**: storage for static assets.
- **CloudFront distribution**: a CDN in front of the bucket. It has `waitForReady: false`, so the LynqNode does not wait for it.
- **Backend API**: a Deployment that gets the database credentials and the bucket name. To read or write the bucket it also needs AWS credentials of its own, for example a ServiceAccount with an IAM role, which this example does not create.
- **Frontend**: Nginx, served through the Ingress.

<Callout type="info" title="Time to working">
A LynqNode becomes Ready in about 5 minutes. CloudFront takes 15 to 30 minutes and finishes after that.
</Callout>

For the minimal setup, see [Crossplane Integration](/docs/integrations/crossplane).

## Prerequisites [#prerequisites]

- Crossplane installed with the AWS providers (RDS, S3, CloudFront) and the SQL provider. See [Crossplane Integration](/docs/integrations/crossplane#installation).
- AWS credentials for Crossplane that may manage RDS, S3 and CloudFront.
- A LynqHub named `customer-hub`.
- A shared RDS instance and a CloudFront origin access identity (Step 1 creates them).

## Step 1: Shared Resources [#step-1-shared-rds-instance]

Create one shared RDS instance. Each row gets its own database inside it. The origin access identity (OAI) is what CloudFront uses to read the private buckets, and all rows share it too:

```yaml
apiVersion: rds.aws.upbound.io/v1beta1
kind: Instance
metadata:
  name: shared-postgres
  namespace: default
spec:
  forProvider:
    region: us-east-1
    allocatedStorage: 100
    engine: postgres
    engineVersion: "15"
    instanceClass: db.t3.medium
    dbName: postgres
    username: postgres
    autoGeneratePassword: true   # Crossplane creates the Secret below
    passwordSecretRef:
      key: password
      name: rds-master-password
      namespace: default
    publiclyAccessible: false
    storageEncrypted: true
    multiAz: true
    backupRetentionPeriod: 7
    deletionProtection: true
  writeConnectionSecretToRef:
    name: shared-postgres-connection
    namespace: default
  providerConfigRef:
    name: default
---
apiVersion: cloudfront.aws.upbound.io/v1beta1
kind: OriginAccessIdentity
metadata:
  name: shared-oai
spec:
  forProvider:
    region: us-east-1
    comment: "Reads the buckets that Lynq creates"
  providerConfigRef:
    name: default
```

When both are Ready, do two things before Step 2:

- Create the `postgres-admin` Secret of [Configure Credentials](/docs/integrations/crossplane#3-configure-credentials) with the host, user and password of this instance. The host is the `address` key of the `shared-postgres-connection` Secret, and the password is the `password` key of `rds-master-password`. If the Secret already exists, the SQL provider uses it for every database it manages. Before you delete it, make sure that none of those databases is still in use, and save the Secret (`kubectl get secret postgres-admin -n crossplane-system -o yaml`). The Crossplane SQL provider must be able to reach the instance on port 5432, so check its subnets and security group.
- Read the ID of the identity, and put it in place of `YOUR_OAI_ID` in Step 2:

```bash
kubectl get originaccessidentity shared-oai -o jsonpath='{.status.atProvider.id}'
```

## Step 2: Full-Stack LynqForm [#step-2-full-stack-lynqform]

The LynqForm applies the resources in `dependIds` order. CloudFront has `waitForReady: false`, so a LynqNode is Ready in about 5 minutes instead of more than 30. S3 bucket names are unique across all AWS accounts, so replace `-assets` with a suffix of your own wherever it appears:

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: production-app
spec:
  hubId: customer-hub

  manifests:
    # 1. Database user with isolated credentials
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

    # 2. The RDS admin user is not a superuser: it must be a member of a role
    #    before it can create something that role owns
    - id: postgres-grant
      nameTemplate: "{{ .uid }}-grant"
      dependIds: ["postgres-role"]
      waitForReady: true
      spec:
        apiVersion: postgresql.sql.crossplane.io/v1alpha1
        kind: Grant
        spec:
          deletionPolicy: Orphan   # Dropping the database needs the membership; it ends with the role
          forProvider:
            role: postgres         # The admin user in the postgres-admin Secret
            memberOf: "{{ .uid | replace \"-\" \"_\" }}_user"
          providerConfigRef:
            name: postgres-provider

    # 3. Isolated PostgreSQL database, owned by the user
    - id: postgres-db
      nameTemplate: "{{ .uid }}-db"
      dependIds: ["postgres-grant"]
      waitForReady: true
      timeoutSeconds: 300
      spec:
        apiVersion: postgresql.sql.crossplane.io/v1alpha1
        kind: Database
        metadata:
          annotations:
            crossplane.io/external-name: "node_{{ .uid | replace \"-\" \"_\" }}"
        spec:
          forProvider:
            owner: "{{ .uid | replace \"-\" \"_\" }}_user"
          providerConfigRef:
            name: postgres-provider

    # 4. S3 bucket for static assets
    - id: s3-bucket
      nameTemplate: "{{ .uid }}-assets"
      waitForReady: true
      timeoutSeconds: 300
      spec:
        apiVersion: s3.aws.upbound.io/v1beta1
        kind: Bucket
        spec:
          forProvider:
            region: us-east-1
            tags:
              node-id: "{{ .uid }}"
              managed-by: lynq
          providerConfigRef:
            name: default

    # 5. Let CloudFront read the private bucket
    - id: s3-bucket-policy
      nameTemplate: "{{ .uid }}-assets-policy"
      dependIds: ["s3-bucket"]
      waitForReady: true
      spec:
        apiVersion: s3.aws.upbound.io/v1beta1
        kind: BucketPolicy
        spec:
          forProvider:
            region: us-east-1
            bucketRef:
              name: "{{ .uid }}-assets"
            policy: |
              {
                "Version": "2012-10-17",
                "Statement": [{
                  "Effect": "Allow",
                  "Principal": {"AWS": "arn:aws:iam::cloudfront:user/CloudFront Origin Access Identity YOUR_OAI_ID"},
                  "Action": "s3:GetObject",
                  "Resource": "arn:aws:s3:::{{ .uid }}-assets/*"
                }]
              }
          providerConfigRef:
            name: default

    # 6. CloudFront distribution (non-blocking)
    - id: cloudfront-distribution
      nameTemplate: "{{ .uid }}-cdn"
      dependIds: ["s3-bucket-policy"]
      waitForReady: false   # Does NOT block node readiness
      deletionPolicy: Retain
      spec:
        apiVersion: cloudfront.aws.upbound.io/v1beta1
        kind: Distribution
        spec:
          forProvider:
            region: us-east-1
            enabled: true
            origin:
              - domainName: "{{ .uid }}-assets.s3.amazonaws.com"
                originId: s3-origin
                s3OriginConfig:
                  - originAccessIdentityRef:
                      name: shared-oai
            defaultCacheBehavior:
              - allowedMethods: [GET, HEAD]
                cachedMethods: [GET, HEAD]
                targetOriginId: s3-origin
                viewerProtocolPolicy: redirect-to-https
                forwardedValues:
                  - queryString: false
                    cookies:
                      - forward: none
            restrictions:
              - geoRestriction:
                  - restrictionType: none
            viewerCertificate:
              - cloudfrontDefaultCertificate: true
          providerConfigRef:
            name: default

  deployments:
    # 7. Backend API
    - id: backend
      nameTemplate: "{{ .uid }}-backend"
      dependIds: ["postgres-db", "s3-bucket"]
      waitForReady: true
      spec:
        apiVersion: apps/v1
        kind: Deployment
        spec:
          replicas: 2
          selector:
            matchLabels:
              app: "{{ .uid }}-backend"
          template:
            metadata:
              labels:
                app: "{{ .uid }}-backend"
            spec:
              containers:
                - name: api
                  image: "{{ index . \"deployImage\" | default \"myorg/api:latest\" }}"
                  env:
                    - name: DB_HOST
                      valueFrom:
                        secretKeyRef:
                          name: "{{ .uid }}-db-creds"
                          key: endpoint
                    - name: DB_NAME
                      value: "node_{{ .uid | replace \"-\" \"_\" }}"
                    - name: DB_USER
                      value: "{{ .uid | replace \"-\" \"_\" }}_user"
                    - name: DB_PASSWORD
                      valueFrom:
                        secretKeyRef:
                          name: "{{ .uid }}-db-creds"
                          key: password
                    - name: S3_BUCKET
                      value: "{{ .uid }}-assets"

    # 8. Frontend
    - id: frontend
      nameTemplate: "{{ .uid }}-frontend"
      dependIds: ["backend"]
      waitForReady: true
      spec:
        apiVersion: apps/v1
        kind: Deployment
        spec:
          replicas: 2
          selector:
            matchLabels:
              app: "{{ .uid }}-frontend"
          template:
            metadata:
              labels:
                app: "{{ .uid }}-frontend"
            spec:
              containers:
                - name: nginx
                  image: nginx:alpine

  services:
    - id: backend-svc
      nameTemplate: "{{ .uid }}-backend"
      dependIds: ["backend"]
      spec:
        apiVersion: v1
        kind: Service
        spec:
          selector:
            app: "{{ .uid }}-backend"
          ports:
            - port: 80
              targetPort: 8080

    - id: frontend-svc
      nameTemplate: "{{ .uid }}-frontend"
      dependIds: ["frontend"]
      spec:
        apiVersion: v1
        kind: Service
        spec:
          selector:
            app: "{{ .uid }}-frontend"
          ports:
            - port: 80

  ingresses:
    - id: ingress
      nameTemplate: "{{ .uid }}-ingress"
      dependIds: ["backend-svc", "frontend-svc"]
      spec:
        apiVersion: networking.k8s.io/v1
        kind: Ingress
        spec:
          rules:
            - host: "{{ .uid }}.example.com"
              http:
                paths:
                  - path: /api
                    pathType: Prefix
                    backend:
                      service:
                        name: "{{ .uid }}-backend"
                        port:
                          number: 80
                  - path: /
                    pathType: Prefix
                    backend:
                      service:
                        name: "{{ .uid }}-frontend"
                        port:
                          number: 80
```

## What Gets Provisioned [#what-gets-provisioned]

| # | Resource | Approx Time | Blocks Node? |
|---|----------|-------------|--------------|
| 1 | PostgreSQL Role | 15s | Yes |
| 2 | PostgreSQL Grant | 10s | Yes |
| 3 | PostgreSQL Database | 30s | Yes |
| 4 | S3 Bucket | 60s | Yes |
| 5 | S3 Bucket Policy | 10s | Yes |
| 6 | CloudFront Distribution | 15–30 min | **No** (`waitForReady: false`) |
| 7 | Backend Deployment | 2 min | Yes |
| 8 | Frontend Deployment | 1 min | Yes |
| 9 | Services + Ingress | 30s | Yes |

A LynqNode is Ready after about 5 minutes. CloudFront finishes later.

## Advanced Examples [#advanced-examples]

### Schema-Based Multi-Node (Cost-Effective) [#schema-based-multi-node-cost-effective]

Create one schema per row inside a single database. A schema is created in seconds, and all rows share the cost of one database:

```yaml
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
          role: postgres  # The admin user in the postgres-admin Secret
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

### Dedicated RDS Instance (Premium Tier) [#dedicated-rds-instance-premium-tier]

Give a row its own RDS instance, for example for a premium plan:

```yaml
manifests:
  - id: dedicated-rds
    nameTemplate: "{{ .uid }}-rds"
    deletionPolicy: Retain
    waitForReady: true
    timeoutSeconds: 1200
    spec:
      apiVersion: rds.aws.upbound.io/v1beta1
      kind: Instance
      spec:
        forProvider:
          region: us-east-1
          allocatedStorage: 50
          engine: postgres
          engineVersion: "15"
          instanceClass: db.t3.small
          dbName: "{{ .uid | replace \"-\" \"_\" }}"
          username: postgres
          autoGeneratePassword: true
          passwordSecretRef:
            key: password
            name: "{{ .uid }}-rds-password"
            namespace: default
          storageEncrypted: true
          backupRetentionPeriod: 30
        writeConnectionSecretToRef:
          name: "{{ .uid }}-rds-connection"
          namespace: default
        providerConfigRef:
          name: default
```

## Best Practices [#best-practices]

| Practice | Why |
|----------|-----|
| `waitForReady: false` on CloudFront | The LynqNode is Ready in about 5 minutes instead of more than 30 |
| `deletionPolicy: Retain` on databases | Deactivating a row does not delete its data |
| A `preDelete` [lifecycle hook](/docs/concepts/lifecycle-hooks) that takes a final dump or snapshot | It runs before the node's database is deleted, and `.deleteReason` tells a deactivated row from a deleted one |
| `writeConnectionSecretToRef` for credentials | Avoid hardcoding in templates |
| Tag all cloud resources with `lynq.sh/uid` | Cost allocation and orphan detection |

## Verify It Works [#verify-it-works]

```bash
# Node should be Ready in ~5 minutes
kubectl get lynqnode -l lynq.sh/hub=customer-hub

# Check all Crossplane resources for a specific node
kubectl get database.postgresql.sql.crossplane.io/acme-db role.postgresql.sql.crossplane.io/acme-role \
  grant.postgresql.sql.crossplane.io/acme-grant bucket/acme-assets \
  bucketpolicy/acme-assets-policy distribution/acme-cdn

# Monitor CloudFront (async, takes 15-30 min)
kubectl get distribution acme-cdn -o jsonpath='{.status.atProvider.status}'
# InProgress → Deployed

# Verify database credentials were written
kubectl get secret acme-db-creds

# Test application endpoint
curl https://acme.example.com/api/health
```

## Troubleshooting [#troubleshooting]

**CloudFront stuck in InProgress > 45 minutes**

15 to 30 minutes is expected, so check the AWS CloudFront console. The application still responds, because the Ingress serves it without the CDN.

**Database connection error**

```bash
kubectl get database.postgresql.sql.crossplane.io acme-db -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}'
# If False: kubectl describe database.postgresql.sql.crossplane.io acme-db
kubectl get secret acme-db-creds  # Verify credentials were written
```

**S3 access denied**

Check that the bucket policy names the ID of `shared-oai`, then check the Ready conditions of the policy and the bucket:
```bash
kubectl get bucketpolicy acme-assets-policy -o jsonpath='{.spec.forProvider.policy}'
kubectl get bucketpolicy acme-assets-policy -o jsonpath='{.status.conditions[?(@.type=="Ready")]}'
kubectl get bucket acme-assets -o jsonpath='{.status.conditions[?(@.type=="Ready")]}'
```

**Crossplane provider unhealthy**

```bash
kubectl get providers
kubectl logs -n crossplane-system -l pkg.crossplane.io/provider=provider-aws-rds
kubectl delete pod -n crossplane-system -l pkg.crossplane.io/provider=provider-aws-rds
```

## See Also [#see-also]

- [Crossplane Integration](/docs/integrations/crossplane): installation and a minimal example.
- [Dependencies](/docs/concepts/dependencies): `waitForReady` and `dependIds` for ordered provisioning.
- [Policies](/docs/concepts/policies): `deletionPolicy: Retain` for stateful cloud resources.
- [Crossplane Docs](https://docs.crossplane.io/): provider CRD reference.