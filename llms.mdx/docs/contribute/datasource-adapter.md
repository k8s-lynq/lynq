# Contributing a New Datasource (/docs/contribute/datasource-adapter)

A datasource adapter reads rows for a LynqHub. To support a new datasource, implement the `Datasource` interface and register the adapter in the factory.

## Architecture [#architecture]

```mermaid
flowchart LR
    Controller[LynqHub Controller]
    Interface[Datasource Interface]
    SQL[Built-in SQL adapters]
    Custom[Your Adapter]

    Controller --> Interface
    Interface -.implements.-> SQL
    Interface -.implements.-> Custom

    class Controller hub
    class Interface key
    class SQL ok
    class Custom ext
```

The interface requires three methods: `QueryRows` (one query, split into active rows and the UIDs of inactive ones), `QueryNodes` (the active rows only) and `Close` (release connections). The production SQL adapters share the implementation in `internal/datasource/sql.go`.

## Prerequisites [#prerequisites]

- Go 1.24 or later.
- Working knowledge of Go interfaces and of SQL or your target datasource. Kubernetes operator patterns help.
- A development environment (see the [Development Guide](/docs/contribute/development)).

## Step-by-Step Guide [#step-by-step-guide]

### Step 1: Understand the Interface [#step-1-understand-the-interface]

The `Datasource` interface is defined in `internal/datasource/interface.go`:

```go
// Datasource defines the interface that all datasource adapters must implement
type Datasource interface {
    // QueryNodes retrieves active node rows from the datasource
    QueryNodes(ctx context.Context, config QueryConfig) ([]NodeRow, error)

    // QueryRows retrieves active node rows and the UIDs of the inactive ones, from one query.
    QueryRows(ctx context.Context, config QueryConfig) (QueryResult, error)

    // Close closes the datasource connection
    io.Closer
}

// QueryResult is one query's rows, split by activation.
type QueryResult struct {
    Active       []NodeRow // rows whose activate value is truthy
    InactiveUIDs []string  // UIDs of the other rows
}
```

Implement three methods:

1. **`QueryRows()`**: read the rows from your datasource. The LynqHub controller calls this one.
   It uses `InactiveUIDs` to tell a deactivated row from a deleted one when it records why it
   deletes a LynqNode (`lynq.sh/delete-reason`, which [delete hooks](/docs/concepts/lifecycle-hooks)
   read as `.deleteReason`).
2. **`QueryNodes()`**: the active rows only. Return `QueryRows(...).Active`.
3. **`Close()`**: release resources (connections, files).

### Step 2: Study the Shared Datasource Implementation [#step-2-study-the-shared-datasource-implementation]

Start with `internal/datasource/sql.go` for connection handling and row scanning. The query planner in `internal/datasource/query` selects the mapped columns and quotes identifiers for the configured datasource. For a constructor example, see `NewMySQLAdapter` in `internal/datasource/mysql.go`: it builds the connection string and delegates to `openSQLAdapter`.

### Step 3: Create Your Adapter File [#step-3-create-your-adapter-file]

Create a new file in `internal/datasource/` for your adapter:

```bash
# Example: MongoDB
touch internal/datasource/mongodb.go

# Example: REST API
touch internal/datasource/rest.go
```

### Step 4: Implement the Adapter [#step-4-implement-the-adapter]

Start from this skeleton:

