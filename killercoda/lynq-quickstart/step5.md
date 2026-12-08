# Step 5: Create LynqForm Template

Create a LynqForm that lists the Kubernetes resources to create for each active row.

## Understanding LynqForm

A LynqForm holds resource templates (Deployments, Services and other kinds) written as Go templates with the Sprig functions (200+). Each resource can depend on others through `dependIds` and carries its own creation, deletion and conflict policies.

## Create the LynqForm

```bash
cat <<'EOF' | kubectl apply -f -
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: webapp-template
  namespace: lynq-demo
spec:
  hubId: tenant-hub

  # ConfigMap for tenant-specific configuration
  configMaps:
    - id: config
      nameTemplate: "{{ .uid }}-config"
      spec:
        apiVersion: v1
        kind: ConfigMap
        metadata:
          labels:
            app: "{{ .uid }}"
            lynq.sh/tenant: "{{ .uid }}"
        data:
          TENANT_ID: "{{ .uid }}"
          TENANT_URL: "{{ .tenantUrl }}"
          PLAN: "{{ .plan }}"

  # Deployment for the tenant application
  deployments:
    - id: app
      nameTemplate: "{{ .uid }}-app"
      dependIds: [config]
      waitForReady: true
      timeoutSeconds: 120
      spec:
        apiVersion: apps/v1
        kind: Deployment
        metadata:
          labels:
            app: "{{ .uid }}"
            lynq.sh/tenant: "{{ .uid }}"
        spec:
          replicas: 1
          selector:
            matchLabels:
              app: "{{ .uid }}"
          template:
            metadata:
              labels:
                app: "{{ .uid }}"
            spec:
              containers:
                - name: nginx
                  image: nginx:alpine
                  ports:
                    - containerPort: 80
                  envFrom:
                    - configMapRef:
                        name: "{{ .uid }}-config"
                  resources:
                    requests:
                      cpu: 50m
                      memory: 64Mi
                    limits:
                      cpu: 200m
                      memory: 128Mi

  # Service to expose the tenant application
  services:
    - id: svc
      nameTemplate: "{{ .uid }}-svc"
      dependIds: [app]
      spec:
        apiVersion: v1
        kind: Service
        metadata:
          labels:
            app: "{{ .uid }}"
            lynq.sh/tenant: "{{ .uid }}"
        spec:
          type: ClusterIP
          selector:
            app: "{{ .uid }}"
          ports:
            - port: 80
              targetPort: 80
EOF
```{{exec}}

## Watch Resources Being Created

The LynqHub creates a LynqNode for each active row, and each LynqNode applies its resources. Watch the LynqNodes appear:

```bash
kubectl get lynqnodes -n lynq-demo -w
```{{exec}}

> Press `Ctrl+C` to stop watching.

## Verify Created Resources

List the LynqNodes (one per active row):

```bash
kubectl get lynqnodes -n lynq-demo
```{{exec}}

List the resources they created:

```bash
kubectl get configmaps,deployments,services -n lynq-demo -l lynq.sh/tenant
```{{exec}}

Resources exist for `acme-corp` and `beta-inc`. There are none for `gamma-ltd`, which is inactive.

## View Tenant Deployment Details

```bash
kubectl get deployments -n lynq-demo -l lynq.sh/tenant -o wide
```{{exec}}

Each Deployment runs one replica.

**Checkpoint**:
- The LynqForm exists
- The two active rows each have a ConfigMap, Deployment and Service
- The inactive row (`gamma-ltd`) has none

Click **Continue** to test the lifecycle.
