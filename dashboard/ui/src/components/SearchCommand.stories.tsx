import type { Meta, StoryObj } from '@storybook/react-vite'
import { MemoryRouter } from 'react-router-dom'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { FormProvider } from '@/contexts/FormContext'
import { HubProvider } from '@/contexts/HubContext'
import { NodeProvider } from '@/contexts/NodeContext'
import { SearchCommand } from './SearchCommand'

const item = (name: string) => ({ metadata: { name, namespace: 'apps' }, spec: {} })
const responses: Record<string, unknown> = {
  '/api/v1/hubs': { items: [item('customers')] },
  '/api/v1/forms': { items: [item('web')] },
  '/api/v1/nodes': { items: Array.from({ length: 60 }, (_, i) => item(`tenant-${i + 1}-web`)) },
}

const meta = {
  title: 'Dashboard/Search',
  component: SearchCommand,
  // No list page is mounted, as on the topology and detail pages.
  render: () => (
    <MemoryRouter>
      <HubProvider><FormProvider><NodeProvider><SearchCommand /></NodeProvider></FormProvider></HubProvider>
    </MemoryRouter>
  ),
  async beforeEach() {
    const originalFetch = window.fetch
    window.fetch = (input, options) => {
      const path = typeof input === 'string' ? new URL(input, window.location.href).pathname : ''
      return path in responses ? Promise.resolve(Response.json(responses[path])) : originalFetch(input, options)
    }
    return () => { window.fetch = originalFetch }
  },
} satisfies Meta<typeof SearchCommand>
export default meta

type Story = StoryObj<typeof meta>

async function openSearch() {
  await userEvent.keyboard('{Control>}k{/Control}')
  return within(await within(document.body).findByRole('dialog', { name: 'Search' }))
}

export const LoadsTheListsWhenItOpens: Story = {
  play: async () => {
    const dialog = await openSearch()
    await expect(await dialog.findByText('customers')).toBeVisible()
    await expect(await dialog.findByText('web')).toBeInTheDocument()
    await expect(await dialog.findByText('+40 more nodes...')).toBeInTheDocument()
  },
}

export const FindsEveryNode: Story = {
  play: async () => {
    const dialog = await openSearch()
    await dialog.findByText('tenant-1-web')
    const input = dialog.getByRole('combobox')
    await userEvent.type(input, 'tenant-57')
    await expect(await dialog.findByText('tenant-57-web')).toBeVisible()
    await userEvent.clear(input)
    await userEvent.type(input, 'tenant')
    await expect(await dialog.findByText('+40 more nodes...')).toBeInTheDocument()
    await userEvent.clear(input)
    await userEvent.type(input, 'nothing-like-it')
    await waitFor(() => expect(dialog.getByText('No results found.')).toBeVisible())
  },
}