```go
/*
Copyright 2025.

Licensed under the Apache License, Version 2.0 (the "License");
...
*/

package datasource

import (
    "context"
    "fmt"
    // Import your datasource driver
    // _ "github.com/lib/pq" // PostgreSQL
)

// YourAdapter implements the Datasource interface for [YourDatasource]
type YourAdapter struct {
    // Connection handle (e.g., *sql.DB, *mongo.Client, *http.Client)
    conn interface{} // Replace with actual type
}

// NewYourAdapter creates a new [YourDatasource] datasource adapter
func NewYourAdapter(config Config) (*YourAdapter, error) {
    // 1. Build connection string/config
    // 2. Establish connection
    // 3. Configure connection pool/settings
    // 4. Test connection
    // 5. Return adapter

    return &YourAdapter{conn: conn}, nil
}

// QueryRows queries every row from [YourDatasource] and splits it by activation
func (a *YourAdapter) QueryRows(ctx context.Context, config QueryConfig) (QueryResult, error) {
    // 1. Build query/request
    //    Use config.Table for table/collection name
    //    Use config.ValueMappings for required columns
    //    Use config.ExtraMappings for extra columns

    // 2. Execute query

    // 3. Scan results into a QueryResult
    var result QueryResult
    for /* iterate results */ {
        row := NodeRow{
            UID:       "", // Required
            HostOrURL: "", // Optional legacy mapping
            Activate:  "", // Required
            Extra:     make(map[string]string), // Optional extra fields
        }

        // Map extra columns from config.ExtraMappings
        for key, col := range config.ExtraMappings {
            row.Extra[key] = "" // Get value from result
        }

        // Split: active rows are provisioned, inactive UIDs are reported
        if isActive(row.Activate) {
            result.Active = append(result.Active, row)
        } else {
            result.InactiveUIDs = append(result.InactiveUIDs, row.UID)
        }
    }

    return result, nil
}

// QueryNodes returns the active rows only
func (a *YourAdapter) QueryNodes(ctx context.Context, config QueryConfig) ([]NodeRow, error) {
    result, err := a.QueryRows(ctx, config)
    if err != nil {
        return nil, err
    }
    return result.Active, nil
}

// Close closes the datasource connection
func (a *YourAdapter) Close() error {
    // Cleanup resources
    // Close connections
    // Release handles
    return nil
}

// Helper: check if node is active
func isActive(value string) bool {
    switch value {
    case "1", "true", "TRUE", "True", "yes", "YES", "Yes":
        return true
    default:
        return false
    }
}
```

<Callout type="info" title="NodeRow Fields">
Every `NodeRow` has these fields:

- `UID`: the row's unique identifier.
- `HostOrURL`: the legacy mapping, set only when it is configured.
- `Activate`: the activation value (truthy or falsy).
- `Extra`: a map of the additional mapped columns.
</Callout>

<Callout type="warn" title="Inactive rows">
Return an inactive row's UID (`activate` is false or 0) in `InactiveUIDs`, never in `Active`. If you drop it instead, every deactivation is reported to delete hooks as `row-deleted`.

Keep an active row whose `hostOrUrl` is empty or unmapped.
</Callout>

### Step 5: Register Your Adapter [#step-5-register-your-adapter]

Add your type to the factory function `NewDatasource` in `internal/datasource/interface.go`:

```go
// SourceType represents the type of datasource
type SourceType string

const (
    SourceTypeMySQL      SourceType = "mysql"
    SourceTypePostgreSQL SourceType = "postgresql"
    SourceTypeSQLite     SourceType = "sqlite"
    SourceTypeYours      SourceType = "yourdatasource" // Add your type
)

// NewDatasource creates a new datasource adapter based on the source type
func NewDatasource(sourceType SourceType, config Config) (Datasource, error) {
    var adapter *sqlAdapter
    var err error
    switch sourceType {
    case SourceTypeMySQL:
        adapter, err = NewMySQLAdapter(config)
    case SourceTypePostgreSQL:
        adapter, err = newPostgreSQLAdapter(config)
    case SourceTypeSQLite:
        adapter, err = newSQLiteAdapter(config)
    case SourceTypeYours: // Add your case: it is not a *sqlAdapter, so return it here
        return NewYourAdapter(config)
    default:
        return nil, fmt.Errorf("unsupported datasource type: %s", sourceType)
    }
    if err != nil {
        return nil, err
    }
    return adapter, nil
}
```

### Step 6: Add API Support [#step-6-add-api-support]

Add your source to the API types in `api/v1/lynqhub_types.go`:

```go
// SourceType defines the type of external data source
// +kubebuilder:validation:Enum=mysql;postgresql;sqlite;yourdatasource
type SourceType string

const (
    SourceTypeMySQL      SourceType = "mysql"
    SourceTypePostgreSQL SourceType = "postgresql"
    SourceTypeSQLite     SourceType = "sqlite"
    SourceTypeYours      SourceType = "yourdatasource" // Add
)

// DataSource defines the external data source configuration
// +kubebuilder:validation:XValidation:rule="(self.type == 'mysql') == has(self.mysql) && (self.type == 'postgresql') == has(self.postgresql) && (self.type == 'sqlite') == has(self.sqlite) && (self.type == 'yourdatasource') == has(self.yourdatasource)",message="configure exactly the selected datasource"
type DataSource struct {
    // Type is the type of data source
    // +kubebuilder:validation:Required
    Type SourceType `json:"type"`

    // ... syncInterval

    MySQL          *MySQLSource          `json:"mysql,omitempty"`
    PostgreSQL     *PostgreSQLSource     `json:"postgresql,omitempty"`
    SQLite         *SQLiteSource         `json:"sqlite,omitempty"`
    YourDatasource *YourDatasourceSource `json:"yourdatasource,omitempty"` // Add
}

// YourDatasourceSource defines [YourDatasource] configuration
type YourDatasourceSource struct {
    // Host address
    // +kubebuilder:validation:Required
    Host string `json:"host"`

    // Port number
    // +kubebuilder:default=5432 // Your default port
    // +optional
    Port int32 `json:"port,omitempty"`

    // Add your configuration fields
    // Follow same pattern as MySQLSource
}
```

