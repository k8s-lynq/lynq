'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { configuredBrowserLimit, emptyWorkloads, inspectCustomerPlan, type ObservedWorkloads } from '@/lib/sim/customer-workloads';
import { isRenderDegraded } from '@/lib/sim/render-diagnostics';
import type { View } from '@/lib/sim/customers';
import type { CustomerCluster } from '@/lib/sim/webernetes';

type Runtime = {
  environmentId: number;
  cluster?: CustomerCluster;
  observed: ObservedWorkloads;
};

export function useCustomerCluster(enabled: boolean, view: Pick<View, 'nodes' | 'environmentId' | 'reconciled' | 'renderedForm' | 'hubError'>) {
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [requested, setRequested] = useState<number>();
  const closing = useRef(Promise.resolve());
  const { environmentId, reconciled, renderedForm, hubError } = view;
  const configurationLimit = useMemo(() => enabled && renderedForm ? configuredBrowserLimit(renderedForm) : undefined, [enabled, renderedForm]);
  const nodes = enabled && renderedForm ? view.nodes : undefined;
  const plans = useMemo(() => (nodes ?? []).map((node) => inspectCustomerPlan(node, configurationLimit)), [nodes, configurationLimit]);
  const targets = useMemo(() => plans.flatMap(({ target }) => target ? [target] : []), [plans]);
  const held = useMemo(() => (nodes ?? []).filter(isRenderDegraded).map(({ name }) => name), [nodes]);
  const canProvision = targets.length > 0;
  if (enabled && reconciled && !hubError && canProvision && requested !== environmentId) {
    setRequested(environmentId);
  }
  const start = enabled && requested === environmentId;
  const current = enabled && runtime?.environmentId === environmentId ? runtime : null;

  // Keep informers and Kubernetes identity through successive desired snapshots.
  // Only a database or workspace replacement starts a new cluster.
  useEffect(() => {
    if (!start) return;
    let disposed = false;
    let cluster: CustomerCluster | undefined;
    void import('@/lib/sim/webernetes').then(async ({ CustomerCluster }) => {
      await closing.current;
      if (disposed) return;
      cluster = new CustomerCluster((observed, unavailable) => {
        if (!disposed) setRuntime((last) => ({
          environmentId,
          cluster: last?.environmentId === environmentId ? last.cluster : undefined,
          observed: unavailable ? { ...observed, unavailable } : observed,
        }));
      });
      await cluster.start();
      if (!disposed) setRuntime((last) => ({
        environmentId, cluster, observed: last?.environmentId === environmentId ? last.observed : emptyWorkloads,
      }));
    }).catch((error: unknown) => {
      if (disposed) return;
      if (cluster) closing.current = cluster.close().catch(() => undefined);
      setRuntime({
        environmentId,
        observed: { ...emptyWorkloads, unavailable: `Could not start the browser cluster: ${error instanceof Error ? error.message : String(error)}` },
      });
    });
    return () => {
      disposed = true;
      if (cluster) closing.current = cluster.close().catch(() => undefined);
    };
  }, [start, environmentId]);

  const cluster = current?.cluster;
  useEffect(() => {
    if (reconciled && !hubError) cluster?.setDesired(targets, held);
  }, [cluster, reconciled, hubError, targets, held]);

  const observed = current?.observed ?? emptyWorkloads;
  const cleaning = (observed.topology.configMaps?.length ?? 0) > 0 || observed.deployments.length > 0 || observed.services.length > 0 || observed.pods.length > 0 ||
    Object.keys(observed.lifecycle ?? {}).length > 0;
  const supported = enabled && (canProvision || cleaning || !!cluster && !nodes?.length && !hubError ||
    plans.some(({ blocked }) => !!blocked?.image));

  return {
    supported,
    starting: canProvision && !cluster && !observed.unavailable,
    observed,
    targets,
    cluster,
    nodes,
    configurationLimit,
  };
}
