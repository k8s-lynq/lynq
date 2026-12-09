import { useTranslation } from 'react-i18next'
import { IconCircleCheck, IconCircleX, IconClock, IconTerminal2 } from '@tabler/icons-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { hookPhaseStatus } from '@/lib/node-status'
import type { HookPhase, HookStatus } from '@/types/lynq'

/** The phase of a LynqNode's lifecycle hooks, colored the way it should be read. */
export function HookPhaseBadge({ phase }: { phase: HookPhase }) {
  const { t } = useTranslation()
  const status = hookPhaseStatus(phase)
  return (
    <Badge variant={status}>
      {status === 'ready' ? (
        <IconCircleCheck size={12} />
      ) : status === 'failed' ? (
        <IconCircleX size={12} />
      ) : (
        <IconClock size={12} />
      )}
      <span className="ml-1">{t(`hooks.phase.${phase}`)}</span>
    </Badge>
  )
}

const shortRevision = (r?: string) => (r ? r.slice(0, 12) : '-')

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="font-mono text-xs text-right break-all">{children}</span>
    </div>
  )
}

/**
 * status.hooks of a LynqNode: the phase, the hook run it is on (or the one that failed), and the
 * command that gets a failed hook going again. Apply hooks are re-run with lynq.sh/retry-hooks;
 * a failed delete hook is retried by Lynq and can be skipped with lynq.sh/skip-hooks.
 */
export function HookStatusCard({
  hooks,
  nodeName,
  namespace,
}: {
  hooks: HookStatus
  nodeName: string
  namespace: string
}) {
  const { t } = useTranslation()
  const run = hooks.current
  const failed = hooks.phase === 'Failed'
  const deleting = hooks.phase === 'PreDelete' || hooks.phase === 'Cleanup' || hooks.phase === 'PostDelete'
  const finishedIn =
    run?.startedAt && run.finishedAt
      ? Math.max(0, Math.round((Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000))
      : undefined

  return (
    <Card className={failed ? 'border-rose-200 dark:border-rose-900' : undefined}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium">{t('hooks.title')}</CardTitle>
        {hooks.phase && <HookPhaseBadge phase={hooks.phase} />}
      </CardHeader>
      <CardContent className="space-y-2">
        {hooks.message && <p className="text-sm text-muted-foreground">{hooks.message}</p>}
        {run && (
          <>
            <Row label={t('hooks.hook')}>
              {run.stage} / {run.id}
            </Row>
            <Row label={t('hooks.job')}>{run.job}</Row>
            <Row label={t('hooks.attempt')}>{run.attempt}</Row>
            {run.startedAt && <Row label={t('hooks.startedAt')}>{new Date(run.startedAt).toLocaleString()}</Row>}
            {finishedIn !== undefined && <Row label={t('hooks.duration')}>{t('hooks.seconds', { count: finishedIn })}</Row>}
          </>
        )}
        {!deleting && (
          <Row label={t('hooks.revision')}>
            {shortRevision(hooks.revision)}
            {hooks.completedRevision && hooks.completedRevision !== hooks.revision
              ? ` (${t('hooks.completed')}: ${shortRevision(hooks.completedRevision)})`
              : ''}
          </Row>
        )}
        {failed && run && (
          <div className="mt-3 rounded-lg bg-muted/50 p-3 text-xs">
            <p className="flex items-center gap-1 font-medium">
              <IconTerminal2 size={12} />
              {t('hooks.retryHint')}
            </p>
            <pre className="mt-1 overflow-x-auto font-mono">
              {`kubectl logs -n ${namespace} job/${run.job}\nkubectl annotate lynqnode ${nodeName} -n ${namespace} lynq.sh/retry-hooks="$(date +%s)" --overwrite`}
            </pre>
          </div>
        )}
        {/* A delete hook run that finished is one that failed and waits for its backoff
            (a success clears status.hooks.current); attempt > 1 is a retry in progress. */}
        {deleting && run && (run.finishedAt || run.attempt > 1) && (
          <div className="mt-3 rounded-lg bg-muted/50 p-3 text-xs">
            <p className="flex items-center gap-1 font-medium">
              <IconTerminal2 size={12} />
              {t('hooks.skipHint')}
            </p>
            <pre className="mt-1 overflow-x-auto font-mono">
              {`kubectl logs -n ${namespace} job/${run.job}\nkubectl annotate lynqnode ${nodeName} -n ${namespace} lynq.sh/skip-hooks=true`}
            </pre>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
