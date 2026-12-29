import { useTranslation } from 'react-i18next'
import { IconAlertTriangle } from '@tabler/icons-react'

/** Says that a list could not be loaded, so that old or missing items are not read as the cluster's state. */
export function LoadError({ error }: { error: string | null }) {
  const { t } = useTranslation()
  if (!error) return null
  return (
    <p role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/50 p-4 text-sm text-destructive">
      <IconAlertTriangle size={16} className="shrink-0" />
      {t('common.error')}: {error}
    </p>
  )
}
