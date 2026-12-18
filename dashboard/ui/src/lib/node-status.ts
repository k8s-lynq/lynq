import type { Condition, HookPhase, LynqNode, ResourceStatus } from '@/types/lynq'

const condition = (node: LynqNode, type: string) => node.status?.conditions?.find((c) => c.type === type)

/**
 * A LynqNode's state, classified the way the controller does (internal/controller/node_health.go
 * classifyNode), so the Dashboard agrees with the LynqHub's ready/failed counts and alerts:
 * - failed: failed resources, Conflicted=True or Degraded=True (failure wins over a stale Ready);
 * - ready: Ready=True;
 * - pending: everything else, e.g. rolling out, recovering lost pods, not reconciled yet.
 */
export function getNodeStatus(node: LynqNode): Exclude<ResourceStatus, 'skipped'> {
  if ((node.status?.failedResources ?? 0) > 0) return 'failed'
  if (condition(node, 'Conflicted')?.status === 'True') return 'failed'
  if (condition(node, 'Degraded')?.status === 'True') return 'failed'
  if (condition(node, 'Ready')?.status === 'True') return 'ready'
  return 'pending'
}

/** Conditions where True is the bad state: shown red when True, green when False. */
const NEGATIVE_CONDITIONS = new Set(['Degraded', 'Conflicted'])
/** Conditions where True means work in progress: shown pending when True, green when False. */
const IN_PROGRESS_CONDITIONS = new Set(['Progressing'])

/** Whether a condition is healthy (good), unhealthy (bad) or in between, accounting for its polarity. */
export function conditionHealth(c: Condition): 'good' | 'bad' | 'unknown' {
  if (c.status !== 'True' && c.status !== 'False') return 'unknown'
  const isTrue = c.status === 'True'
  if (NEGATIVE_CONDITIONS.has(c.type)) return isTrue ? 'bad' : 'good'
  if (IN_PROGRESS_CONDITIONS.has(c.type)) return isTrue ? 'unknown' : 'good'
  return isTrue ? 'good' : 'bad'
}

/**
 * How a hook phase reads at a glance: Synced is done, Failed needs an operator (the node is
 * Degraded with reason HookFailed), and every other phase is a hook or cleanup in progress.
 */
export function hookPhaseStatus(phase: HookPhase): ResourceStatus {
  if (phase === 'Synced') return 'ready'
  if (phase === 'Failed') return 'failed'
  return 'pending'
}
