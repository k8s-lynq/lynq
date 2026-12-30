import type { Meta, StoryObj } from '@storybook/react-vite'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, userEvent, within } from 'storybook/test'
import { RadialClusterView } from '@/canvas/topology/RadialClusterView'
import { TopologyView } from '@/canvas/topology/TopologyView'
import { FormProvider } from '@/contexts/FormContext'
import { HubProvider } from '@/contexts/HubContext'
import { NodeProvider } from '@/contexts/NodeContext'
import type { TopologyData } from '@/types/lynq'
import { FormDetail } from './FormDetail'
import { Forms } from './Forms'
import { NodeDetail } from './NodeDetail'
import { Overview } from './Overview'

const namespace = 'apps'
const hub = {
  metadata: { name: 'customers', namespace },
  spec: { source: { type: 'SQLite' } },
  status: { conditions: [{ type: 'Ready', status: 'True' }] },
}
const form = {
  metadata: { name: 'web', namespace },
  spec: { hubId: 'customers' },
  status: { totalNodes: 2, readyNodes: 0, rollout: { phase: 'Failed' } },
}
const invalidForm = {
  metadata: { name: 'invalid', namespace },
  spec: { hubId: 'missing' },
  status: {
    conditions: [
      { type: 'Applied', status: 'True' },
      { type: 'Valid', status: 'False', reason: 'ValidationFailed', message: 'LynqHub missing was not found' },
    ],
  },
}
const progressing = {
  metadata: { name: 'rolling-out', namespace },
  spec: { templateRef: 'web', data: {} },
  status: { desiredResources: 1, conditions: [{ type: 'Ready', status: 'False' }] },
}
const degraded = {
  ...progressing,
  metadata: { name: 'needs-attention', namespace },
  status: {
    desiredResources: 1,
    failedResources: 1,
    conditions: [{ type: 'Ready', status: 'True' }, { type: 'Degraded', status: 'True' }],
  },
}

const skipped = {
  ...progressing,
  metadata: { name: 'skipped', namespace },
  status: {
    ...progressing.status,
    skippedResources: 1,
    skippedResourceIds: ['app'],
    appliedResources: ['Deployment/apps/web@app|apps/v1', 'v1|ConfigMap/apps/settings@config', 'Secret/apps/token@token'],
  },
}

const meta = {
  title: 'Dashboard/Resource status',
  async beforeEach() {
    const originalFetch = window.fetch
    const responses: Record<string, unknown> = {
      '/api/v1/hubs': { items: [hub] },
      '/api/v1/forms': { items: [form, invalidForm] },
      '/api/v1/forms/web/details': { form, variables: [] },
      '/api/v1/forms/invalid/details': { form: invalidForm, variables: [] },
      '/api/v1/nodes': { items: [progressing, degraded] },
      '/api/v1/nodes/rolling-out': progressing,
      '/api/v1/nodes/skipped': skipped,
      '/api/v1/events': { items: [] },
    }
    window.fetch = (input, options) => {
      if (typeof input === 'string') {
        const { pathname } = new URL(input, window.location.href)
        if (pathname in responses) return Promise.resolve(Response.json(responses[pathname]))
      }
      return originalFetch(input, options)
    }
    return () => { window.fetch = originalFetch }
  },
} satisfies Meta
export default meta

type Story = StoryObj<typeof meta>

export const OverviewStatuses: Story = {
  render: () => (
    <MemoryRouter>
      <HubProvider><FormProvider><NodeProvider><Overview /></NodeProvider></FormProvider></HubProvider>
    </MemoryRouter>
  ),
}

export const FormList: Story = {
  render: () => <MemoryRouter><FormProvider><Forms /></FormProvider></MemoryRouter>,
}

export const FailedRollout: Story = {
  render: () => (
    <MemoryRouter initialEntries={['/forms/web?namespace=apps']}>
      <Routes><Route path="/forms/:name" element={<FormDetail />} /></Routes>
    </MemoryRouter>
  ),
}

export const InvalidForm: Story = {
  render: () => (
    <MemoryRouter initialEntries={['/forms/invalid?namespace=apps']}>
      <Routes><Route path="/forms/:name" element={<FormDetail />} /></Routes>
    </MemoryRouter>
  ),
}

export const ProgressingNode: Story = {
  render: () => (
    <MemoryRouter initialEntries={['/nodes/rolling-out?namespace=apps']}>
      <Routes><Route path="/nodes/:name" element={<NodeDetail />} /></Routes>
    </MemoryRouter>
  ),
}

// status.appliedResources entries carry the API version after the id, in front, or not at all.
export const SkippedResource: Story = {
  render: () => (
    <MemoryRouter initialEntries={['/nodes/skipped?namespace=apps']}>
      <Routes><Route path="/nodes/:name" element={<NodeDetail />} /></Routes>
    </MemoryRouter>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const id of ['app', 'config', 'token']) await canvas.findByText(id)
    await expect(canvas.getByText(/\(1\)$/)).toBeVisible()
  },
}

const topology: TopologyData = {
  nodes: [
    { ...hub.metadata, id: 'hub-apps-customers', type: 'hub', status: 'ready', children: ['form-apps-web'], metrics: { desired: 2, ready: 0, failed: 1 } },
    { ...form.metadata, id: 'form-apps-web', type: 'form', status: 'failed', children: ['node-apps-rolling-out', 'node-apps-needs-attention'], metrics: { desired: 2, ready: 0, failed: 1 } },
    { ...progressing.metadata, id: 'node-apps-rolling-out', type: 'node', status: 'pending', metrics: { desired: 1, ready: 0, failed: 0 } },
    { ...degraded.metadata, id: 'node-apps-needs-attention', type: 'node', status: 'failed', children: ['resource-apps-web'], metrics: { desired: 1, ready: 0, failed: 1 } },
    { name: 'Deployment/web', namespace, id: 'resource-apps-web', type: 'resource', status: 'ready', metrics: { desired: 1, ready: 1, failed: 0 } },
  ],
  edges: [
    { source: 'hub-apps-customers', target: 'form-apps-web' },
    { source: 'form-apps-web', target: 'node-apps-rolling-out' },
    { source: 'form-apps-web', target: 'node-apps-needs-attention' },
    { source: 'node-apps-needs-attention', target: 'resource-apps-web' },
  ],
}

export const TopologyStatuses: Story = {
  render: () => (
    <div style={{ height: 600 }}>
      <TopologyView data={topology} onNodeClick={() => undefined} />
    </div>
  ),
}

export const TopologyTooltip: Story = {
  render: () => <RadialClusterView data={topology} width={600} height={600} showResources onNodeClick={() => undefined} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const tooltip = canvasElement.querySelector<HTMLElement>('.bg-popover')!
    const expected = {
      'hub customers': ['customers', namespace, '0/2 ready · 1 failed'],
      'node needs-attention': ['needs-attention', namespace, 'failed'],
      'resource Deployment/web': ['web', 'Deployment', namespace, 'ready'],
    }
    for (const [name, lines] of Object.entries(expected)) {
      await userEvent.hover(await canvas.findByRole('button', { name }))
      await expect(tooltip).toBeVisible()
      await expect(tooltip.innerText.split('\n')).toEqual(lines)
    }
  },
}
