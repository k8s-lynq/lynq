// The SQL the Playground writes for the visitor runs, whatever the names and values: the statements
// the topology's clicks type, and the rows.sql download, which gives the same table when loaded.
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { openSqlite, selectStatement, switchStatement } from '../lib/sim/sqlite.ts';

const SQL = await initSqlJs();
globalThis.window = { initSqlJs: () => Promise.resolve(SQL) };

// Plain names stay bare, as a visitor would type them.
const plain = { table: 'customers', uid: 'customer_id', activate: 'active' };
assert.equal(selectStatement('customers'), 'SELECT * FROM customers;');
assert.equal(switchStatement(plain, 'acme', true), "UPDATE customers SET active = TRUE WHERE customer_id = 'acme';");

const mapping = { table: 'order', uid: 'customer id', activate: 'is`on' };
const create = 'CREATE TABLE `order` (`customer id` TEXT PRIMARY KEY, `is``on` BOOLEAN, logo BLOB, big BIGINT, host TEXT GENERATED ALWAYS AS (`customer id` || \'.example.com\'))';
const table = await openSqlite(`${create};
INSERT INTO \`order\` VALUES ('o''brien', 0, X'00ff27', 9007199254740993), ('beta', 0, NULL, 1);`);
const run = (sql) => {
  const { lines } = table.exec(sql);
  assert.ok(!lines[0].startsWith('ERROR'), `${sql}\n${lines[0]}`);
  return lines;
};
assert.ok(run(selectStatement(mapping.table)).join('\n').includes("o'brien"));
assert.deepEqual(run(switchStatement(mapping, "o'brien", true)), ['Query OK, 1 row affected']);
assert.deepEqual(table.rows('order').map((r) => r['is`on']), ['1', '0']);

const loaded = await openSqlite(table.dump('order'));
assert.deepEqual(loaded.inspect('order').records, table.inspect('order').records);
console.log('Playground SQL passed.');
