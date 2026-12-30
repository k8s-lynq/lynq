import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { RadialClusterView } from '@/canvas/topology/RadialClusterView'
import { NodeDetailDrawer } from '@/components/NodeDetailDrawer'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { TopologyData, TopologyNode } from '@/types/lynq'
import { Topology } from './Topology'

const namespace = 'apps'

function topologyOf(count: number): TopologyData {
  const common = { namespace, status: 'ready' as const, metrics: { desired: count, ready: count, failed: 0 } }
  const children = Array.from({ length: count }, (_, i) => `customer-${i + 1}`)
  return {
    nodes: [
      { ...common, id: 'hub', type: 'hub', name: 'web', children: ['form'] },
      { ...common, id: 'form', type: 'form', name: 'web', children },
      ...children.map((id): TopologyNode => ({ ...common, id, type: 'node', name: id })),
    ],
    edges: [],
  }
}

let topology = topologyOf(3)

const meta = {
  title: 'Dashboard/Topology refresh',
  decorators: [(Story) => <TooltipProvider><Story /></TooltipProvider>],
  async beforeEach() {
    topology = topologyOf(3)
    const originalFetch = window.fetch
    window.fetch = (input, options) => {
      const path = typeof input === 'string' ? new URL(input, window.location.href).pathname : ''
      if (path === '/api/v1/topology') return Promise.resolve(Response.json(topology))
      if (path === '/api/v1/events') {
        const involvedObject = { kind: 'LynqHub', name: 'web', namespace }
        return Promise.resolve(Response.json({ items: [{ type: 'Normal', reason: 'Synced', message: 'Synced', involvedObject }] }))
      }
      return originalFetch(input, options)
    }
    return () => { window.fetch = originalFetch }
  },
} satisfies Meta
export default meta

type Story = StoryObj<typeof meta>

export const SearchCountAfterNodesAreGone: Story = {
  render: () => <div style={{ height: 600 }}><Topology /></div>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'node customer-3' })
    await userEvent.type(canvas.getByRole('textbox'), 'customer{Enter}{Enter}')
    await expect(await canvas.findByText('3/3', { selector: '.tabular-nums' })).toBeVisible()
    topology = topologyOf(2)
    await userEvent.click(canvasElement.querySelector('.tabler-icon-refresh')!.closest('button')!)
    await expect(await canvas.findByText('2/2', { selector: '.tabular-nums' })).toBeVisible()
    await userEvent.type(canvas.getByRole('textbox'), '{Enter}')
    await expect(await canvas.findByText('1/2', { selector: '.tabular-nums' })).toBeVisible()
  },
}

function Shrinking({ from, to }: { from: { count: number; width: number }; to: { count: number; width: number } }) {
  const [{ count, width }, setSize] = useState(from)
  const [data, setData] = useState(() => topologyOf(count))
  return (
    <div style={{ width, height: 600 }}>
      <RadialClusterView data={data} width={width} height={600} onNodeClick={() => undefined} />
      <button onClick={() => { setSize(to); setData(topologyOf(to.count)) }}>Change</button>
    </div>
  )
}

export const TooltipOfARemovedNode: Story = {
  render: () => <Shrinking from={{ count: 3, width: 600 }} to={{ count: 2, width: 600 }} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const tooltip = canvasElement.querySelector<HTMLElement>('.bg-popover')!
    await userEvent.hover(await canvas.findByRole('button', { name: 'node customer-3' }))
    await expect(tooltip).toBeVisible()
    canvas.getByRole('button', { name: 'Change' }).click() // the pointer stays where it is
    await waitFor(() => expect(canvas.queryByRole('button', { name: 'node customer-3' })).toBeNull())
    await expect(tooltip).not.toBeVisible()
  },
}

function LastHubDeleted() {
  const [data, setData] = useState(() => topologyOf(2))
  return (
    <>
      <RadialClusterView data={data} width={600} height={500} onNodeClick={() => undefined} />
      <button onClick={() => setData({ nodes: [], edges: [] })}>Change</button>
    </>
  )
}

export const NothingLeftAfterTheLastHub: Story = {
  render: () => <LastHubDeleted />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'node customer-1' })
    await userEvent.click(canvas.getByRole('button', { name: 'Change' }))
    await waitFor(() => expect(canvas.queryByRole('button', { name: 'node customer-1' })).toBeNull())
  },
}

// So many nodes that the layout is as large as before: only the view changes.
export const CenteredAfterAResize: Story = {
  render: () => <Shrinking from={{ count: 300, width: 1000 }} to={{ count: 300, width: 600 }} />,
  play: async ({ canvasElement }) => {
    const center = () => canvasElement.querySelector('svg > g')!.getAttribute('transform')
    await waitFor(() => expect(center()).toContain('translate(500,300)'))
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Change' }))
    await waitFor(() => expect(center()).toContain('translate(300,300)'))
  },
}

// The event belongs to the hub of the same name.
export const FormWithoutEvents: Story = {
  render: () => <NodeDetailDrawer node={topologyOf(1).nodes[1]} allNodes={[]} open onClose={() => undefined} />,
  play: async () => {
    const drawer = within(await within(document.body).findByRole('dialog'))
    await userEvent.click(drawer.getByRole('tab', { name: 'Events' }))
    await expect(await drawer.findByText('No events found for this resource')).toBeVisible()
  },
}
