'use client';

import { createContext, useContext } from 'react';
import { fmt } from '@/lib/i18n/config';
import type { WorkbenchMessages } from '@/lib/i18n/playground/workbench';

export const WorkbenchLanguage = createContext<WorkbenchMessages | undefined>(undefined);

export function workbenchText(messages?: WorkbenchMessages) {
  return (text: string, values: Record<string, string | number> = {}) =>
    fmt(messages && Object.hasOwn(messages, text) ? messages[text] : text, values);
}

export function useWorkbenchText() {
  return workbenchText(useContext(WorkbenchLanguage));
}

export function localizedRenderCause(ui: ReturnType<typeof workbenchText>, cause: string) {
  const value = cause.match(/^Missing template value (.+)$/)?.[1];
  if (value) return ui('Missing template value {value}', { value });
  const dependency = cause.match(/^Dependency (.+) failed$/)?.[1];
  return dependency ? ui('Dependency {value} failed', { value: dependency }) : ui(cause);
}

export function localizedProvisioningReason(ui: ReturnType<typeof workbenchText>, reason: string) {
  const image = reason.match(/^Image unavailable in the browser simulator: (.+)$/)?.[1];
  if (image) return ui('Image unavailable in the browser simulator: {image}', { image });
  const kind = reason.match(/^(.+) has no runtime in this browser cluster\.$/)?.[1];
  if (kind) return ui('{kind} has no runtime in this browser cluster.', { kind });
  const missingConfig = reason.match(/^ConfigMap (\S+) is required by Deployment (\S+)\.$/);
  if (missingConfig) return ui('ConfigMap {config} is required by Deployment {deployment}.', {
    config: missingConfig[1], deployment: missingConfig[2],
  });
  const dependency = reason.match(/^Dependency (.+) cannot be provisioned in the browser\.$/)?.[1];
  if (dependency) return ui('Dependency {name} cannot be provisioned in the browser.', { name: dependency });
  const count = reason.match(/^Deployment requests replicas: (\d+)\. /)?.[1];
  return count ? ui('Deployment requests replicas: {count}. The browser simulator supports one replica.', { count }) : ui(reason);
}
