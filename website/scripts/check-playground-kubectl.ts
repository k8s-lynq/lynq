// npm run check:playground-kubectl. The simulated kubectl finds the objects it lists, and only those.
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { initialState, SimStore } from '../lib/sim/customers';

const column = { type: 'TEXT', boolean: false, primary: false, default: null };
const files = {
  'lynqhub.yaml': 'kind: LynqHub\nmetadata:\n  name: customers\n',
  'lynqform.yaml': 'kind: LynqForm\nmetadata:\n  name: web\nspec:\n  hubId: customers\n',
};
const sim = new SimStore(
  { table: 'customers', activeColumn: 'active', namespace: 'customers', hubName: 'customers', formName: 'web',
    columns: [{ ...column, name: 'id', primary: true }, { ...column, name: 'active', boolean: true }] },
  () => initialState([{ id: 'acme', active: '1' }], files, 0),
);
const objects = ['a', 'b'].map((name) => ({ id: name, kind: 'ConfigMap', name, namespace: 'customers', manifest: { kind: 'ConfigMap', metadata: { name } } }));
const kubectl = (command: string) => sim.kubectl(command.split(' ')).join('\n');

async function main() {
  await sim.sync(async () => ({ inactive: [], nodes: [{ name: 'acme-web', namespace: 'customers', uid: 'acme', form: 'web', objects }] }));

  for (const [kind, name] of [['lynqhub', 'customers'], ['lynqform', 'web'], ['lynqnode', 'acme-web']]) {
    assert.match(kubectl(`get ${kind} ${name}`), new RegExp(`^NAME.*\n${name} `), `get ${kind}`);
    assert.match(kubectl(`describe ${kind} ${name}`), new RegExp(`^Name: +${name}\n`), `describe ${kind}`);
    for (const command of [`get ${kind} nope`, `get ${kind} nope -o yaml`, `get ${kind} nope -o name`, `describe ${kind} nope`]) {
      assert.equal(kubectl(command), `Error from server (NotFound): ${kind}s.operator.lynq.sh "nope" not found`, command);
    }
  }
  assert.equal(kubectl('get lynqhub customers -o yaml'), `# lynqhub.yaml as applied.\n${files['lynqhub.yaml'].trimEnd()}`);
  assert.equal(kubectl('get lynqform web -o yaml'), `# lynqform.yaml as applied.\n${files['lynqform.yaml'].trimEnd()}`);
  assert.match(kubectl('get lynqnode acme-web -o yaml'), /^error: .*kubectl describe lynqnode acme-web$/);

  // Without a name: every object of the kind.
  assert.deepEqual(kubectl('describe configmap').match(/^# ConfigMap \w+/gm), ['# ConfigMap a', '# ConfigMap b']);
  assert.equal(kubectl('describe secret'), 'No resources found in customers namespace.');
  assert.deepEqual(parse(kubectl('get configmap -o yaml')), { apiVersion: 'v1', items: objects.map((o) => o.manifest), kind: 'List' });
  assert.deepEqual(parse(kubectl('get secret -o yaml')), { apiVersion: 'v1', items: [], kind: 'List' });
  assert.equal(kubectl('get lynqform -o yaml'), kubectl('get lynqform web -o yaml'));
  assert.match(kubectl('get lynqnode -o yaml'), /^error: .*kubectl describe lynqnodes$/);

  // A flag it does not support is not a resource name, and one group or plural finds the same objects.
  for (const command of ['get lynqnodes -w', 'get configmap -l app=a', 'describe configmap a --show-events=false', 'get configmap a -o json']) {
    assert.match(kubectl(command), /^error: this playground does not support /, command);
  }
  assert.equal(kubectl('get configmap a --output=yaml'), kubectl('get configmap a -o yaml'));
  assert.match(kubectl('get configmap a b'), /^error: .*one name/);
  assert.equal(kubectl('get deployment.apps nope'), 'Error from server (NotFound): deployments.apps "nope" not found');

  // `get all`, and a list of kinds, print only what exists.
  const workload = (kind: string) => ({ id: kind, kind, name: 'acme', namespace: 'customers', manifest: { kind, metadata: { name: 'acme' } } });
  await sim.sync(async () => ({ inactive: [], nodes: [{ name: 'acme-web', namespace: 'customers', uid: 'acme', form: 'web', objects: [...objects, ...['Deployment', 'Service', 'Application'].map(workload)] }] }));
  assert.deepEqual(kubectl('get all').match(/^\S+\/acme/gm), ['service/acme', 'deployment.apps/acme']);
  assert.match(kubectl('get secrets,configmaps'), /^NAME .*\nconfigmap\/a /);
  assert.equal(kubectl('get secrets,jobs'), 'No resources found in customers namespace.');
  for (const kind of ['application', 'applications', 'applications.argoproj.io']) assert.match(kubectl(`get ${kind}`), /^NAME.*\nacme /, kind);

  // The condition reasons are the operator's.
  assert.match(kubectl('describe lynqhub customers'), /Status: True  Reason: DatabaseConnected/);
  await sim.sync(async () => ({ inactive: [], nodes: [], error: 'no such table: customers' }));
  assert.match(kubectl('get lynqhub'), / DatabaseConnectionFailed /);
  assert.match(kubectl('describe lynqhub customers'), /Status: False  Reason: DatabaseConnectionFailed  Message: no such table/);
  await sim.sync(async () => ({ inactive: [], nodes: [{ name: 'acme-web', namespace: 'customers', uid: 'acme', form: 'web', objects: [{ ...objects[0], error: 'no key "tier"' }] }] }));
  assert.match(kubectl('get lynqnode acme-web'), / ResourcesFailed /);
  assert.match(kubectl('get lynqform web'), / False /);

  // The SQL without SQLite (the landing hero): one quoted value is a literal, an expression is not.
  const update = (id: string) => sim.sql(`UPDATE customers SET active = 1 WHERE id = ${id};`).lines.join('\n');
  for (const id of ["'acme' OR id = 'gamma'", '"acme" OR id = "gamma"']) assert.match(update(id), /^ERROR 1064/, id);
  for (const id of ["'acme'", '"acme"', "'o''brien'"]) assert.match(update(id), /^Query OK/, id);
  console.log('Playground kubectl passed.');
}
void main();
