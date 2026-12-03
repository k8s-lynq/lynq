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
  /** The database's tables, with their row counts, in name order. */
  tables(): { name: string; rows: number }[];
  /** Every row of a table, as strings (NULL as ''); none when it does not exist. */
  rows(table: string): Row[];
  /** The LynqHub's query, for the engine: JSON {"rows": [[value|null, ...]]} or {"error": "..."}. */
  query(sql: string): string;
  /** The database file, to keep the session in this browser. */
  save(): Uint8Array;
  /**
   * Loads a .sql text or a SQLite file into the database: each table it holds replaces the table
   * of the same name, and every other table stays. A file that fails to load changes nothing.
   */
  load(source: string | Uint8Array): void;
  /** A table as SQL — its CREATE TABLE and one INSERT — to load into MySQL or SQLite. */
  dump(table: string): string;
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

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** A database's tables, by lower-cased name (SQLite names are case-insensitive). */
function tableNames(d: SqlJsDatabase): Map<string, string> {
  const [r] = d.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
  return new Map((r?.values ?? []).map(([n]) => [String(n).toLowerCase(), String(n)]));
}

/**
 * Copies the tables of `from` that `into` does not have into `into`, with their rows, indexes and
 * triggers. Values travel as SQLite's own literals (quote()), so integers past 2^53, reals and
 * blobs arrive exactly; generated columns are left for SQLite to compute. A table that cannot be
 * recreated (a virtual table, say) is skipped rather than failing the load.
 */
function copyMissingTables(from: SqlJsDatabase, into: SqlJsDatabase) {
  const present = tableNames(into);
  const [r] = from.exec("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
  into.exec('BEGIN');
  try {
    for (const [name, create] of r?.values ?? []) {
      const table = String(name);
      if (present.has(table.toLowerCase())) continue;
      into.exec('SAVEPOINT copy_table');
      try {
        into.exec(String(create));
        const [info] = from.exec(`PRAGMA table_xinfo(${quoteIdent(table)})`);
        // hidden: 0 plain, 1 virtual-table hidden, 2/3 generated. Only plain columns take values.
        const cols = (info?.values ?? []).filter((c) => Number(c[6]) === 0).map((c) => quoteIdent(String(c[1])));
        if (cols.length) {
          const [data] = from.exec(`SELECT ${cols.map((c) => `quote(${c})`).join(" || ',' || ")} FROM ${quoteIdent(table)}`);
          for (const [literals] of data?.values ?? []) {
            into.exec(`INSERT INTO ${quoteIdent(table)} (${cols.join(', ')}) VALUES (${String(literals)})`);
          }
        }
        const [extra] = from.exec(
          `SELECT sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND sql IS NOT NULL AND tbl_name = '${table.replace(/'/g, "''")}'`,
        );
        for (const [sql] of extra?.values ?? []) into.exec(String(sql));
        into.exec('RELEASE copy_table');
      } catch {
        into.exec('ROLLBACK TO copy_table');
        into.exec('RELEASE copy_table');
      }
    }
    into.exec('COMMIT');
  } catch (e) {
    into.exec('ROLLBACK');
    throw e;
  }
}

/** Opens the table: from a saved session when there is one, else from rows.sql. */
export async function openSqlite(rowsSql: string, saved?: Uint8Array): Promise<SqliteTable> {
  const SQL = await loadSqlJs();
  const fresh = () => {
    const d = new SQL.Database();
    d.exec(rowsSql);
    return d;
  };
  let db: SqlJsDatabase;
  try {
    db = saved ? new SQL.Database(saved) : fresh();
    // Only that it is SQLite: a session that loaded a dataset holds that table, not rows.sql's.
    db.exec('SELECT name FROM sqlite_master LIMIT 1');
  } catch {
    db = fresh(); // a saved file that is not a SQLite database: start over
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
    tables() {
      const [r] = db.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
      return (r?.values ?? []).map(([name]) => {
        const n = String(name);
        const [c] = db.exec(`SELECT COUNT(*) FROM "${n.replace(/"/g, '""')}"`);
        return { name: n, rows: Number(c?.values[0]?.[0] ?? 0) };
      });
    },
    rows(name) {
      try {
        const [r] = db.exec(`SELECT * FROM ${name}`);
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
    load(source) {
      // Open the file as it is, exactly as before (every type, index and view of it), then bring
      // over the tables the session has and the file does not. The file's tables win; nothing
      // changes if it fails to load.
      const next = typeof source === 'string' ? new SQL.Database() : new SQL.Database(source);
      try {
        if (typeof source === 'string') next.exec(source);
        else next.exec('SELECT name FROM sqlite_master LIMIT 1'); // throws when it is not SQLite
        copyMissingTables(db, next);
      } catch (e) {
        next.close();
        throw e;
      }
      db.close();
      db = next;
    },
    dump(name) {
      const create = db.exec(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = '${name.replace(/'/g, "''")}'`)[0]?.values[0]?.[0];
      if (typeof create !== 'string') throw new Error(`no table ${name}`);
      const [r] = db.exec(`SELECT * FROM ${name}`);
      // Backslashes are doubled for MySQL, where they escape; the file is meant for a MySQL cluster.
      const lit = (v: string | number | Uint8Array | null) =>
        v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${(text(v) ?? '').replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
      const values = r ? r.values.map((row) => `  (${row.map(lit).join(', ')})`) : [];
      return [
        `${create};`,
        ...(values.length ? ['', `INSERT INTO ${name} (${r.columns.join(', ')}) VALUES`, `${values.join(',\n')};`] : []),
        '',
      ].join('\n');
    },
    reset() {
      db.close();
      db = fresh();
    },
  };
}
