# Step 4: Create LynqHub

Create a LynqHub that reads the `tenant_configs` table.

## Understanding LynqHub

A LynqHub connects to the datasource and reads the table every `syncInterval` (default 30s). It maps columns to template variables and creates one LynqNode for each active row and each LynqForm that references the hub.

## Create the LynqHub

```bash
cat <<'EOF' | kubectl apply -f -
apiVersion: operator.lynq.sh/v1
kind: LynqHub
metadata:
  name: tenant-hub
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
      database: tenants
      table: tenant_configs

  # Map database columns to template variables
  valueMappings:
    uid: tenant_id        # Required: unique identifier
    activate: is_active   # Required: activation flag

  # Additional column mappings
  extraValueMappings:
    tenantUrl: tenant_url
    plan: plan
EOF
```{{exec}}

## Verify LynqHub Status

Show the hub:

```bash
kubectl get lynqhub tenant-hub -n lynq-demo
```{{exec}}

Show its status and events:

```bash
kubectl describe lynqhub tenant-hub -n lynq-demo
```{{exec}}

## Understanding the Column Mappings

| Database Column | Template Variable | Description |
|-----------------|-------------------|-------------|
| `tenant_id` | `.uid` | Unique identifier (required) |
| `is_active` | `.activate` | Whether to provision (required) |
| `tenant_url` | `.tenantUrl` | Custom: tenant's URL |
| `plan` | `.plan` | Custom: subscription plan |

The LynqForm in the next step uses these variables.

**Checkpoint**: The LynqHub exists and reads from MySQL.

> **Note**: No LynqNodes exist yet. The hub creates them only for a LynqForm that references it, and there is none yet.

Click **Continue** to create the template.
