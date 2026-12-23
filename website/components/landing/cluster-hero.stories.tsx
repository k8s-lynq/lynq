import { useEffect, useRef, useState } from 'react';
import type { RenderedNode } from '@/lib/lynq-engine';
import type { DemoDatasource, Row } from '@/lib/sim/customers';
import { ClusterHero } from './cluster-hero';
import type { ClusterHeroHandle } from './cluster-hero-state';

export default {
  title: 'Landing/Cluster hero',
  component: ClusterHero,
};

const schema = {
  table: 'customers',
  namespace: 'customers',
  hubName: 'customers',
  formName: 'web',
  activeColumn: 'active',
  columns: ['id', 'active', 'plan'].map((name) => ({ name, type: 'VARCHAR', primary: name === 'id', boolean: name === 'active', default: null })),
};
const node = ({ id, plan }: Row): RenderedNode => ({
  name: `${id}-web`,
  uid: id,
  namespace: 'customers',
  form: 'web',
  objects: [
    { id: 'app', name: `${id}-web`, namespace: 'customers', kind: 'Deployment', manifest: { spec: { template: { plan } } } },
    { id: 'svc', name: `${id}-web`, namespace: 'customers', kind: 'Service', manifest: {} },
  ],
});
const seed: Row[] = [{ id: 'acme', active: '1', plan: 'pro' }, { id: 'beta', active: '0', plan: 'basic' }];

function Picture({ rows = seed }: { rows?: Row[] }) {
  const [datasource, select] = useState<DemoDatasource>('mysql');
  const ref = useRef<ClusterHeroHandle>(null);
  useEffect(() => {
    ref.current?.receive({ type: 'database-write', rows });
    ref.current?.receive({ type: 'reconciled', nodes: rows.filter((r) => r.active === '1').map(node) });
  }, [rows]);
  return (
    <ClusterHero ref={ref} schema={schema} seed={seed} prerendered={{ '["acme","pro"]': node(seed[0]) }} syncInterval="30s" datasource={datasource} onSelectDatasource={select} running>
      <h1 className="text-4xl">Provision Kubernetes resources from database rows.</h1>
    </ClusterHero>
  );
}

export const Default = { render: () => <Picture /> };

const many = [...seed, ...['a-customer-with-a-name-as-long-as-kubernetes-allows-it-to-be', 'delta', 'epsilon', 'zeta'].map((id) => ({ id, active: '1', plan: 'basic' }))];
export const LongNamesAndManyRows = { render: () => <Picture rows={many} /> };

const none: Row[] = [];
export const EmptyTable = { render: () => <Picture rows={none} /> };

export const Mobile = {
  ...Default,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
