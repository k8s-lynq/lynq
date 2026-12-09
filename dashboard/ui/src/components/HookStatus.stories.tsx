import { HookPhaseBadge, HookStatusCard } from './HookStatus'

export default { title: 'Nodes/Lifecycle hooks', component: HookStatusCard }

const node = { nodeName: 'acme-web', namespace: 'lynq-system' }
const revision = '3f9a1c7be2d04a51'

export const Running = {
  args: {
    ...node,
    hooks: {
      phase: 'PreApply',
      revision,
      completedRevision: 'a81e0d44c9f2b7aa',
      message: "PreApply hook 'migrate' started (Job acme-web-preapply-migrate-3f9a1c7b, attempt 1)",
      current: { stage: 'PreApply', id: 'migrate', job: 'acme-web-preapply-migrate-3f9a1c7b', attempt: 1, startedAt: '2026-12-09T10:00:00Z' },
    },
  },
}

export const Synced = {
  args: { ...node, hooks: { phase: 'Synced', revision, completedRevision: revision } },
}

export const ApplyHookFailed = {
  args: {
    ...node,
    hooks: {
      phase: 'Failed',
      revision,
      completedRevision: 'a81e0d44c9f2b7aa',
      message: "PostApply hook 'smoke' failed (Job acme-web-postapply-smoke-3f9a1c7b, attempt 1)",
      current: {
        stage: 'PostApply',
        id: 'smoke',
        job: 'acme-web-postapply-smoke-3f9a1c7b',
        attempt: 1,
        startedAt: '2026-12-09T10:00:00Z',
        finishedAt: '2026-12-09T10:00:42Z',
      },
    },
  },
}

export const DeleteHookRetrying = {
  args: {
    ...node,
    hooks: {
      phase: 'PostDelete',
      message: "PostDelete hook 'drop' failed (Job acme-web-postdelete-drop-1b2c3d4e-2, attempt 2)",
      current: {
        stage: 'PostDelete',
        id: 'drop',
        job: 'acme-web-postdelete-drop-1b2c3d4e-2',
        attempt: 2,
        startedAt: '2026-12-09T10:05:00Z',
        finishedAt: '2026-12-09T10:05:09Z',
      },
    },
  },
}

export const Badges = {
  render: () => (
    <div className="flex flex-wrap gap-2">
      {(['PreApply', 'Applying', 'PostApply', 'Synced', 'Failed', 'PreDelete', 'Cleanup', 'PostDelete'] as const).map((p) => (
        <HookPhaseBadge key={p} phase={p} />
      ))}
    </div>
  ),
}
