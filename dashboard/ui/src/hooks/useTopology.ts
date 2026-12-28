import { useState, useEffect, useCallback, useMemo } from 'react'
import { topologyApi } from '@/lib/api'
import type { TopologyData, TopologyNode } from '@/types/lynq'

interface UseTopologyOptions {
  namespace?: string
  pollInterval?: number
  enabled?: boolean
}

interface UseTopologyResult {
  data: TopologyData | null
  loading: boolean
  error: Error | null
  refetch: () => Promise<void>
  hubNodes: TopologyNode[]
  formNodes: TopologyNode[]
  lynqNodes: TopologyNode[]
}

export function useTopology(options: UseTopologyOptions = {}): UseTopologyResult {
  const { namespace, pollInterval = 30000, enabled = true } = options

  const [data, setData] = useState<TopologyData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<Error | null>(null)

  const fetch = useCallback(async () => {
    if (!enabled) return

    setLoading(true)
    setError(null)

    try {
      const result = await topologyApi.get(namespace)
      setData(result)
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)))
    } finally {
      setLoading(false)
    }
  }, [namespace, enabled])

  useEffect(() => {
    fetch()

    if (enabled && pollInterval > 0) {
      const timer = setInterval(fetch, pollInterval)
      return () => clearInterval(timer)
    }
  }, [fetch, enabled, pollInterval])

  // Filtered node lists
  const hubNodes = useMemo(
    () => data?.nodes.filter((n) => n.type === 'hub') || [],
    [data]
  )

  const formNodes = useMemo(
    () => data?.nodes.filter((n) => n.type === 'form') || [],
    [data]
  )

  const lynqNodes = useMemo(
    () => data?.nodes.filter((n) => n.type === 'node') || [],
    [data]
  )

  return {
    data,
    loading,
    error,
    refetch: fetch,
    hubNodes,
    formNodes,
    lynqNodes,
  }
}
