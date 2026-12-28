import type { ResourceStatus } from '@/types/lynq'

export const STATUS_COLORS: Record<ResourceStatus, {
  accent: string
  bg: string
  text: string
  border: string
}> = {
  ready: {
    accent: '#0d9488',
    bg: '#f0fdfa',
    text: '#0f766e',
    border: '#99f6e4',
  },
  pending: {
    accent: '#d97706',
    bg: '#fffbeb',
    text: '#b45309',
    border: '#fde68a',
  },
  failed: {
    accent: '#dc2626',
    bg: '#fef2f2',
    text: '#b91c1c',
    border: '#fecaca',
  },
  skipped: {
    accent: '#64748b',
    bg: '#f8fafc',
    text: '#475569',
    border: '#e2e8f0',
  },
}

export const ANIM_TOOLTIP_DELAY = 150 // ms

// Orphan status color
export const ORPHAN_COLOR = '#d97706'
