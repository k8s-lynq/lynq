# Step 2: Create Existing Resources

Create three ConfigMaps with application configuration. They stand in for resources that were created by hand or by another tool.

## Create Existing ConfigMaps

Apply the ConfigMaps:

```bash
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: ConfigMap
metadata:
  name: app-alpha-config
  namespace: lynq-demo
  labels:
    app: app-alpha
    team: platform
data:
  APP_NAME: "Alpha Application"
  DATABASE_URL: "postgres://old-db:5432/alpha"
  FEATURE_FLAG: "false"
  MAX_CONNECTIONS: "50"
  LOG_LEVEL: "warn"
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: app-beta-config
  namespace: lynq-demo
  labels:
    app: app-beta
    team: platform
data:
  APP_NAME: "Beta Application"
  DATABASE_URL: "postgres://old-db:5432/beta"
  FEATURE_FLAG: "false"
  MAX_CONNECTIONS: "100"
  LOG_LEVEL: "info"
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: app-gamma-config
  namespace: lynq-demo
  labels:
    app: app-gamma
    team: platform
data:
  APP_NAME: "Gamma Application"
  DATABASE_URL: "postgres://old-db:5432/gamma"
  FEATURE_FLAG: "true"
  MAX_CONNECTIONS: "25"
  LOG_LEVEL: "debug"
EOF
```{{exec}}

## Verify Existing Resources

List the ConfigMaps:

```bash
kubectl get configmaps -n lynq-demo -l team=platform
```{{exec}}

Show the values in one of them:

```bash
kubectl get configmap app-alpha-config -n lynq-demo -o yaml
```{{exec}}

## Note the Current State

Each ConfigMap is its own source of truth, is updated by hand, and can drift from the others.

They have no `ownerReferences`, so no controller manages them. Check one:

```bash
kubectl get configmap app-alpha-config -n lynq-demo -o jsonpath='{.metadata.ownerReferences}' ; echo "[empty = unmanaged]"
```{{exec}}

## Current Pain Points

To point every app's `DATABASE_URL` at a new database server, you would edit each ConfigMap by hand and check that you did not miss one. In the next steps the values move to one database table.

**Checkpoint**: Three ConfigMaps exist, and Lynq will adopt them:
- `app-alpha-config`
- `app-beta-config`
- `app-gamma-config`

Click **Continue** to set up the MySQL database.
