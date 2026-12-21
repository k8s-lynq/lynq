# LynqHub API Reference (/docs/reference/lynqhub)

**Kind:** `LynqHub`  
**API Version:** `operator.lynq.sh/v1`  
**Group:** `operator.lynq.sh`

LynqHub connects to a database, queries active rows on a configurable interval, and creates/deletes LynqNode CRs to match the active set. One hub can be referenced by multiple LynqForms.

→ [Datasource Configuration](/docs/guides/datasource) · [API index](/docs/reference/api)

## Spec [#spec]

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqHub
metadata:
  name: my-hub
  namespace: lynq-system
spec:
  source:
    type: mysql                      # mysql, postgresql, or sqlite
    mysql:
      host: string                   # MySQL hostname or IP (required)
      port: 3306                     # MySQL port (default: 3306)
      username: string               # Database username (required)
      passwordRef:
        name: string                 # Kubernetes Secret name (optional; omit for passwordless)
        key: string                  # Secret key containing password
      database: string               # Database name (required)
      table: string                  # Table or view name (required)
    syncInterval: "1m"               # Poll frequency, e.g. 30s, 1m, 5m (default 30s)

  valueMappings:
    uid: string                      # Column mapping for unique node ID (required)
    activate: string                 # Column mapping for activation flag (required)
    # hostOrUrl: string              # DEPRECATED since v1.1.11, scheduled for removal in v1.4.0

  extraValueMappings:                # Optional additional column → variable mappings
    planId: subscription_plan        # Available as {{ .planId }} in templates
    region: deployment_region        # Available as {{ .region }} in templates
```

### `spec.source.mysql` fields [#specsourcemysql-fields]

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `host` | string | ✓ | MySQL hostname or IP address |
| `port` | integer | | MySQL port (default: `3306`) |
| `username` | string | ✓ | Database username |
| `passwordRef.name` | string | | Kubernetes Secret name (omit for passwordless connections) |
| `passwordRef.key` | string | | Key within the Secret |
| `database` | string | ✓ | Database name |
| `table` | string | ✓ | Table or view to query |

### `spec.source.postgresql` fields [#specsourcepostgresql-fields]

Set `host`, `username`, `database` and `table`. The port defaults to `5432`. Use `schema` to qualify the table or view; names are quoted separately and preserve case. To supply a password, set `passwordRef.name` and `passwordRef.key` to a Secret in the hub namespace.

The default `sslMode`, `verify-full`, verifies the certificate chain and hostname using the manager's trust store. The other accepted values are `verify-ca`, `require` and `disable`.

For both MySQL and PostgreSQL, `host` accepts IPv6 literals with or without brackets, for example `::1` and `[::1]`.

### `spec.source.sqlite` fields [#specsourcesqlite-fields]

Set `file` to a single filename and `table` to a table or view. The manager reads the file under `/var/lib/lynq/sqlite/<hub namespace>/`. An administrator must mount that directory on every eligible manager replica. See the [mount and snapshot instructions](/docs/guides/datasource#sqlite-connection).

### `spec.source.syncInterval` [#specsourcesyncinterval]

`syncInterval` requires a positive integer without leading zeros followed by `s`, `m`, or `h`. The default is `30s`.

| Value | Meaning |
|-------|---------|
| `30s` | Every 30 seconds (default) |
| `1m` | Every minute (recommended for production) |
| `5m` | Every 5 minutes (for large deployments) |

### `spec.valueMappings` [#specvaluemappings]

Maps database column names to the two required template variables.

| Key | Required | Purpose |
|-----|----------|---------|
| `uid` | ✓ | Maps a column to `.uid` — unique node identifier, used in resource naming |
| `activate` | ✓ | Maps a column to `.activate` — truthy/falsy activation flag |
| `hostOrUrl` | Deprecated | Scheduled for removal in v1.4.0. Use `extraValueMappings` + `toHost()` instead |

**Accepted truthy values for `activate`:** `1`, `true`, `TRUE`, `True`, `yes`, `YES`, `Yes`. All other values (including `NULL`) are treated as inactive.

### `spec.extraValueMappings` [#specextravaluemappings]

Optional map of `templateVariable: databaseColumn`. Each entry makes a new variable available in all templates for this hub's LynqNodes.

```yaml
extraValueMappings:
  planId: subscription_plan   # → {{ .planId }}
  region: aws_region          # → {{ .region }}
  nodeUrl: node_url           # → {{ .nodeUrl | toHost }} for hostname extraction
