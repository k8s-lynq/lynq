import { DatasourceInfo } from './DatasourceInfo'

export default { title: 'Hubs/Datasource information', component: DatasourceInfo }

const connection = { host: 'db.example.org', username: 'node_reader', port: 3306, database: 'inventory', table: 'nodes' }
export const MySQL = { args: { source: { syncInterval: '30s', mysql: connection } } }
export const PostgreSQL = { args: { source: { syncInterval: '30s', postgresql: { ...connection, port: 5432, schema: 'public' } } } }
export const SQLite = { args: { source: { syncInterval: '30s', sqlite: { file: 'nodes.db', table: 'nodes' } } } }
export const HubList = { args: { ...SQLite.args, summary: true } }
