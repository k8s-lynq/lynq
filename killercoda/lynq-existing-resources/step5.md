# Step 5: Create LynqHub

Create a LynqHub that reads the `app_configs` table.

## Understanding LynqHub

A LynqHub connects to the datasource and reads the table every `syncInterval` (30s here). It maps columns to template variables and creates one LynqNode for each active row and each LynqForm that references the hub.

## Create the LynqHub

```bash
cat <<'EOF' | kubectl apply -f -
apiVersion: operator.lynq.sh/v1
kind: LynqHub
metadata:
  name: config-hub
  namespace: lynq-demo
spec:
  source:
    type: mysql
    syncInterval: 30s
    mysql:
      host: mysql.lynq-demo.svc.cluster.local
      port: 3306
      username: lynq_reader
      passwordRef:
        name: mysql-credentials
        key: password
      database: config_db
      table: app_configs

  # Map database columns to template variables
  valueMappings:
    uid: app_id           # Required: unique identifier
    activate: is_active   # Required: activation flag

  # Additional column mappings for use in templates
  extraValueMappings:
    appName: app_name
    databaseUrl: database_url
    featureFlag: feature_flag
    maxConnections: max_connections
    logLevel: log_level
EOF
```{{exec}}

## Verify LynqHub Status

Show the hub:

```bash
kubectl get lynqhub config-hub -n lynq-demo
```{{exec}}

Show its status and events:

```bash
kubectl describe lynqhub config-hub -n lynq-demo
```{{exec}}

## Understanding the Column Mappings

| Database Column | Template Variable | Description |
|-----------------|-------------------|-------------|
| `app_id` | `.uid` | Unique identifier (required) |
| `is_active` | `.activate` | Whether to manage this app (required) |
| `app_name` | `.appName` | Application display name |
| `database_url` | `.databaseUrl` | Database connection string |
| `feature_flag` | `.featureFlag` | Feature toggle |
| `max_connections` | `.maxConnections` | Connection pool size |
| `log_level` | `.logLevel` | Logging verbosity |

The LynqForm in the next step uses these variables.

**Checkpoint**: The LynqHub exists and reads from MySQL.

> **Note**: No LynqNodes exist yet. The hub creates them only for a LynqForm that references it, and there is none yet.

Click **Continue** to create the LynqForm with the Force policy.
