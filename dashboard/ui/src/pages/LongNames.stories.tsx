import type { Meta, StoryObj } from '@storybook/react-vite'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, within } from 'storybook/test'
import { FormProvider } from '@/contexts/FormContext'
import { HubProvider } from '@/contexts/HubContext'
import { NodeProvider } from '@/contexts/NodeContext'
import { FormDetail } from './FormDetail'
import { Forms } from './Forms'
import { HubDetail } from './HubDetail'
import { Hubs } from './Hubs'
import { NodeDetail } from './NodeDetail'
import { Nodes } from './Nodes'

// Names of 63 characters without a hyphen, the longest a LynqNode can have.
const name = 'x'.repeat(63)
const metadata = { name, namespace: name, labels: { 'lynq.sh/hub': name } }
const conditions = ['Ready', 'Applied'].map((type) => ({ type, status: 'True' }))
const hub = {
  metadata,
  spec: { source: { syncInterval: '1m', sqlite: { file: 'rows.db', table: 'customers' } }, valueMappings: { uid: 'id', activate: 'active' } },
  status: { desired: 1, ready: 1, conditions },
}
const form = { metadata, spec: { hubId: name, serviceAccounts: [{ id: 'sa' }] }, status: { totalNodes: 1, readyNodes: 1, conditions } }
const node = { metadata, spec: { uid: name, templateRef: name }, status: { desiredResources: 1, readyResources: 1, conditions } }

const meta = {
  title: 'Dashboard/Long names',
  async beforeEach() {
    const originalFetch = window.fetch
    const responses: Record<string, unknown> = {
      '/api/v1/hubs': { items: [hub] },
      [`/api/v1/hubs/${name}`]: hub,
      [`/api/v1/hubs/${name}/nodes`]: { items: [node] },
      '/api/v1/forms': { items: [form] },
      [`/api/v1/forms/${name}`]: form,
      [`/api/v1/forms/${name}/details`]: { form, variables: [], resources: [], nodes: [node] },
      '/api/v1/nodes': { items: [node] },
      [`/api/v1/nodes/${name}`]: node,
      [`/api/v1/nodes/${name}/resources`]: [],
    }
    window.fetch = (input, options) => {
      if (typeof input === 'string') {
        const { pathname } = new URL(input, window.location.href)
        if (pathname in responses) return Promise.resolve(Response.json(responses[pathname]))
        if (pathname.startsWith('/api/')) return Promise.resolve(Response.json({ items: [] }))
      }
      return originalFetch(input, options)
    }
    return () => { window.fetch = originalFetch }
  },
  decorators: [(Story) => (
    <HubProvider><FormProvider><NodeProvider>
      <main style={{ width: 800, overflow: 'auto' }}><Story /></main>
    </NodeProvider></FormProvider></HubProvider>
  )],
  // The status badge used to be pushed out of the card, over the next one.
  play: async ({ canvasElement }) => {
    await within(canvasElement).findAllByText(name, { exact: false })
    const main = canvasElement.querySelector('main')!
    await expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth)
    for (const card of main.querySelectorAll('.bg-card')) {
      await expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth)
    }
  },
} satisfies Meta
export default meta

type Story = StoryObj<typeof meta>

const page = (kind: string, element: React.ReactNode) => (
  <MemoryRouter initialEntries={[`/${kind}/${name}?namespace=${name}`]}>
    <Routes><Route path={`/${kind}/:name`} element={element} /></Routes>
  </MemoryRouter>
)

export const NodeCards: Story = { render: () => <MemoryRouter><Nodes /></MemoryRouter> }
export const FormCards: Story = { render: () => <MemoryRouter><Forms /></MemoryRouter> }
export const HubCards: Story = { render: () => <MemoryRouter><Hubs /></MemoryRouter> }
export const NodePage: Story = { render: () => page('nodes', <NodeDetail />) }
export const FormPage: Story = { render: () => page('forms', <FormDetail />) }
export const HubPage: Story = { render: () => page('hubs', <HubDetail />) }