Extend the `XValidation` rule on `DataSource` as shown, or the API server rejects every hub of your
type. Then run `make manifests generate`.

### Step 7: Update Controller Logic [#step-7-update-controller-logic]

If your datasource reads a password, the LynqHub controller (`internal/controller/lynqhub_controller.go`) needs to extract it:

```go
// buildDatasourceConfig builds datasource configuration from LynqHub spec
func (r *LynqHubReconciler) buildDatasourceConfig(registry *lynqv1.LynqHub, password string) (datasource.Config, string, error) {
    switch registry.Spec.Source.Type {
    case lynqv1.SourceTypeMySQL:
        // ... existing MySQL logic

    case lynqv1.SourceTypeYours: // Add your case
        yours := registry.Spec.Source.YourDatasource
        if yours == nil {
            return datasource.Config{}, "", fmt.Errorf("YourDatasource configuration is nil")
        }

        config := datasource.Config{
            Host:     yours.Host,
            Port:     yours.Port,
            Username: yours.Username,
            Password: password,
            Database: yours.Database,
        }

        return config, yours.Table, nil

    default:
        return datasource.Config{}, "", fmt.Errorf("unsupported source type: %s", registry.Spec.Source.Type)
    }
}
```

If your datasource uses password secrets, `queryDatabase()` picks the Secret reference by source
type and reads it once. Add your type next to the others:

```go
var ref *lynqv1.SecretRef
source := registry.Spec.Source
if source.Type == lynqv1.SourceTypeMySQL && source.MySQL != nil {
    ref = source.MySQL.PasswordRef
}
if source.Type == lynqv1.SourceTypePostgreSQL && source.PostgreSQL != nil {
    ref = source.PostgreSQL.PasswordRef
}
if source.Type == lynqv1.SourceTypeYours && source.YourDatasource != nil { // Add
    ref = source.YourDatasource.PasswordRef
}
```

### Step 8: Write Tests [#step-8-write-tests]

Add tests in `internal/datasource/your_test.go`:

```go
package datasource

import (
    "context"
    "testing"
)

func TestYourAdapter_QueryRows(t *testing.T) {
    // Test setup
    adapter, err := NewYourAdapter(Config{
        Host:     "localhost",
        Port:     5432,
        // ... test config
    })
    if err != nil {
        t.Fatalf("Failed to create adapter: %v", err)
    }
    defer adapter.Close()

    // Test query
    result, err := adapter.QueryRows(context.Background(), QueryConfig{
        Table: "nodes",
        ValueMappings: ValueMappings{
            UID:       "id",
            HostOrURL: "url",
            Activate:  "active",
        },
    })

    if err != nil {
        t.Fatalf("QueryRows failed: %v", err)
    }

    // Verify results: seed one active and one inactive row
    if len(result.Active) == 0 {
        t.Error("Expected active rows, got none")
    }
    if len(result.InactiveUIDs) == 0 {
        t.Error("Expected the inactive row's UID, got none")
    }
}

func TestYourAdapter_Close(t *testing.T) {
    adapter, _ := NewYourAdapter(Config{...})

    err := adapter.Close()
    if err != nil {
        t.Errorf("Close failed: %v", err)
    }
}
```

Cover connection setup, query execution, row mapping, error handling, the split between active rows and inactive UIDs, and cleanup.

### Step 9: Add Documentation [#step-9-add-documentation]

User documentation lives on the website, not in `docs/`:

- Add a section for your datasource to `website/content/docs/guides/datasource.mdx`: prerequisites,
  connection fields, defaults and limits.
- Add the datasource to the supported list in `README.md`.
- Add one bullet under `## [Unreleased]` → `### Added` in `CHANGELOG.md`.

Follow `website/CONTENT.md`: examples are shown from `examples/` with `<RepoFile>`, never pasted.

### Step 10: Create an Example [#step-10-create-an-example]

Add an example hub at `examples/datasources/yourdatasource.yaml`, next to `postgresql.yaml` and
`sqlite.yaml`, and show it on the datasource page with
`<RepoFile path="examples/datasources/yourdatasource.yaml" />`.

