/*
Copyright 2025.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

package datasource

import (
	"context"
	"database/sql"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"time"

	"github.com/k8s-lynq/lynq/internal/datasource/query"
	"github.com/k8s-lynq/lynq/internal/render"
	_ "github.com/lib/pq"
	_ "modernc.org/sqlite"
)

func newPostgreSQLAdapter(config Config) (*sqlAdapter, error) {
	mode := config.SSLMode
	if mode == "" {
		mode = "verify-full"
	}
	endpoint := url.URL{Scheme: "postgres", Host: net.JoinHostPort(config.Host, strconv.Itoa(int(config.Port))), User: url.UserPassword(config.Username, config.Password), Path: "/" + config.Database}
	options := url.Values{"sslmode": {mode}, "connect_timeout": {"5"}}
	endpoint.RawQuery = options.Encode()
	return openSQLAdapter("postgres", SourceTypePostgreSQL, endpoint.String(), config)
}

func newSQLiteAdapter(config Config) (*sqlAdapter, error) {
	file := url.URL{Scheme: "file", Path: config.Database, RawQuery: "mode=ro"}
	return openSQLAdapter("sqlite", SourceTypeSQLite, file.String(), config)
}

func openSQLAdapter(driver string, source SourceType, dsn string, config Config) (*sqlAdapter, error) {
	name := map[SourceType]string{SourceTypeMySQL: "MySQL", SourceTypePostgreSQL: "PostgreSQL", SourceTypeSQLite: "SQLite"}[source]
	db, err := sql.Open(driver, dsn)
	if err != nil {
		return nil, fmt.Errorf("failed to open %s connection: %w", name, err)
	}
	settings := resolvePoolSettings(config)
	db.SetMaxOpenConns(settings.maxOpenConns)
	db.SetConnMaxLifetime(settings.connMaxLifetime)
	if source == SourceTypeSQLite {
		// Reopen the administrator-mounted file on each sync to observe snapshot replacements.
		db.SetMaxIdleConns(0)
	} else {
		db.SetMaxIdleConns(settings.maxIdleConns)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("failed to ping %s: %w", name, err)
	}
	return &sqlAdapter{db: db, sourceType: source}, nil
}

// Connection pool defaults, applied when Config leaves the corresponding field unset.
//
// Sized to what a hub actually uses — one connection — plus a little headroom. See
// NewMySQLAdapter for why anything larger is only a ceiling, never an allocation.
const (
	defaultMaxOpenConns    = 3
	defaultMaxIdleConns    = 2
	defaultConnMaxLifetime = 5 * time.Minute
)

// poolSettings holds the effective connection-pool configuration for one adapter.
type poolSettings struct {
	maxOpenConns    int
	maxIdleConns    int
	connMaxLifetime time.Duration
}

// resolvePoolSettings fills in defaults for anything Config leaves unset.
//
// The defaults are sized to what a hub actually uses: exactly one connection. QueryNodes runs
// a single QueryContext per sync and returns the connection via `defer rows.Close()`, and
// controller-runtime processes at most one reconcile per hub at a time, so there is never a
// second concurrent query. database/sql opens connections lazily, so a larger ceiling was never
// an allocation — it just failed to describe what the code does. These values state the real
// requirement and cap what a future concurrent caller could open against the user's database,
// while leaving one connection of headroom for the overlap when ConnMaxLifetime recycles.
//
// An unparseable ConnMaxLifetime falls back to the default rather than failing: connection
// recycling is a tuning detail, not something worth refusing to sync over.
func resolvePoolSettings(config Config) poolSettings {
	settings := poolSettings{
		maxOpenConns:    config.MaxOpenConns,
		maxIdleConns:    config.MaxIdleConns,
		connMaxLifetime: defaultConnMaxLifetime,
	}
	if settings.maxOpenConns == 0 {
		settings.maxOpenConns = defaultMaxOpenConns
	}
	if settings.maxIdleConns == 0 {
		settings.maxIdleConns = defaultMaxIdleConns
	}
	if config.ConnMaxLifetime != "" {
		if parsed, err := time.ParseDuration(config.ConnMaxLifetime); err == nil {
			settings.connMaxLifetime = parsed
		}
	}
	return settings
}

type sqlAdapter struct {
	sourceType SourceType
	db         *sql.DB
}

// QueryNodes queries active nodes from a SQL table or view.
func (a *sqlAdapter) QueryNodes(ctx context.Context, config QueryConfig) ([]NodeRow, error) {
	result, err := a.QueryRows(ctx, config)
	if err != nil {
		return nil, err
	}
	return result.Active, nil
}

// QueryRows queries a SQL table or view and splits its rows by activation. The query and the row
// mapping are internal/datasource/query's, shared with the website playground.
func (a *sqlAdapter) QueryRows(ctx context.Context, config QueryConfig) (QueryResult, error) {
	plan := query.NewPlan(query.Mappings{
		Table:     config.Table,
		UID:       config.ValueMappings.UID,
		HostOrURL: config.ValueMappings.HostOrURL,
		Activate:  config.ValueMappings.Activate,
		Extra:     config.ExtraMappings,
	})

	statement := plan.SQL()
	if a.sourceType == SourceTypePostgreSQL || a.sourceType == SourceTypeSQLite {
		statement = plan.QuotedSQL(config.Schema)
	}
	rows, err := a.db.QueryContext(ctx, statement)
	if err != nil {
		return QueryResult{}, fmt.Errorf("failed to query nodes: %w", err)
	}
	defer func() {
		_ = rows.Close() // Best effort close
	}()

	var result QueryResult
	for rows.Next() {
		// NullString so a NULL column reads as "" instead of failing the scan.
		raw := make([]sql.NullString, len(plan.Columns()))
		dest := make([]any, len(raw))
		for i := range raw {
			dest[i] = &raw[i]
		}
		if err := rows.Scan(dest...); err != nil {
			return QueryResult{}, fmt.Errorf("failed to scan row: %w", err)
		}
		values := make([]*string, len(raw))
		for i := range raw {
			if raw[i].Valid {
				values[i] = &raw[i].String
			}
		}
		row := plan.Row(values)
		// Only active rows; HostOrURL is deprecated since v1.1.11 and no longer required.
		if isActive(row.Activate) {
			result.Active = append(result.Active, NodeRow{UID: row.UID, HostOrURL: row.HostOrURL, Activate: row.Activate, Extra: row.Extra})
		} else {
			result.InactiveUIDs = append(result.InactiveUIDs, row.UID)
		}
	}

	if err := rows.Err(); err != nil {
		return QueryResult{}, fmt.Errorf("error iterating rows: %w", err)
	}

	return result, nil
}

// Close closes the database connection
func (a *sqlAdapter) Close() error {
	if a.db != nil {
		return a.db.Close()
	}
	return nil
}

// Helper functions

func isActive(value string) bool {
	// One definition of "active" for the controller, the CLI and the website playground.
	return render.IsActive(value)
}
