/**
 * The Playground's table: SQLite compiled to WebAssembly (sql.js, served from /sqlite/), in this
 * tab's memory. It starts from the example's own rows.sql, runs what the visitor types, and
 * answers the LynqHub's query — the statement Lynq's MySQL adapter builds
 * (internal/datasource/query), passed in by the engine's lynqSync. SQLite, not MySQL: the
 * statements Lynq and the example use are valid in both.
 */
import type { Row } from './customers';

interface SqlJsResult {
  columns: string[];
  values: (string | number | Uint8Array | null)[][];
}
interface SqlJsDatabase {
  exec(sql: string): SqlJsResult[];
  export(): Uint8Array;
  close(): void;
}
interface SqlJs {
  Database: new (data?: Uint8Array) => SqlJsDatabase;
}
declare global {
  interface Window {
    initSqlJs?: (config: { locateFile: (file: string) => string }) => Promise<SqlJs>;
  }
}

export interface SqlOutput {
  lines: string[];
  /** The statement changed the table, so the hub has something to pick up on its next sync. */
  wrote: boolean;
}

export interface SqliteTable {
  /** Runs what the visitor typed and prints it the way a SQL client does. */
  exec(statements: string): SqlOutput;
  /** Every row of the hub's table, as strings (NULL as ''). */
  rows(): Row[];
  /** The LynqHub's query, for the engine: JSON {"rows": [[value|null, ...]]} or {"error": "..."}. */
  query(sql: string): string;
  /** The database file, to keep the session in this browser. */
  save(): Uint8Array;
  /** Back to rows.sql. */
  reset(): void;
}

let sqlJs: Promise<SqlJs> | null = null;
function loadSqlJs(): Promise<SqlJs> {
  sqlJs ??= new Promise<void>((resolve, reject) => {
    if (window.initSqlJs) return resolve();
    const s = document.createElement('script');
    s.src = '/sqlite/sql-wasm.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('could not load SQLite'));
    document.head.appendChild(s);
  })
    .then(() => window.initSqlJs!({ locateFile: (f) => `/sqlite/${f}` }))
    .catch((e: unknown) => {
      sqlJs = null;
      throw e;
    });
  return sqlJs;
}

const text = (v: string | number | Uint8Array | null) => (v === null ? null : v instanceof Uint8Array ? `<${v.length} bytes>` : String(v));

function grid(r: SqlJsResult): string[] {
  if (r.values.length === 0) return ['Empty set'];
  const cells = r.values.map((row) => row.map((v) => text(v) ?? 'NULL'));
  const w = r.columns.map((c, i) => Math.max(c.length, ...cells.map((row) => row[i].length)));
  const sep = '+' + w.map((n) => '-'.repeat(n + 2)).join('+') + '+';
  const line = (vals: string[]) => '| ' + vals.map((v, i) => v.padEnd(w[i])).join(' | ') + ' |';
  const n = r.values.length;
  return [sep, line(r.columns), sep, ...cells.map(line), sep, `${n} row${n === 1 ? '' : 's'} in set`];
}

/** Opens the table: from a saved session when there is one, else from rows.sql. */
export async function openSqlite(rowsSql: string, table: string, saved?: Uint8Array): Promise<SqliteTable> {
  const SQL = await loadSqlJs();
  const fresh = () => {
    const d = new SQL.Database();
    d.exec(rowsSql);
    return d;
  };
  let db: SqlJsDatabase;
  try {
    db = saved ? new SQL.Database(saved) : fresh();
    db.exec(`SELECT 1 FROM ${table} LIMIT 1`);
  } catch {
    db = fresh(); // a saved file that is not a usable database: start over
  }
  const changes = () => Number(db.exec('SELECT total_changes()')[0].values[0][0]);

  return {
    exec(statements) {
      const before = changes();
      try {
        const results = db.exec(statements);
        const after = changes();
        const ddl = /^\s*(create|drop|alter)\b/im.test(statements);
        const lines = results.length
          ? results.flatMap((r, i) => [...(i ? [''] : []), ...grid(r)])
          : [`Query OK, ${after - before} row${after - before === 1 ? '' : 's'} affected`];
        return { lines, wrote: after > before || ddl };
      } catch (e) {
        return { lines: [`ERROR (SQLite): ${e instanceof Error ? e.message : String(e)}`], wrote: false };
      }
    },
    rows() {
      try {
        const [r] = db.exec(`SELECT * FROM ${table}`);
        if (!r) return [];
        return r.values.map((v) => Object.fromEntries(r.columns.map((c, i) => [c, text(v[i]) ?? ''])));
      } catch {
        return []; // the visitor dropped or renamed the table; the hub's query will say so
      }
    },
    query(sql) {
      try {
        const [r] = db.exec(sql);
        return JSON.stringify({ rows: r ? r.values.map((v) => v.map(text)) : [] });
      } catch (e) {
        return JSON.stringify({ error: e instanceof Error ? e.message : String(e) });
      }
    },
    save: () => db.export(),
    reset() {
      db.close();
      db = fresh();
    },
  };
}
