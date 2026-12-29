import type { Meta, StoryObj } from '@storybook/react-vite'
import { MemoryRouter } from 'react-router-dom'
import { expect, within } from 'storybook/test'
import { FormProvider } from '@/contexts/FormContext'
import { HubProvider } from '@/contexts/HubContext'
import { NodeProvider } from '@/contexts/NodeContext'
import { Forms } from '@/pages/Forms'
import { Hubs } from '@/pages/Hubs'
import { Nodes } from '@/pages/Nodes'
import { Overview } from '@/pages/Overview'
import { LoadError } from './LoadError'

const meta = {
  title: 'Dashboard/Load error',
  component: LoadError,
  args: { error: 'the server is currently unable to handle the request' },
} satisfies Meta<typeof LoadError>
export default meta

type Story = StoryObj<typeof meta>

export const Message: Story = {}

// A failed request must not read as an empty cluster.
const onPage = (Page: () => React.ReactNode): Story => ({
  render: () => (
    <MemoryRouter>
      <HubProvider><FormProvider><NodeProvider><Page /></NodeProvider></FormProvider></HubProvider>
    </MemoryRouter>
  ),
  async beforeEach({ args }) {
    const originalFetch = window.fetch
    window.fetch = (input, options) =>
      typeof input === 'string' && input.startsWith('/api/')
        ? Promise.resolve(Response.json({ error: args.error }, { status: 500 }))
        : originalFetch(input, options)
    return () => { window.fetch = originalFetch }
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('alert')).toHaveTextContent(`Error: ${args.error}`)
    await expect(canvas.queryByText(/^No (Hubs|Forms|Nodes) Found$/)).toBeNull()
  },
})

export const OnHubs = onPage(Hubs)
export const OnForms = onPage(Forms)
export const OnNodes = onPage(Nodes)
export const OnOverview = onPage(Overview)
