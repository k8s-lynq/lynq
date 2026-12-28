/**
 * The Playground's table: SQLite compiled to WebAssembly (sql.js, served from /sqlite/), in this
 * tab's memory. It starts from the example's own rows.sql, runs what the visitor types, and
 * answers the LynqHub's query — the statement Lynq's MySQL adapter builds
 * (internal/datasource/query), passed in by the engine's lynqSync. SQLite, not MySQL: the
 * statements Lynq and the example use are valid in both.
 */
import type { Row } from './customers';

type Binding = string | number | Uint8Array | null;
type SqlValue = Binding | bigint;

interface SqlJsResult {
  columns: string[];
  values: SqlValue[][];
}
interface SqlJsDatabase {
  exec(sql: string, bindings?: Binding[], options?: { useBigInt: boolean }): SqlJsResult[];
  getRowsModified(): number;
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

export const gridStorage = ['text', 'integer', 'real', 'blob', 'null'] as const;
export type GridStorage = (typeof gridStorage)[number];
export type GridCell = { storage: GridStorage; value: string };
export type GridColumn = { name: string; type: string; notNull: boolean; generated: boolean; primary: number };
export type GridEntry = { name: string; kind: string; withoutRowid: boolean };
type RowIdentity = { column: string; cell: GridCell }[];
export type GridRecord = { key: string; identity?: RowIdentity; cells: GridCell[] };
export type InspectedTable = {
  columns: GridColumn[];
  records: GridRecord[];
  version: number;
  readOnly?: string;
};
export type GridMutation = { table: string; version: number } & (
  | { kind: 'update'; row: GridRecord; column: string; value: GridCell }
  | { kind: 'delete'; row: GridRecord }
  | { kind: 'insert'; values: { column: string; value: GridCell }[] }
);
export type GridResult = SqlOutput & { statement?: string; error?: string };

export interface SqliteTable {
  /** Runs what the visitor typed and prints it the way a SQL client does. */
  exec(statements: string): SqlOutput;
  /** The database's tables, with their row counts, in name order. */
  tables(): { name: string; rows: number | null }[];
  /** Every row of a table, as strings (NULL as ''); none when it does not exist. */
  rows(table: string): Row[];
  catalog(): GridEntry[];
  inspect(table: string): InspectedTable | undefined;
  mutate(mutation: GridMutation): GridResult;
  /** The LynqHub's query, for the engine: JSON {"rows": [[value|null, ...]]} or {"error": "..."}. */
  query(sql: string): string;
  /** The database file, to keep the session in this browser. */
  save(): Uint8Array;
  version(): string;
  /** Strictly validates an exact case snapshot in isolation before replacing the current DB. */
  replace(snapshot: Uint8Array): void;
  /**
   * Loads a .sql text or a SQLite file into the database: each table it holds replaces the table
   * of the same name, and every other table stays. A file that fails to load changes nothing.
   */
  load(source: string | Uint8Array): void;
  /** A table as SQL — its CREATE TABLE and one INSERT — to load into MySQL or SQLite. */
  dump(table: string): string;
  /** Back to rows.sql. */
  reset(): void;
  close(): void;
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
      // sql.js keeps its first, failed start: a retry needs the script again.
      window.initSqlJs = undefined;
      sqlJs = null;
      throw e;
    });
  return sqlJs;
}

const backtick = (name: string) => `\`${name.replaceAll('`', '``')}\``;
/** A name as a visitor would type it: bare, and quoted only when SQLite would not read it otherwise. */
const typed = (name: string) =>
  /^[a-z_]\w*$/i.test(name) && !/^(?:check|column|constraint|default|from|group|index|limit|order|primary|references|select|set|table|to|transaction|unique|values|when|where)$/i.test(name) ? name : backtick(name);

/** The statements the topology's clicks type into the terminal. */
export const selectStatement = (table: string) => `SELECT * FROM ${typed(table)};`;
export const switchStatement = (m: { table: string; uid: string; activate: string }, id: string, on: boolean) =>
  `UPDATE ${typed(m.table)} SET ${typed(m.activate)} = ${on ? 'TRUE' : 'FALSE'} WHERE ${typed(m.uid)} = '${id.replaceAll("'", "''")}';`;

const text = (v: SqlValue) => (v === null ? null : v instanceof Uint8Array ? `<${v.length} bytes>` : String(v));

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

