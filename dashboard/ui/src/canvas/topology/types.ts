import type { ResourceStatus } from '@/types/lynq'

// Filter state
export interface TopologyFilters {
  status: ResourceStatus | 'all'
  namespace: string
  formId: string
  showResources: boolean
}

// Persisted view state key in localStorage
export const PERSISTED_VIEW_KEY = 'lynq-topology-view'

export interface PersistedView {
  filters: TopologyFilters
}
