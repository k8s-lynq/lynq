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

/** The tables a SQL script creates, by name. */
function createdTables(sql: string): string[] {
  return [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?[`"[]?(\w+)/gi)].map((m) => m[1]);
}

/** Copies every table of a SQLite file into a database, replacing tables of the same name. */
function copyTables(from: SqlJsDatabase, into: SqlJsDatabase) {
  try {
    const [r] = from.exec("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"); // throws when it is not SQLite
    for (const [name, create] of r?.values ?? []) {
      const table = String(name);
      into.exec(`DROP TABLE IF EXISTS ${quoteIdent(table)}`);
      into.exec(String(create));
      const [data] = from.exec(`SELECT * FROM ${quoteIdent(table)}`);
      if (!data) continue;
      const cols = data.columns.map(quoteIdent).join(', ');
      for (const row of data.values) {
        const values = row.map((v) =>
          v === null ? 'NULL' : typeof v === 'number' ? String(v) : v instanceof Uint8Array ? `X'${Array.from(v, (b) => b.toString(16).padStart(2, '0')).join('')}'` : `'${String(v).replace(/'/g, "''")}'`,
        );
        into.exec(`INSERT INTO ${quoteIdent(table)} (${cols}) VALUES (${values.join(', ')})`);
      }
    }
  } finally {
    from.close();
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
      // Work on a copy, so a file that fails to load leaves the database as it was.
      const next = new SQL.Database(db.export());
      try {
        if (typeof source === 'string') {
          // A table the script creates replaces the one of that name; the others stay.
          for (const t of createdTables(source)) next.exec(`DROP TABLE IF EXISTS ${quoteIdent(t)}`);
          next.exec(source);
        } else {
          copyTables(new SQL.Database(source), next);
        }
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