function gridBinding({ storage, value }: GridCell): { sql: string; parameter: Binding; literal: string } {
  if (storage === 'null') return { sql: '?', parameter: null, literal: 'NULL' };
  if (storage === 'integer') {
    if (!/^[+-]?\d+$/.test(value) || BigInt(value) < -(2n ** 63n) || BigInt(value) > 2n ** 63n - 1n) {
      throw new Error('Enter a signed 64-bit integer.');
    }
    return { sql: 'CAST(? AS INTEGER)', parameter: value, literal: BigInt(value).toString() };
  }
  if (storage === 'real') {
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(Number(value))) {
      throw new Error('Enter a finite real number.');
    }
    return { sql: 'CAST(? AS REAL)', parameter: value, literal: `CAST('${value}' AS REAL)` };
  }
  if (storage === 'blob') {
    if (!/^(?:[\da-f]{2})*$/i.test(value)) throw new Error('Enter hexadecimal pairs for the BLOB.');
    const parameter = Uint8Array.from(value.match(/../g) ?? [], (pair) => parseInt(pair, 16));
    return { sql: '?', parameter, literal: `X'${value}'` };
  }
  const literal = value.includes('\0') ? `CAST(X'${Array.from(new TextEncoder().encode(value), (byte) => byte.toString(16).padStart(2, '0')).join('')}' AS TEXT)` :
    `'${value.replaceAll("'", "''")}'`;
  return { sql: '?', parameter: value, literal };
}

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
export async function openSqlite(rowsSql: string, saved?: Uint8Array, savedCase = false): Promise<SqliteTable> {
  const SQL = await loadSqlJs();
  const fresh = () => {
    const d = new SQL.Database();
    d.exec(rowsSql);
    return d;
  };
  let db: SqlJsDatabase;
  let caseImage: Uint8Array | undefined;
  try {
    db = saved ? new SQL.Database(saved) : fresh();
    // Only that it is SQLite: a session that loaded a dataset holds that table, not rows.sql's.
    db.exec('SELECT name FROM sqlite_master LIMIT 1');
    if (savedCase) caseImage = saved;
  } catch {
    db = fresh(); // a saved file that is not a SQLite database: start over
  }
  const changes = () => Number(db.exec('SELECT total_changes()')[0].values[0][0]);
  const schemaVersion = () => db.exec('PRAGMA main.schema_version')[0].values[0][0];

  let gridVersion = 0;
  const inspections = new Map<string, InspectedTable>();
  function invalidateGrid() {
    gridVersion++;
    inspections.clear();
  }
  const catalog = (): GridEntry[] => (db.exec('PRAGMA main.table_list')[0]?.values ?? [])
    .filter(([, name, kind]) => !String(name).startsWith('sqlite_') && kind !== 'shadow')
    .map(([, name, kind, , withoutRowid]) => ({ name: String(name), kind: String(kind), withoutRowid: withoutRowid === 1 }))
    .sort((a, b) => a.name.localeCompare(b.name));

  function inspect(name: string): InspectedTable | undefined {
    const cached = inspections.get(name);
    if (cached) return cached;
    const entry = catalog().find((item) => item.name === name);
    if (!entry) return;
    const info = db.exec(`PRAGMA main.table_xinfo(${quoteIdent(name)})`)[0];
    const columns = (info?.values ?? []).filter((column) => Number(column[6]) !== 1).map((column) => ({
      name: String(column[1]), type: String(column[2]), primary: Number(column[5]),
      generated: Number(column[6]) !== 0, notNull: column[3] === 1,
    }));
    const readOnly = entry.kind === 'view' ? 'This view is derived. Edit its source table.' :
      entry.kind !== 'table' ? 'This virtual table uses a custom storage module. Use SQL to edit it.' : undefined;
    const primary = columns.filter((column) => column.primary > 0).sort((a, b) => a.primary - b.primary);
    const rowid = !readOnly && !entry.withoutRowid ? ['rowid', '_rowid_', 'oid'].find((alias) =>
      !columns.some(({ name }) => name.toLowerCase() === alias)) : undefined;
    // Reading numbers as strings on the SQLite side preserves integers past the JS safe range.
    // Include storage classes since declarations in ordinary SQLite tables are only affinities.
    const names = [...columns.map((column) => column.name), ...(rowid ? [rowid] : [])];
    const expressions = names.flatMap((name) => {
      const col = `data.${quoteIdent(name)}`;
      return [`typeof(${col})`, `CASE typeof(${col}) WHEN 'real' THEN printf('%!.26g', ${col}) WHEN 'blob' THEN hex(${col}) ELSE CAST(${col} AS TEXT) END`];
    });
    const data = db.exec(`SELECT ${expressions.join(', ')} FROM main.${quoteIdent(name)} AS data`)[0];
    const records = (data?.values ?? []).map((values, index) => {
      const cells = columns.map((_, i) => ({ storage: values[i * 2] as GridStorage, value: String(values[i * 2 + 1] ?? '') }));
      const pk = primary.map((column) => ({ column: column.name, cell: cells[columns.indexOf(column)] }));
      const identity = readOnly ? undefined : pk.length && pk.every(({ cell }) => cell.storage !== 'null') ? pk :
        rowid ? [{ column: rowid, cell: { storage: 'integer' as const, value: String(values[columns.length * 2 + 1]) } }] : undefined;
      return { key: identity ? JSON.stringify(identity) : `row:${index}`, identity, cells };
    });
    const table = { columns, records, version: gridVersion, readOnly };
    inspections.set(name, table);
    return table;
  }

  return {
    exec(statements) {
      const before = changes();
      const schemaBefore = schemaVersion();
      // A successful statement earlier in a multi-command submission can survive a later error.
      // Explicit rollbacks also change observable state without incrementing total_changes().
      const transactionChange = /(?:^|;)\s*(?:rollback|commit|end)\b/i.test(statements);
      const finish = () => {
        const wrote = changes() > before || schemaVersion() !== schemaBefore || transactionChange;
        if (wrote) invalidateGrid();
        return wrote;
      };
      try {
        const results = db.exec(statements, undefined, { useBigInt: true });
        const count = changes() - before;
        const lines = results.length
          ? results.flatMap((r, i) => [...(i ? [''] : []), ...grid(r)])
          : [`Query OK, ${count} row${count === 1 ? '' : 's'} affected`];
        return { lines, wrote: finish() };
      } catch (e) {
        const wrote = finish();
        // A constraint or trigger can abort an open transaction without adding to total_changes.
        if (!wrote) invalidateGrid();
        return { lines: [`ERROR (SQLite): ${e instanceof Error ? e.message : String(e)}`], wrote };
      }
    },
    tables() {
      const [r] = db.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
      return (r?.values ?? []).map(([name]) => {
        const n = String(name);
        try {
          const [c] = db.exec(`SELECT COUNT(*) FROM main.${quoteIdent(n)}`);
          return { name: n, rows: Number(c?.values[0]?.[0] ?? 0) };
        } catch {
          return { name: n, rows: null };
        }
      });
    },
    rows(name) {
      try {
        const [r] = db.exec(`SELECT * FROM main.${quoteIdent(name)}`, undefined, { useBigInt: true });
        if (!r) return [];
        return r.values.map((v) => Object.fromEntries(r.columns.map((c, i) => [c, text(v[i]) ?? ''])));
      } catch {
        return []; // the visitor dropped or renamed the table; the hub's query will say so
      }
    },
    catalog,
    inspect,
    mutate(mutation) {
      let statement: string | undefined;
      let transactionRolledBack = false;
      try {
        const table = inspect(mutation.table);
        if (!table) throw new Error('This table no longer exists.');
        if (table.readOnly) throw new Error(table.readOnly);
        if (mutation.version !== table.version) throw new Error('The database changed. Reopen this editor to use the current values.');
        const fields = mutation.kind === 'insert' ? mutation.values :
          mutation.kind === 'update' ? [{ column: mutation.column, value: mutation.value }] : [];
        const bound = fields.map(({ column, value }) => {
          if (!table.columns.some((field) => field.name === column && !field.generated)) {
            throw new Error(`"${column}" is not a writable column.`);
          }
          return gridBinding(value);
        });
        const source = `main.${quoteIdent(mutation.table)}`;
        let sql: string;
        let bindings = bound.map(({ parameter }) => parameter);
        if (mutation.kind === 'insert') {
          const names = fields.map(({ column }) => quoteIdent(column));
          sql = names.length ? `INSERT INTO ${source} (${names.join(', ')}) VALUES (${bound.map((cell) => cell.sql).join(', ')})` :
            `INSERT INTO ${source} DEFAULT VALUES`;
          statement = names.length ? `INSERT INTO ${source} (${names.join(', ')}) VALUES (${bound.map((cell) => cell.literal).join(', ')})` : sql;
        } else {
          const current = table.records.find((row) => row.key === mutation.row.key);
          if (!current?.identity) throw new Error('This row no longer has a stable writable key.');
          const keys = current.identity.map(({ column, cell }) => {
            const name = quoteIdent(column);
            const binding = gridBinding(cell);
            const comparison = `typeof(${name}) = '${cell.storage}' AND ${name} COLLATE BINARY IS`;
            return { sql: `${comparison} ${binding.sql}`, literal: `${comparison} ${binding.literal}`, parameter: binding.parameter };
          });
          const target = mutation.kind === 'update' ? `UPDATE ${source} SET ${quoteIdent(mutation.column)} =` : `DELETE FROM ${source}`;
          sql = `${target}${bound.length ? ' ' + bound[0].sql : ''} WHERE ${keys.map((key) => key.sql).join(' AND ')}`;
          statement = `${target}${bound.length ? ' ' + bound[0].literal : ''} WHERE ${keys.map((key) => key.literal).join(' AND ')}`;
          bindings = [...bindings, ...keys.map(({ parameter }) => parameter)];
        }
        db.exec('SAVEPOINT lynq_grid_write');
        try {
          db.exec(sql, bindings);
          if (db.getRowsModified() !== 1) throw new Error('SQLite did not change exactly one row.');
          db.exec('RELEASE lynq_grid_write');
        } catch (error) {
          // RAISE(ROLLBACK) and OR ROLLBACK constraints may have already ended the transaction.
          try { db.exec('ROLLBACK TO lynq_grid_write; RELEASE lynq_grid_write'); }
          catch { transactionRolledBack = true; invalidateGrid(); }
          throw error;
        }
        invalidateGrid();
        return { lines: ['Query OK, 1 row affected'], wrote: true, statement: `${statement};` };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { lines: [`ERROR (SQLite): ${message}`], wrote: transactionRolledBack, error: message, statement };
      }
    },
    query(sql) {
      try {
        const [r] = db.exec(sql, undefined, { useBigInt: true });
        return JSON.stringify({ rows: r ? r.values.map((v) => v.map(text)) : [] });
      } catch (e) {
        return JSON.stringify({ error: e instanceof Error ? e.message : String(e) });
      }
    },
    save() {
      const image = db.export();
      const original = caseImage;
      if (original?.length === image.length) {
        const same = image.every((byte, i) => i >= 24 && i < 28 || i >= 92 && i < 96 || byte === original[i]);
        // SQL.js can normalize SQLite's change counter and version-valid-for
        // fields when opening a standalone image. Keep the original bytes
        // when the rest of the file, including user header values, is identical.
        if (same) return original.slice();
      }
      // After a real change, the current engine image is the source of truth.
      caseImage = undefined;
      return image;
    },
    version: () => String(db.exec('SELECT sqlite_version()')[0].values[0][0]),
    replace(snapshot) {
      let next: SqlJsDatabase | undefined;
      try {
        const header = new DataView(snapshot.buffer, snapshot.byteOffset, snapshot.byteLength);
        const size = header.getUint16(16);
        const pageSize = size === 1 ? 65_536 : size;
        if (pageSize < 512 || pageSize > 65_536 || (pageSize & (pageSize - 1)) !== 0 || snapshot.length % pageSize !== 0) {
          throw new Error('The SQLite file is truncated or has an invalid page size.');
        }
        const pages = header.getUint32(28);
        if (pages && header.getUint32(24) === header.getUint32(92) && pages * pageSize !== snapshot.length) {
          throw new Error('The SQLite file length does not match its page count.');
        }
        next = new SQL.Database(snapshot);
        const check = next.exec('PRAGMA main.integrity_check(1)')[0]?.values;
        if (check?.length !== 1 || check[0][0] !== 'ok') throw new Error('SQLite integrity check failed.');
      } catch (error) {
        next?.close();
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Could not open the case database. ${message}`);
      }
      db.close();
      db = next;
      caseImage = snapshot;
      invalidateGrid();
    },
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
      caseImage = undefined;
      invalidateGrid();
    },
    dump(name) {
      const create = db.exec(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = '${name.replace(/'/g, "''")}'`)[0]?.values[0]?.[0];
      if (typeof create !== 'string') throw new Error(`no table ${name}`);
      // hidden = 0: a generated column takes no value. Backticks quote a name in MySQL and SQLite.
      const columns = (db.exec(`PRAGMA main.table_xinfo(${quoteIdent(name)})`)[0]?.values ?? []).filter((c) => Number(c[6]) === 0).map((c) => String(c[1]));
      const [r] = columns.length ? db.exec(`SELECT ${columns.map(quoteIdent).join(', ')} FROM main.${quoteIdent(name)}`, undefined, { useBigInt: true }) : [];
      // Backslashes are doubled for MySQL, where they escape; the file is meant for a MySQL cluster.
      const lit = (v: SqlValue) =>
        v === null ? 'NULL' : typeof v === 'number' || typeof v === 'bigint' ? String(v)
        : v instanceof Uint8Array ? `X'${Array.from(v, (byte) => byte.toString(16).padStart(2, '0')).join('')}'`
        : `'${v.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
      const values = r ? r.values.map((row) => `  (${row.map(lit).join(', ')})`) : [];
      return [
        `${create};`,
        ...(values.length ? ['', `INSERT INTO ${backtick(name)} (${columns.map(backtick).join(', ')}) VALUES`, `${values.join(',\n')};`] : []),
        '',
      ].join('\n');
    },
    reset() {
      db.close();
      db = fresh();
      caseImage = undefined;
      invalidateGrid();
    },
    close: () => db.close(),
  };
}
