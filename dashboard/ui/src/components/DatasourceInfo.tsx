import { useTranslation } from 'react-i18next'
import type { LynqHubSpec } from '@/types/lynq'

type Props = { source: LynqHubSpec['source']; summary?: boolean }

export function DatasourceInfo({ source, summary }: Props) {
  const { t } = useTranslation()
  const server = source.mysql ?? source.postgresql
  const database = server?.database ?? source.sqlite?.file
  if (!database) return null

  const databaseLabel = t(source.sqlite ? 'hubs.file' : 'hubs.database')
  if (summary) {
    return (
      <div className="flex justify-between">
        <span className="text-muted-foreground">{databaseLabel}</span>
        <span className="truncate max-w-[150px]">{database}</span>
      </div>
    )
  }

  const table = server?.table ?? source.sqlite?.table
  const fields: [string, string | number | undefined][] = [
    [t('hubs.engine'), source.sqlite ? 'SQLite' : source.postgresql ? 'PostgreSQL' : 'MySQL'],
    [t('hubs.username'), server?.username],
    [t('hubs.host'), server?.host],
    [t('hubs.port'), server?.port],
    [databaseLabel, database],
    [t('hubs.table'), [source.postgresql?.schema, table].filter(Boolean).join('.')],
    [t('hubs.sslMode'), source.postgresql?.sslMode],
    [t('hubs.userSecret'), server?.userRef && `${server.userRef.name}/${server.userRef.key}`],
    [t('hubs.passwordSecret'), server?.passwordRef && `${server.passwordRef.name}/${server.passwordRef.key}`],
  ]
  return (
    <dl className="grid grid-cols-2 gap-4">
      {fields.map(([label, value]) => value !== undefined && (
        <div key={label}>
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="font-mono text-sm">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
