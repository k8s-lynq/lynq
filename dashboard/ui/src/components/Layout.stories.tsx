import type { Meta, StoryObj } from '@storybook/react-vite'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { expect, within } from 'storybook/test'
import { LynqProvider } from '@/contexts'
import { Layout } from './Layout'
import { ThemeProvider } from './theme-provider'
import { TooltipProvider } from './ui/tooltip'

const router = () => createMemoryRouter(
  [{ element: <Layout />, children: [{ path: '*', element: <p>Page content</p> }] }],
  { initialEntries: ['/hubs/customers'] },
)

const meta = {
  title: 'Dashboard/Layout',
  parameters: { layout: 'fullscreen' },
  render: () => <ThemeProvider><LynqProvider><TooltipProvider><RouterProvider router={router()} /></TooltipProvider></LynqProvider></ThemeProvider>,
} satisfies Meta
export default meta

type Story = StoryObj<typeof meta>

// In a narrow window the sidebar shows icons only. Every link and button keeps its name.
export const NamesOfTheControls: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const name of ['Overview', 'Topology', 'Nodes', 'Home', 'Documentation', 'GitHub']) {
      await expect(canvas.getByRole('link', { name })).toBeVisible()
    }
    for (const button of canvas.getAllByRole('button')) await expect(button).toHaveAccessibleName()
    const main = canvas.getByRole('main').getBoundingClientRect()
    await expect(main.width).toBeGreaterThan(window.innerWidth / 2)
  },
}
