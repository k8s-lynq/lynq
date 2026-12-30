import type { ComponentType } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { expect, userEvent, within } from 'storybook/test'
import { FormDetail } from './FormDetail'
import { HubDetail } from './HubDetail'

const status = { conditions: [{ type: 'Ready', status: 'True' }] }
const hub = (name: string) => ({
  metadata: { name, namespace: 'apps' },
  spec: {
    source: { syncInterval: '1m', sqlite: { file: 'rows.db', table: name } },
    valueMappings: { uid: 'id', activate: 'active' },
  },
  status,
})
const form = (name: string) => ({
  form: { metadata: { name, namespace: 'apps' }, spec: { hubId: 'web' }, status: { conditions: [{ type: 'Applied', status: 'True' }] } },
  nodes: [],
  variables: [],
  resources: [],
})

let answerSlow = () => {}

const meta = {
  title: 'Dashboard/Detail navigation',
  async beforeEach() {
    const originalFetch = window.fetch
    const slow = new Promise<void>((resolve) => { answerSlow = resolve })
    window.fetch = async (input, options) => {
      const path = typeof input === 'string' ? new URL(input, window.location.href).pathname : ''
      const [, kind, name, rest] = /^\/api\/v1\/(hubs|forms)\/([^/]+)(\/.*)?$/.exec(path) ?? []
      if (!kind) return originalFetch(input, options)
      if (name === 'slow') await slow
      if (rest === '/nodes') return Response.json({ items: [] })
      return Response.json(kind === 'hubs' ? hub(name) : form(name))
    }
    return () => { window.fetch = originalFetch }
  },
} satisfies Meta
export default meta

type Story = StoryObj<typeof meta>

// The answer for the page that was left arrives last.
const lateAnswer = (Page: ComponentType): Story => ({
  render: () => (
    <MemoryRouter initialEntries={['/slow']}>
      <Link to="/fast">Next</Link>
      <Routes><Route path="/:name" element={<Page />} /></Routes>
    </MemoryRouter>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('link', { name: 'Next' }))
    await expect(await canvas.findByRole('heading', { name: 'fast' })).toBeVisible()
    answerSlow()
    await new Promise((resolve) => setTimeout(resolve, 200))
    await expect(canvas.getByRole('heading', { name: 'fast' })).toBeVisible()
  },
})

export const HubAnswerArrivesLate = lateAnswer(HubDetail)
export const FormAnswerArrivesLate = lateAnswer(FormDetail)
