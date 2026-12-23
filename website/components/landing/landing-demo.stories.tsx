import { LandingDemo } from './landing-demo';

export default {
  title: 'Landing/Terminal and cluster',
  component: LandingDemo,
};

export const Autoplay = {
  render: () => (
    <LandingDemo
      hubs={{
        mysql: 'spec:\n  source:\n    type: mysql\n    mysql: { table: customers }',
        postgresql: 'spec:\n  source:\n    type: postgresql\n    postgresql: { table: customers }',
        sqlite: 'spec:\n  source:\n    type: sqlite\n    sqlite: { file: customers.db, table: customers }',
      }}
      session={{
        schema: {
          table: 'customers',
          namespace: 'customers',
          hubName: 'customers',
          formName: 'web',
          activeColumn: 'active',
          columns: [
            { name: 'id', type: 'VARCHAR', primary: true, boolean: false, default: null },
            { name: 'active', type: 'BOOLEAN', boolean: true, primary: false, default: '1' },
            { name: 'plan', type: 'VARCHAR', boolean: false, primary: false, default: 'basic' },
          ],
        },
        seed: [{ id: 'acme', active: '1', plan: 'pro' }],
        prerendered: {
          '["acme","pro"]': {
            name: 'acme-web',
            namespace: 'customers',
            uid: 'acme',
            form: 'web',
            objects: [
              { id: 'app', name: 'acme-web', namespace: 'customers', kind: 'Deployment', manifest: { kind: 'Deployment' } },
              { id: 'svc', name: 'acme-web', namespace: 'customers', kind: 'Service', manifest: { kind: 'Service' } },
            ],
          },
        },
        files: {
          'lynqhub.yaml': 'kind: LynqHub\nmetadata:\n  name: customers\n',
          'lynqform.yaml': 'kind: LynqForm\nmetadata:\n  name: web\n',
        },
        syncInterval: '30s',
        script: [
          "UPDATE customers SET active = FALSE WHERE id = 'acme';",
          "UPDATE customers SET active = TRUE WHERE id = 'acme';",
        ],
      }}
    >
      <h1 className="text-4xl">Provision Kubernetes resources from database rows.</h1>
    </LandingDemo>
  ),
};

export const Compact = {
  ...Autoplay,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
