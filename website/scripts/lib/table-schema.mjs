// Read the project's authored CREATE TABLE snippets, which declare one column per line.
export function readTableSchema(sql, source) {
  const table = /^CREATE TABLE (\w+)\s*\(\s*\n([\s\S]*?)^\);/im.exec(sql);
  if (!table) throw new Error(`${source}: no CREATE TABLE`);
  const columns = table[2].split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('--'))
    .map((line) => {
      const definition = line.split(/\s+--/)[0].trim().replace(/,$/, '');
      const column = /^(\w+)\s+(\w+(?:\([^)]*\))?)(?:\s|$)/.exec(definition);
      if (!column || /^(?:PRIMARY|FOREIGN|UNIQUE|KEY|CONSTRAINT|CHECK)$/i.test(column[1])) {
        throw new Error(`${source}: expected a column definition, got ${definition}`);
      }
      const [, name, type] = column;
      const def = /\bDEFAULT\s+('([^']*)'|\S+)/i.exec(definition);
      const boolean = /^BOOLEAN$/i.test(type);
      const value = def ? (def[2] ?? def[1]) : null;
      return {
        name, type, boolean,
        primary: /\bPRIMARY\s+KEY\b/i.test(definition),
        default: boolean && /^(TRUE|FALSE)$/i.test(value ?? '') ? (/^TRUE$/i.test(value) ? '1' : '0') : value,
      };
    });
  if (!columns.length) throw new Error(`${source}: ${table[1]} has no columns`);
  return { table: table[1], columns };
}
