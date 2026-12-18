import type { LynqForm } from '@/types/lynq'

export function getFormStatus(form: LynqForm): 'ready' | 'failed' | 'pending' {
  if (form.status?.rollout?.phase === 'Failed') return 'failed'
  const ready = form.status?.conditions?.some(
    (condition) => (condition.type === 'Ready' || condition.type === 'Applied') && condition.status === 'True'
  )
  return ready ? 'ready' : 'pending'
}