```

## Status [#status]

```yaml
status:
  observedGeneration: int64
  referencingTemplates: int32        # Number of LynqForms referencing this hub
  desired: int32                     # validFormRowPairs
  ready: int32                       # LynqNodes with Ready=True
  failed: int32                      # LynqNodes with reconciliation failures
  conditions:
  - type: Ready
    status: "True" | "False" | "Unknown"
    reason: string
    message: string
    lastTransitionTime: timestamp
```

### `status.desired` calculation [#statusdesired-calculation]

```
desired = count(validFormRowPairs)
```

The hub counts one desired LynqNode per valid pair of a referencing LynqForm and an active row. The UID and the generated `{uid}-{form}` name must be lowercase DNS subdomains of at most 63 characters. The LynqHub skips invalid UIDs, all active rows with a duplicate UID, and pairs that would produce an invalid LynqNode name. It also skips every pair that generates the same name. When a create fails because a LynqNode with that name already exists for a different pair or hub, it skips the new pair. It emits one `InvalidDatasourceRows` warning per sync that finds any of these entries. Existing LynqNodes for skipped pairs are left unchanged.

`ready` and `failed` count only non-terminating LynqNodes for the pairs included in `desired`.

The hub deletes a LynqNode when its row disappears or becomes inactive, or when its LynqForm no longer references the hub. Before it deletes one, the hub records why in the node's `lynq.sh/delete-reason` annotation (`row-deleted`, `deactivated` or `form-unlinked`), which [delete hooks](/docs/concepts/lifecycle-hooks) read as `.deleteReason`.

### Ready condition reasons [#ready-condition-reasons]

| Reason | Status | Meaning |
|--------|--------|---------|
| `DatabaseConnected` | True | The manager successfully queried the datasource |
| `DatabaseConnectionFailed` | False | The manager could not connect or complete the query |

A failed read sets `Ready=False`, emits `DatabaseQueryFailed`, and preserves existing nodes and their last reported counts. The hub retries after `syncInterval`.

## Validation [#validation]

The CRD schema and admission webhook enforce these rules.
- On creation, `metadata.name` must be a valid value for the `lynq.sh/hub` label on LynqNodes, with at most 63 characters.
- `spec.valueMappings` must include `uid` and `activate`
- `spec.source.syncInterval` must match `^[1-9][0-9]*(s|m|h)$`
- Configure exactly one connection block matching `spec.source.type`.

## Example [#example]

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqHub
metadata:
  name: production-nodes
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
      database: saas_db
      table: node_configs
    syncInterval: 1m
  valueMappings:
    uid: node_id
    activate: is_active
  extraValueMappings:
    planId: subscription_plan
    region: deployment_region
```

## All Fields [#all-fields]

Every field the CRD accepts, read from the installed schema. The sections above explain the ones that need it.

### Spec [#spec-1]

<CrdFields kind="LynqHub" root="spec" />

### Status [#status-1]

<CrdFields kind="LynqHub" root="status" />

## See Also [#see-also]

- [Datasource Configuration](/docs/guides/datasource) — connection setup, column mappings, VIEW patterns
- [LynqForm API](/docs/reference/lynqform) — resource blueprint
- [LynqNode API](/docs/reference/lynqnode) — instance status
- [API index](/docs/reference/api) — common types and kubectl reference