### Step 11: Add an E2E Fixture [#step-11-add-an-e2e-fixture]

The E2E suite runs the same scenarios on every datasource (`test/e2e/datasource_test_adapter.go`,
selected with `LYNQ_E2E_DATASOURCE`). Add a fixture for yours and a value to the `datasource`
matrix in `.github/workflows/test-e2e.yml`.

### Step 12: Test End-to-End [#step-12-test-end-to-end]

Build, deploy and test against a real cluster:

```bash
# 1. Build
make build

# 2. Run tests
make test

# 3. Run linter
make lint

# 4. Install CRDs
make install

# 5. Run locally
make run

# 6. Apply the example
kubectl apply -f examples/datasources/yourdatasource.yaml

# 7. Verify
kubectl get lynqhubs
kubectl describe lynqhub <hub-name>
kubectl get lynqnodes
```

Check that:
- [ ] Connection succeeds
- [ ] Query returns expected rows
- [ ] Inactive rows are reported in `InactiveUIDs`
- [ ] Extra mappings work
- [ ] LynqNode CRs are created
- [ ] Status updates correctly
- [ ] Errors are returned, not swallowed
- [ ] Resource cleanup works

## Pull Request Checklist [#pull-request-checklist]

Before submitting your PR:

### Code [#code]
- [ ] Adapter implements `Datasource` interface
- [ ] Factory function updated
- [ ] API types added with validation tags
- [ ] Controller logic updated
- [ ] Errors are returned with context
- [ ] Code follows Go conventions
- [ ] Comments added for exported functions

### Tests [#tests]
- [ ] Unit tests written (>80% coverage)
- [ ] Integration tests pass
- [ ] Manual testing completed
- [ ] Edge cases covered
- [ ] Error cases tested

### Documentation [#documentation]
- [ ] Datasource guide created
- [ ] Configuration reference complete
- [ ] Examples added
- [ ] README updated
- [ ] CHANGELOG entry added

### Quality [#quality]
- [ ] `make test` passes
- [ ] `make lint` passes
- [ ] `make build` succeeds
- [ ] No breaking changes
- [ ] Backwards compatible

## Common Issues and Solutions [#common-issues-and-solutions]

### Issue: Connection Fails [#issue-connection-fails]

The adapter returns a connection error. Check, in order:

1. Network connectivity and firewall rules.
2. Credentials.
3. The connection string format.
4. A connection from outside the operator, with the same settings.

### Issue: No Nodes Returned [#issue-no-nodes-returned]

The query succeeds but returns no rows. The usual causes:

1. Every row has `activate=false`.
2. The `activate` mapping points at the wrong column.
3. The table name is wrong.
4. A column mapping is wrong.

Log the row counts and the table:
```go
// Add debug logging
logger.Info("Query results",
    "rowCount", len(rows),
    "activeCount", len(nodes),
    "table", config.Table)
```

### Issue: Extra Mappings Not Working [#issue-extra-mappings-not-working]

Extra fields do not appear in the LynqNode annotations. Build a column index first, then look up each extra mapping by column name:
```go
// Build column index map first
colIndex := make(map[string]int)
for i, col := range extraColumns {
    colIndex[col] = i
}

// Then map using stable indices
for key, col := range config.ExtraMappings {
    idx := colIndex[col]
    row.Extra[key] = values[idx]
}
```

## Getting Help [#getting-help]

- Read the built-in adapters in `internal/datasource/`.
- Ask in [GitHub Discussions](https://github.com/k8s-lynq/lynq/discussions).
- File a [bug report](https://github.com/k8s-lynq/lynq/issues).
- Read the [Contributing Guide](https://github.com/k8s-lynq/lynq/blob/main/CONTRIBUTING.md).

## Recognition [#recognition]

A merged adapter is listed in the release notes, the README and the documentation.

## SQL reference implementation [#sql-reference-implementation]

The production SQL adapters share connection lifecycle and row scanning in `internal/datasource/sql.go`. The query plan and mapping order live in `internal/datasource/query`. CI runs the same Kubernetes suite for each backend (`LYNQ_E2E_DATASOURCE=mysql|postgresql|sqlite`): push your branch and read the E2E Tests workflow.

## Next Steps [#next-steps]

After your PR is merged:

1. Announce the adapter in [Discussions](https://github.com/k8s-lynq/lynq/discussions).
2. Write a blog post about it, if you like.
3. Help maintain the adapter and answer questions about it.