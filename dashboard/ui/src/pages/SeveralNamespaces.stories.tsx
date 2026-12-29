import type { Meta, StoryObj } from '@storybook/react-vite'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { TopologyView } from '@/canvas/topology/TopologyView'
import { PERSISTED_VIEW_KEY } from '@/canvas/topology/types'
import { SearchCommand } from '@/components/SearchCommand'
import { FormProvider } from '@/contexts/FormContext'
import { HubProvider, useHubPolling } from '@/contexts/HubContext'
import { NodeProvider } from '@/contexts/NodeContext'
import type { TopologyData, TopologyNode } from '@/types/lynq'
import { Forms } from './Forms'
import { HubDetail } from './HubDetail'
import { Hubs } from './Hubs'
import { Nodes } from './Nodes'

// The same names in two namespaces, shaped like the API server returns them.
const namespaces = ['apps', 'staging']
const ready = [{ type: 'Ready', status: 'True' }]
const hubs = namespaces.map((namespace) => ({
  metadata: { name: 'web', namespace },
  spec: {
    source: { syncInterval: '1m', sqlite: { file: 'rows.db', table: 'customers' } },
    valueMappings: { uid: 'id', activate: 'active' },
    extraValueMappings: { planId: 'subscription_plan' },
  },
  status: { conditions: ready },
}))
const forms = namespaces.map((namespace) => ({
  metadata: { name: 'web', namespace },
  spec: { hubId: 'web', serviceAccounts: [{ id: 'sa' }], horizontalPodAutoscalers: [{ id: 'hpa' }] },
  status: { totalNodes: 1, readyNodes: 1, conditions: [{ type: 'Applied', status: 'True' }] },
}))
const nodes = ['acme', 'globex'].map((uid, i) => ({
  metadata: { name: `customer-${i + 1}-web`, namespace: 'apps', labels: { 'lynq.sh/hub': 'web' } },
  spec: { uid, templateRef: 'web' },
  status: { desiredResources: 1, readyResources: 1, conditions: ready },
}))

const meta = {
  title: 'Dashboard/Several namespaces',
  async beforeEach() {
    const originalFetch = window.fetch
    const responses: Record<string, unknown> = {
      '/api/v1/hubs': { items: hubs },
      '/api/v1/hubs/web': hubs[1],
      '/api/v1/hubs/web/nodes': { items: [] },
      '/api/v1/forms': { items: forms },
      '/api/v1/nodes': { items: nodes },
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

const hrefs = (root: HTMLElement) => [...root.querySelectorAll('a')].map((a) => a.getAttribute('href'))

export const HubLinksNameTheNamespace: Story = {
  render: () => <MemoryRouter><HubProvider><Hubs /></HubProvider></MemoryRouter>,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(hrefs(canvasElement)).toEqual(['/hubs/web?namespace=apps', '/hubs/web?namespace=staging']))
  },
}

export const HubExtraMappings: Story = {
  render: () => (
    <MemoryRouter initialEntries={['/hubs/web?namespace=staging']}>
      <Routes><Route path="/hubs/:name" element={<HubDetail />} /></Routes>
    </MemoryRouter>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('subscription_plan')).toBeVisible()
    await expect(canvas.getByText('.planId')).toBeVisible()
    await expect(hrefs(canvasElement)).toContain('/nodes?hub=web&namespace=staging')
  },
}

export const NodeSearchByUid: Story = {
  render: () => <MemoryRouter initialEntries={['/nodes?search=acme']}><NodeProvider><Nodes /></NodeProvider></MemoryRouter>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('acme')).toBeVisible()
    await expect(canvas.getByText('customer-1-web')).toBeVisible()
    await expect(canvas.queryByText('customer-2-web')).toBeNull()
  },
}

export const FormResourceTypes: Story = {
  render: () => <MemoryRouter><FormProvider><Forms /></FormProvider></MemoryRouter>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findAllByText('ServiceAccount')).toHaveLength(2)
    await expect(canvas.getAllByText('HorizontalPodAutoscaler')).toHaveLength(2)
  },
}

function LoadHubsAndForms() {
  useHubPolling()
  return <><Forms /><SearchCommand /></>
}

// A hub and a form often share a name. Every result must be reachable with the arrow keys.
export const SearchResultsWithTheSameName: Story = {
  render: () => (
    <MemoryRouter>
      <HubProvider><FormProvider><NodeProvider><LoadHubsAndForms /></NodeProvider></FormProvider></HubProvider>
    </MemoryRouter>
  ),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findAllByText('web')
    await userEvent.keyboard('{Control>}k{/Control}')
    const dialog = within(await within(document.body).findByRole('dialog'))
    await userEvent.type(dialog.getByRole('combobox'), 'web')
    const selected = () => dialog.getAllByRole('option').map((option) => option.getAttribute('aria-selected'))
    await waitFor(() => expect(selected()).toEqual(['true', 'false', 'false', 'false', 'false', 'false'])) // 2 hubs, 2 forms, 2 nodes
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
    await waitFor(() => expect(selected()).toEqual(['false', 'false', 'false', 'true', 'false', 'false']))
  },
}

const metrics = { desired: 4, ready: 4, failed: 0 }
const topology: TopologyData = {
  nodes: namespaces.flatMap((namespace): TopologyNode[] => {
    const common = { namespace, status: 'ready' as const, metrics }
    const children = [1, 2, 3, 4].map((i) => `node-${namespace}-${i}`)
    return [
      { ...common, id: `hub-${namespace}`, type: 'hub', name: `hub-${namespace}`, children: [`form-${namespace}`] },
      { ...common, id: `form-${namespace}`, type: 'form', name: 'web', children },
      ...children.map((id): TopologyNode => ({ ...common, id, type: 'node', name: id })),
    ]
  }),
  edges: [],
}

export const TopologyOfTwoHubs: Story = {
  render: () => <div style={{ height: 600 }}><TopologyView data={topology} onNodeClick={() => undefined} /></div>,
  play: async ({ canvasElement }) => {
    const drawn = () => [...canvasElement.querySelectorAll('.radial-node')].map((node) => node.getAttribute('aria-label'))
    await waitFor(() => expect(drawn()).toHaveLength(topology.nodes.length)) // no node for the virtual root
    const labels = [...canvasElement.querySelectorAll<SVGTextElement>('.radial-node text[transform]')]
    await expect(labels).toHaveLength(8)
    // The x axis of a readable label never points left.
    const upsideDown = labels.filter((label) => label.transform.baseVal.consolidate()!.matrix.a < -0.001)
    await expect(upsideDown.map((label) => label.textContent)).toEqual([])
  },
}

// The saved filter names a form that was deleted, or one of another cluster.
export const TopologyWithAFilterOnAMissingForm: Story = {
  ...TopologyOfTwoHubs,
  async beforeEach() {
    const saved = localStorage.getItem(PERSISTED_VIEW_KEY)
    localStorage.setItem(PERSISTED_VIEW_KEY, JSON.stringify({ filters: { status: 'all', namespace: 'gone', formId: 'form-gone', showResources: false } }))
    return () => {
      if (saved === null) localStorage.removeItem(PERSISTED_VIEW_KEY)
      else localStorage.setItem(PERSISTED_VIEW_KEY, saved)
    }
  },
}
