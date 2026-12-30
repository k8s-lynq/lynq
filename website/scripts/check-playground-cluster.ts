// npm run check:playground-cluster. Like the operator, the browser cluster keeps what a LynqNode
// applied while its template fails to render, and removes it only with the LynqNode.
import assert from 'node:assert/strict';
import type { RenderedNode, RenderedObject } from '../lib/lynq-engine';
import { inspectCustomerPlan, type ObservedWorkloads } from '../lib/sim/customer-workloads';
import { CustomerCluster } from '../lib/sim/webernetes';

const metadata = { name: 'acme-web', namespace: 'customers' };
const labels = { app: 'acme-web' };
const app: RenderedObject = { id: 'app', kind: 'Deployment', ...metadata, manifest: {
  apiVersion: 'apps/v1', kind: 'Deployment', metadata,
  spec: { replicas: 1, selector: { matchLabels: labels }, template: { metadata: { labels }, spec: { containers: [{ name: 'web', image: 'nginx:1.27', ports: [{ containerPort: 80 }] }] } } },
} };
const config = (plan: string): RenderedObject => ({ id: 'config', kind: 'ConfigMap', name: 'acme-config', namespace: 'customers',
  manifest: { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'acme-config', namespace: 'customers' }, data: { plan } } });
const node = (...objects: RenderedObject[]): RenderedNode => ({ name: 'acme-web', namespace: 'customers', uid: 'acme', form: 'web', objects });
const targets = (...nodes: RenderedNode[]) => nodes.flatMap((each) => inspectCustomerPlan(each).target ?? []);
const broken = { id: 'app', kind: 'Deployment', name: 'acme-web', namespace: '', error: 'map has no entry for key "tier"' };

async function main() {
  let seen: ObservedWorkloads | undefined;
  const cluster = new CustomerCluster((observed) => { seen = observed; });
  const until = async (what: string, done: () => boolean | undefined) => {
    for (const end = Date.now() + 15_000; !done();) {
      assert.ok(Date.now() < end, `timed out: ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  const settled = (plan: string) => () => seen?.topology.configMaps?.[0]?.manifest.data?.plan === plan && seen.lifecycle?.['acme-web']?.stage === 'observing';
  await cluster.start();
  cluster.setDesired(targets(node(config('pro'), app)));
  await until('the app runs', () => seen?.deployments[0]?.ready === 1);
  await until('the first revision settles', settled('pro'));
  const pod = seen?.pods[0].name;

  // One resource fails: the other one is still updated.
  cluster.setDesired(targets(node(config('basic'), broken)), ['acme-web']);
  await until('the ConfigMap changes', settled('basic'));
  assert.deepEqual(seen?.pods.map(({ name }) => name), [pod]);

  // Every resource fails.
  cluster.setDesired(targets(node(broken)), ['acme-web']);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.deepEqual(seen?.pods.map(({ name }) => name), [pod]);
  assert.equal(seen?.topology.configMaps?.length, 1);

  // The row goes away.
  cluster.setDesired([]);
  await until('the app is removed', () => !seen?.deployments.length && !seen?.pods.length && !seen?.topology.configMaps?.length);
  await cluster.close();
  console.log('Playground cluster passed.');
}
void main().catch((error) => { console.error(error); process.exit(1); });
