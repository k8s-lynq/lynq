import { useEffect, useRef } from 'react';
import { ClusterHero, type ClusterHeroHandle } from './cluster-hero';

export default {
  title: 'Landing/Cluster hero',
  component: ClusterHero,
};

export const Default = {
  render: function ResourceState() {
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
    }, []);

    return (
      <div className="relative min-h-[720px]">
        <ClusterHero ref={heroRef} />
      </div>
    );
  },
};
