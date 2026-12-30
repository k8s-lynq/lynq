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
	"strings"
	"sync"
	"time"

	"github.com/k8s-lynq/lynq/internal/datasource/query"
	"github.com/k8s-lynq/lynq/internal/render"
	"github.com/lib/pq"
	_ "modernc.org/sqlite"
)

func newPostgreSQLAdapter(config Config) (*sqlAdapter, error) {
	mode := config.SSLMode
	if mode == "" {
		mode = "verify-full"
	}
	endpoint := url.URL{Scheme: "postgres", Host: sqlAddress(config), User: url.UserPassword(config.Username, config.Password), Path: "/" + config.Database}
	options := url.Values{"sslmode": {mode}, "connect_timeout": {"5"}}
	endpoint.RawQuery = options.Encode()
	connector, err := pq.NewConnector(endpoint.String())
	if err != nil {
		return nil, fmt.Errorf("failed to open PostgreSQL connection: %w", err)
	}
	dialer := &postgresDialer{conns: make(map[*postgresConn]struct{})}
	connector.Dialer(dialer)
	return newSQLAdapter(sql.OpenDB(connector), SourceTypePostgreSQL, config, dialer.expire)
}

// cancelGrace is how long a PostgreSQL server gets to answer the cancel request that lib/pq sends
// when a query's context ends.
const cancelGrace = 2 * time.Second

// postgresDialer keeps track of the open connections so that expire can end their reads. When a
// context ends, lib/pq asks the server to cancel the query but keeps waiting for its answer. A
// server that no longer answers would hold the query, and the hub's worker, for good.
type postgresDialer struct {
	net.Dialer
	mu    sync.Mutex
	conns map[*postgresConn]struct{}
}

type postgresConn struct {
	net.Conn
	dialer *postgresDialer
}

func (d *postgresDialer) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	c, err := d.Dialer.DialContext(ctx, network, address)
	if err != nil {
		return nil, err
	}
	conn := &postgresConn{Conn: c, dialer: d}
	d.mu.Lock()
	d.conns[conn] = struct{}{}
	d.mu.Unlock()
	return conn, nil
}

// DialTimeout completes pq.Dialer. lib/pq uses DialContext when a dialer has it.
func (d *postgresDialer) DialTimeout(network, address string, timeout time.Duration) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	return d.DialContext(ctx, network, address)
}

func (d *postgresDialer) expire() {
	d.mu.Lock()
	defer d.mu.Unlock()
	for conn := range d.conns {
		_ = conn.SetDeadline(time.Now().Add(cancelGrace))
	}
}

func (c *postgresConn) Close() error {
	c.dialer.mu.Lock()
	delete(c.dialer.conns, c)
	c.dialer.mu.Unlock()
	return c.Conn.Close()
}

func sqlAddress(config Config) string {
	return net.JoinHostPort(strings.Trim(config.Host, "[]"), strconv.Itoa(int(config.Port)))
}

func newSQLiteAdapter(config Config) (*sqlAdapter, error) {
	file := url.URL{Scheme: "file", Path: config.Database, RawQuery: "mode=ro"}
	return openSQLAdapter("sqlite", SourceTypeSQLite, file.String(), config)
}

func openSQLAdapter(driver string, source SourceType, dsn string, config Config) (*sqlAdapter, error) {
	db, err := sql.Open(driver, dsn)
	if err != nil {
		return nil, fmt.Errorf("failed to open %s connection: %w", sourceNames[source], err)
	}
	return newSQLAdapter(db, source, config, func() {})
}

var sourceNames = map[SourceType]string{SourceTypeMySQL: "MySQL", SourceTypePostgreSQL: "PostgreSQL", SourceTypeSQLite: "SQLite"}

// newSQLAdapter pings db. expire is called when the context of a ping or a query ends first.
func newSQLAdapter(db *sql.DB, source SourceType, config Config, expire func()) (*sqlAdapter, error) {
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
	defer context.AfterFunc(ctx, expire)()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("failed to ping %s: %w", sourceNames[source], err)
	}
	return &sqlAdapter{db: db, sourceType: source, expire: expire}, nil
}

// Connection pool defaults, applied when Config leaves the corresponding field unset.
//
// Sized to what a hub actually uses — one connection — plus a little headroom. See
// resolvePoolSettings for why anything larger is only a ceiling, never an allocation.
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
// The defaults are sized to what a hub actually uses: exactly one connection. QueryRows runs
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
	expire     func()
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
	if a.expire != nil {
		defer context.AfterFunc(ctx, a.expire)()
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
			result.Active = append(result.Active, row)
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
