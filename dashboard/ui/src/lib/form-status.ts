import type { LynqForm } from '@/types/lynq'

export function getFormStatus(form: LynqForm): 'ready' | 'failed' | 'pending' {
  const conditions = form.status?.conditions
  if (form.status?.rollout?.phase === 'Failed' || conditions?.some(
    (condition) => condition.type === 'Valid' && condition.status === 'False'
  )) return 'failed'
  const ready = conditions?.some(
    (condition) => (condition.type === 'Ready' || condition.type === 'Applied') && condition.status === 'True'
  )
  return ready ? 'ready' : 'pending'
}
