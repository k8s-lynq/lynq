'use client';

import { useEffect, useState } from 'react';
import type { CustomerResponse } from '@/lib/sim/customer-workloads';
import type { RouteSignal } from './cluster-overview';
import type { CustomerWorkloadRow } from './customer-workloads';

type Request = {
  name: string;
  receipt: string;
  result?: CustomerResponse;
  error?: string;
  signal?: RouteSignal;
};

export function useCustomerApp(row: CustomerWorkloadRow | undefined, enabled: boolean,
  open: (name: string, receipt: string) => Promise<CustomerResponse>, onOpened?: (customer: string) => void) {
  const [request, setRequest] = useState<Request>();
  const receipt = enabled && row?.active && !row.renderOnly && row.status?.phase === 'ready' ? row.status.receipt : undefined;
  const current = request && receipt && request.name === row?.name && request.receipt === receipt ? request : undefined;
  const opening = !!current && !current.result && !current.error;

  useEffect(() => {
    if (request && !current) setRequest(undefined);
  }, [request, current]);
  const opened = current?.result ? row?.customer : undefined;
  useEffect(() => {
    if (opened) onOpened?.(opened);
  }, [opened, onOpened]);

  async function run() {
    if (!row || !receipt || opening) return;
    const initial = { name: row.name, receipt };
    setRequest(initial);
    try {
      const result = await open(row.name, receipt);
      const pod: unknown = JSON.parse(result.body).pod;
      const signal = typeof pod === 'string' ? { service: row.status?.service ?? row.name, pod, sequence: performance.now() } : undefined;
      setRequest((active) => active === initial ? { ...initial, result, signal } : active);
    } catch (error) {
      setRequest((active) => active === initial ? { ...initial, error: error instanceof Error ? error.message : String(error) } : active);
    }
  }

  return { ready: !!receipt, opening, run, result: current?.result, error: current?.error, signal: current?.signal };
}

export function CustomerAppResponse({ result, error, label }: { result?: CustomerResponse; error?: string; label: string }) {
  if (error) return <p role="alert" className="text-sm text-status-failed">{error}</p>;
  if (!result) return null;
  return (
    <div role="status" aria-label={label} className="rounded-lg border border-lynq-primary/25 bg-lynq-accent/35 px-3 py-2.5">
      <p className="font-mono text-xs font-semibold text-lynq-primary">HTTP {result.status}</p>
      <p className="mt-1 break-all font-mono text-[11px] text-lynq-muted">GET {result.endpoint}/</p>
      <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs">{result.body}</pre>
    </div>
  );
}
