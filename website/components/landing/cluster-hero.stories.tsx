import { useEffect, useRef, useState } from 'react';
import type { DemoDatasource } from '@/lib/sim/customers';
import { ClusterHero, type ClusterHeroHandle } from './cluster-hero';

export default {
  title: 'Landing/Cluster hero',
  component: ClusterHero,
};

export const Default = {
  render: function ResourceState() {
    const [datasource, select] = useState<DemoDatasource>('mysql');
    const heroRef = useRef<ClusterHeroHandle>(null);
    useEffect(() => {
      heroRef.current?.receive({
        type: 'reset',
        nodes: [{
          name: 'customer-web',
          uid: 'customer',
          namespace: 'customers',
          form: 'web',
          objects: [
            { id: 'app', name: 'customer-web', namespace: 'customers', kind: 'Deployment', manifest: { kind: 'Deployment' } },
            { id: 'svc', name: 'customer-web', namespace: 'customers', kind: 'Service', manifest: { kind: 'Service' } },
          ],
        }],
      });
    }, [datasource]);

    return (
      <div className="relative min-h-[720px]">
        <ClusterHero ref={heroRef} datasource={datasource} onSelectDatasource={select} />
      </div>
    );
  },
};

export const MobileDatasources = {
  ...Default,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
