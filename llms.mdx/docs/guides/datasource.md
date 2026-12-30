# Datasource Configuration (/docs/guides/datasource)

A LynqHub polls your datasource every `syncInterval` (default 30s), reads the active rows, and reconciles the corresponding LynqNode CRs. You connect the datasource in `spec.source` and map its columns to template variables in `valueMappings` and `extraValueMappings`.

## Supported Datasources [#supported-datasources]

| Datasource | Connection | Configuration block |
|------------|--------|-------|
| MySQL | TCP | `source.mysql` |
| PostgreSQL | TCP | `source.postgresql` |
| SQLite | Read-only mounted file | `source.sqlite` |
| Custom | [Contribute](/docs/contribute/datasource-adapter) | none |

Other databases, such as SQL Server, MongoDB and Oracle Database, are not supported yet.

## PostgreSQL Connection [#postgresql-connection]

Set `source.type` to `postgresql`. Under `source.postgresql`, set `host`, `database`, `username`, and `table`. The port defaults to 5432. Use `passwordRef.name` and `passwordRef.key` for the password Secret in the Hub namespace. Use `schema` to qualify a table or view, for example schema `public` and table `nodes`. Lynq quotes the schema, table and column names, so they are case-sensitive.

`sslMode` accepts `disable`, `require`, `verify-ca` and `verify-full`. The default `verify-full` checks the certificate chain and the host name against the manager's system trust store. Use `disable` for a local test server without TLS.

<RepoFile path="examples/datasources/postgresql.yaml" />

## SQLite Connection [#sqlite-connection]

Set `source.type` to `sqlite`. Under `source.sqlite`, set `file` to a file name such as `nodes.db` (no directory part) and `table` to a table or view. There is no Secret. For a Hub in namespace `production`, mount its directory at `/var/lib/lynq/sqlite/production` in the manager. Helm accepts volumes and read-only mounts through `manager.volumes` and `manager.volumeMounts`. Provision trusted dataset directories separately for each namespace and mount them on every eligible manager replica. Keep control of file names and links with the volume administrator. Any Hub in the same namespace can query the files in its directory.

The manager runs as UID 65532 (the distroless `nonroot` user), so the directory and files must be readable by it. It opens the file read-only on each sync. For snapshots, publish a complete SQLite backup by atomic replacement in the mounted directory. For a live WAL database, readers and the writer must share a host and have access to the WAL and shared-memory files. A missing file or failed query leaves existing LynqNodes in place.

<RepoFile path="examples/datasources/sqlite.yaml" />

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
| `host` | MySQL hostname or IP | none |
| `port` | MySQL port | `3306` |
| `username` | Database user (use read-only) | none |
| `passwordRef` | Secret containing the password | none |
| `database` | Database name | none |
| `table` | Table or view name, optionally qualified as `database.table` without backticks | none |
| `syncInterval` | Poll frequency (`30s`, `1m`, `5m`) | `30s` |

The MySQL block has no TLS setting.

The password comes from a Secret:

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

Every LynqHub needs these two mappings:

```yaml
valueMappings:
  uid: node_id       # unique node identifier
  activate: is_active  # activation flag
```

**`uid`**: a unique string identifier per row. It is used in resource names and labels.

**`activate`**: decides whether a row is provisioned. The truthy values are `1`, `true`, `TRUE`, `True`, `yes`, `YES` and `Yes`. Every other value, `NULL` included, is inactive.

### Extra Mappings [#extra-mappings]

Map any other column to a template variable:

```yaml
extraValueMappings:
  planId: subscription_plan   # column → template variable
  region: deployment_region
  maxUsers: max_user_count
```

Templates read them as `{{ .planId }}`, `{{ .region }}` and so on. Every value arrives as a string. For a numeric or boolean field such as `replicas`, see [Type Conversion](/docs/guides/typed-values).

## Schema Examples [#schema-examples]

### Simple table [#simple-table]

In MySQL:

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

The same truthy values apply to every datasource. Templates receive the string representation of the column. For example, an active PostgreSQL `boolean` renders as `"true"`, while a MySQL `TINYINT(1)` or a SQLite integer flag renders as `"1"`. If another application needs a particular spelling, normalize the column in a view.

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

Strings such as `"active"` and `"inactive"` are not truthy values, so every such row is inactive. Create a view that maps them to `1` and `0`. In MySQL:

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

Then set the hub's `table` to the view name. [Datasource Views](/docs/guides/mysql-views) has more view patterns.

## Best Practices [#best-practices]

**Use a read-only database user.** Lynq needs only SELECT on the target table or view. In MySQL:

```sql
CREATE USER 'node_reader'@'%' IDENTIFIED BY 'secure_password';
GRANT SELECT ON nodes.node_configs TO 'node_reader'@'%';
FLUSH PRIVILEGES;
```

In PostgreSQL, grant `USAGE` on the schema and `SELECT` on the table or view. SQLite has no users: the manager opens the file read-only.

**Use a VIEW to isolate sensitive columns.** Grant SELECT only on the view, not the underlying table.

**An index on the activate column does not speed up the sync.** The sync query has no `WHERE` clause: it reads every row and the manager filters on `activate`. An index helps only your own queries on the column:

```sql
CREATE INDEX idx_active ON nodes(is_active);
```

**Set `syncInterval` by the number of rows.** A longer interval means fewer queries and a later reaction to a row change:

```yaml
syncInterval: 30s  # development
syncInterval: 1m   # production (recommended)
syncInterval: 5m   # large deployments (1000+ nodes)
```

## Troubleshooting [#troubleshooting]

**No nodes created.** Check the activate values (MySQL):

```sql
SELECT node_id, is_active FROM node_configs
WHERE is_active NOT IN ('0', '1', 'true', 'false', 'yes', 'no', 'TRUE', 'FALSE');
-- Any rows here have invalid activate values
```

**Sync errors.** A failed connection or query emits a `DatabaseQueryFailed` event on the hub and sets its `Ready` condition to `False` with reason `DatabaseConnectionFailed`. Check the operator logs for the error:

```bash
kubectl logs -n lynq-system -l control-plane=controller-manager --tail=-1 | grep -i "hub\|sync\|query"
```

**Connection errors.** Test the connection from inside the cluster. This example is for MySQL; for PostgreSQL, run `psql` with the same host, user and `sslmode`:

```bash
kubectl run mysql-test --rm -it --image=mysql:8 -- \
  mysql -h mysql.default.svc.cluster.local -u node_reader -p
```

**Wrong password.** Check the Secret:

```bash
kubectl get secret mysql-credentials -n lynq-system -o jsonpath='{.data.password}' | base64 -d
```

## Caveats [#caveats]

**`hostOrUrl` mapping is deprecated** (since v1.1.11, scheduled for removal in v1.4.0). If your hub currently uses it:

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

- [Datasource Views](/docs/guides/mysql-views): view patterns and a verification checklist before deployment
- [Templates](/docs/guides/templates): using datasource variables in templates
- [Security](/docs/operate/security): credential management
- [Contributing a Datasource](/docs/contribute/datasource-adapter): implement another source