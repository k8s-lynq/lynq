# Step 6: Create LynqForm with Force Policy

Create a LynqForm that uses `conflictPolicy: Force` to adopt the existing ConfigMaps.

## Understanding ConflictPolicy: Force

When Lynq encounters an existing resource:

| Policy | Behavior |
|--------|----------|
| `Stuck` (default) | Fail with an error and leave the existing resource unchanged |
| `Force` | Take ownership with Server-Side Apply and update the resource to match the template |

`Force` applies with Server-Side Apply (SSA) and `force=true`. The apply:
1. Takes ownership of the template's fields from their previous manager
2. Sets those fields to the template's values
3. Leaves fields that are not in the template as they are

## Create the LynqForm

Note the `conflictPolicy: Force` line:

```bash
cat <<'EOF' | kubectl apply -f -
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: app-config-template
  namespace: lynq-demo
spec:
  hubId: config-hub

  configMaps:
    - id: config
      # The nameTemplate MUST match existing ConfigMap names!
      nameTemplate: "{{ .uid }}-config"

      # KEY SETTING: Force policy to adopt existing resources
      conflictPolicy: Force

      # Don't wait for ConfigMap "ready" (it's instant)
      waitForReady: false

      spec:
        apiVersion: v1
        kind: ConfigMap
        metadata:
          labels:
            app: "{{ .uid }}"
            team: platform
            managed-by: lynq
        data:
          # Values from database will overwrite existing ConfigMap data
          APP_NAME: "{{ .appName }}"
          DATABASE_URL: "{{ .databaseUrl }}"
          FEATURE_FLAG: "{{ .featureFlag }}"
          MAX_CONNECTIONS: "{{ .maxConnections }}"
          LOG_LEVEL: "{{ .logLevel }}"
          # Add new field showing last sync time
          LYNQ_MANAGED: "true"
          LAST_SYNC: "synced-by-lynq"
EOF
```{{exec}}

## Watch the Adoption

Watch the LynqHub create one LynqNode per row:

```bash
kubectl get lynqnodes -n lynq-demo -w
```{{exec}}

> Press `Ctrl+C` once all three LynqNodes are listed.

## Verify LynqNodes Created

List the LynqNodes:

```bash
kubectl get lynqnodes -n lynq-demo
```{{exec}}

## Verify ConfigMaps Were Adopted

Show one ConfigMap. It now holds the values from the database:

```bash
kubectl get configmap app-alpha-config -n lynq-demo -o yaml
```{{exec}}

What changed:
1. `DATABASE_URL` is `postgres://new-db.prod:5432/alpha`
2. `FEATURE_FLAG` is `1`, the way MySQL stores `true` (was `false`)
3. `LYNQ_MANAGED` is a new key
4. `ownerReferences` names the LynqNode

## Compare All ConfigMaps

Show the data of all three ConfigMaps:

```bash
echo "=== app-alpha-config ===" && \
kubectl get configmap app-alpha-config -n lynq-demo -o jsonpath='{.data}' | jq . && \
echo -e "\n=== app-beta-config ===" && \
kubectl get configmap app-beta-config -n lynq-demo -o jsonpath='{.data}' | jq . && \
echo -e "\n=== app-gamma-config ===" && \
kubectl get configmap app-gamma-config -n lynq-demo -o jsonpath='{.data}' | jq .
```{{exec}}

## Verify Ownership Transfer

Show the kind of the ConfigMap's owner:

```bash
kubectl get configmap app-alpha-config -n lynq-demo -o jsonpath='{.metadata.ownerReferences[0].kind}' ; echo " (owned by LynqNode)"
```{{exec}}

The output is `LynqNode`. The adoption is complete.

| Before | After |
|--------|-------|
| Unmanaged ConfigMaps | Lynq-managed ConfigMaps |
| Manual updates | Database-driven updates |
| Values set in each ConfigMap | Values set in one table |

**Checkpoint**:
- The LynqForm exists with `conflictPolicy: Force`
- Lynq owns the three ConfigMaps
- Their values come from the database

Click **Continue** to change rows in the database.
