# Datasource Configuration (/docs/guides/datasource)

LynqHub polls your database at a configured interval, reads active rows, and reconciles the corresponding LynqNode CRs. This page covers connecting a datasource, mapping columns to template variables, and handling common schema shapes.

## Supported Datasources [#supported-datasources]

| Datasource | Connection | Configuration block |
|------------|--------|-------|
| MySQL | TCP | `source.mysql` |
| PostgreSQL | TCP | `source.postgresql` |
| SQLite | Read-only mounted file | `source.sqlite` |
| Custom | [Contribute](/docs/contribute/datasource-adapter) | — |

## PostgreSQL connection [#postgresql-connection]

Set `source.type` to `postgresql`. Under `source.postgresql`, set `host`, `database`, `username`, and `table`. The port defaults to 5432. Use `passwordRef.name` and `passwordRef.key` for the password Secret in the Hub namespace. Use `schema` to qualify a table or view, for example schema `public` and table `nodes`. Names are case-sensitive. The default `sslMode` is `verify-full`, which checks the host name and certificate against the manager's trust store. Use `disable` for a local test server without TLS.

## SQLite connection [#sqlite-connection]

Set `source.type` to `sqlite`. Under `source.sqlite`, set `file` to a file name such as `nodes.db` and `table` to a table or view. For a Hub in namespace `production`, mount its directory at `/var/lib/lynq/sqlite/production` in the manager. Helm accepts volumes and read-only mounts through `manager.volumes` and `manager.volumeMounts`. Provision trusted dataset directories separately for each namespace and mount them on every eligible manager replica. Keep control of file names and links with the volume administrator. Any Hub in the same namespace can query the files in its directory.

The manager opens the file read-only on each sync. For snapshots, publish a complete SQLite backup by atomic replacement in the mounted directory. For a live WAL database, readers and the writer must share a host and have access to the WAL and shared-memory files. A missing file or failed query leaves existing LynqNodes in place.

## MySQL Connection [#mysql-connection]

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqHub
metadata:
  name: my-hub
  namespace: lynq-system
spec:
  source:
    type: mysql
    mysql:
      host: mysql.default.svc.cluster.local
      port: 3306
      username: node_reader
      passwordRef:
        name: mysql-credentials
        key: password
      database: nodes
      table: node_configs
    syncInterval: 1m
```

| Field | Description | Default |
|-------|-------------|---------|
| `host` | MySQL hostname or IP | — |
| `port` | MySQL port | `3306` |
| `username` | Database user (use read-only) | — |
| `passwordRef` | Secret containing the password | — |
| `database` | Database name | — |
| `table` | Table or view name | — |
| `syncInterval` | Poll frequency (`30s`, `1m`, `5m`) | `30s` |

**Kubernetes Secret:**

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: mysql-credentials
  namespace: lynq-system
type: Opaque
stringData:
  password: your-password-here
```

## Column Mappings [#column-mappings]

### Required [#required]

Every LynqHub needs exactly two required mappings:

```yaml
valueMappings:
  uid: node_id       # unique node identifier
  activate: is_active  # activation flag
```

**`uid`** — Unique string identifier per row. Used in resource naming and labels.

**`activate`** — Controls whether a row is provisioned. Accepted truthy values: `1`, `true`, `TRUE`, `True`, `yes`, `YES`, `Yes`. Everything else (including `NULL`) is treated as inactive.

### Extra Mappings [#extra-mappings]

Any additional columns can be mapped to template variables:

```yaml
extraValueMappings:
  planId: subscription_plan   # column → template variable
  region: deployment_region
  maxUsers: max_user_count
```

These become available in all templates as `{{ .planId }}`, `{{ .region }}`, etc.

## Schema Examples [#schema-examples]

### Simple table [#simple-table]

```sql
CREATE TABLE node_configs (
    node_id         VARCHAR(255) PRIMARY KEY,
    is_active       TINYINT(1)  DEFAULT 0,
    subscription_plan VARCHAR(50),
    deployment_region VARCHAR(50)
);
```

```yaml
valueMappings:
  uid: node_id
  activate: is_active
extraValueMappings:
  planId: subscription_plan
  region: deployment_region
```

### TINYINT activate column [#tinyint-activate-column]

Filtering accepts each datasource's truthy values. Templates receive the string representation of the column. For example, an active PostgreSQL `boolean` renders as `"true"`, while a MySQL `TINYINT(1)` or a SQLite integer flag renders as `"1"`. If another application needs a particular spelling, normalize the column in a view.

```sql
CREATE TABLE nodes (
    id      VARCHAR(255) PRIMARY KEY,
    enabled TINYINT(1) DEFAULT 0
);
```

```yaml
valueMappings:
  uid: id
  activate: enabled  # "1" = active, "0" = inactive
```

### Status string (requires a VIEW) [#status-string-requires-a-view]

If your activate column holds strings like `"active"` / `"inactive"`, those aren't directly valid. Create a view to transform them. For example, in MySQL:

```sql
CREATE VIEW node_configs AS
SELECT
    id           AS node_id,
    CASE status
        WHEN 'active' THEN '1'
        ELSE '0'
    END          AS is_active,
    plan         AS subscription_plan
FROM nodes;
```

Then point the hub at the view name instead of the raw table. See [Datasource Views](/docs/guides/mysql-views) for more VIEW patterns.

## Best Practices [#best-practices]

**Use a read-only database user.** Lynq only needs SELECT on the target table/view.

```sql
CREATE USER 'node_reader'@'%' IDENTIFIED BY 'secure_password';
GRANT SELECT ON nodes.node_configs TO 'node_reader'@'%';
FLUSH PRIVILEGES;
```

**Use a VIEW to isolate sensitive columns.** Grant SELECT only on the view, not the underlying table.

**Index the activate column** for faster filtering at scale:

```sql
CREATE INDEX idx_active ON nodes(is_active);
```

**Set syncInterval based on scale:**

```yaml
syncInterval: 30s  # development
syncInterval: 1m   # production (recommended)
syncInterval: 5m   # large deployments (1000+ nodes)
```

## Troubleshooting [#troubleshooting]

**Nodes not created — check activate values:**

```sql
SELECT node_id, is_active FROM node_configs
WHERE is_active NOT IN ('0', '1', 'true', 'false', 'yes', 'no', 'TRUE', 'FALSE');
-- Any rows here have invalid activate values
```

**Check operator logs for sync errors:**

```bash
kubectl logs -n lynq-system -l control-plane=controller-manager | grep -i "hub\|sync\|query"
```

**Connection errors — test from inside the cluster:**

```bash
kubectl run mysql-test --rm -it --image=mysql:8 -- \
  mysql -h mysql.default.svc.cluster.local -u node_reader -p
```

**Verify the Secret:**

```bash
kubectl get secret mysql-credentials -n lynq-system -o jsonpath='{.data.password}' | base64 -d
```

## Caveats [#caveats]

**`hostOrUrl` mapping is deprecated** (since v1.1.11, scheduled for removal in v1.3.0). If your hub currently uses it:

```yaml
# Deprecated
valueMappings:
  hostOrUrl: node_url

# Migrate to:
extraValueMappings:
  nodeUrl: node_url
# Then use {{ .nodeUrl | toHost }} in templates instead of {{ .host }}
```

## See Also [#see-also]

- [Datasource Views](/docs/guides/mysql-views) — VIEW patterns and a complete pre-deployment verification checklist
- [Templates](/docs/guides/templates) — using datasource variables in templates
- [Security](/docs/operate/security) — credential management
- [Contributing a Datasource](/docs/contribute/datasource-adapter) — implement another source