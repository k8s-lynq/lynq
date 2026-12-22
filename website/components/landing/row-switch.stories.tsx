import { RowSwitch } from './row-switch';

export default {
  title: 'Landing/Row switch',
  component: RowSwitch,
  args: {
    hubName: 'customers',
    formName: 'web',
    customers: [
      { id: 'acme', plan: 'pro', active: true, node: 'acme-web' },
      { id: 'beta', plan: 'basic', active: false, node: 'beta-web' },
      { id: 'gamma', plan: 'basic', active: true, node: 'gamma-web' },
      { id: 'delta', plan: 'basic', active: true, node: 'delta-web' },
    ],
  },
};

export const Default = {};

export const WithDemonstration = { args: { demo: 'beta' } };

export const Mobile = { globals: { viewport: { value: 'mobile1', isRotated: false } } };
