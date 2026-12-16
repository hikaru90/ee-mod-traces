import type { TracesSettingsView } from '../../service'
import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import SignalsCard from './+embed.svelte'

// The UI kit's enhance (SvelteKit's, through the SDK) is a no-op here: the specs read markup, they post nothing.
vi.mock('eigen-sdk/official/ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  enhance: () => ({ destroy: () => undefined }),
}))

const status = (over: Partial<TracesSettingsView> = {}): TracesSettingsView => ({
  enabled: true,
  hubConfigured: true,
  hubMessage: null,
  lastSentAt: '2026-11-20T10:00:00.000Z',
  lastError: null,
  retryable: 0,
  updatedAt: '2026-11-20T10:00:00.000Z',
  fields: ['kind', 'tool', 'model', 'duration_ms'],
  ...over,
})

describe('traces.signals-settings embed (signals card) (plan/traces-phone-home.md T4)', () => {
  it('says it is on, lists the only fields, links to what was sent; the owner can switch it off', async () => {
    render(SignalsCard, { data: { status: status(), canSwitch: true }, form: null })
    await expect.element(page.getByTestId('signals-enabled')).toHaveTextContent('On')
    await expect.element(page.getByTestId('signals-fields')).toHaveTextContent('kind · tool · model · duration_ms')
    await expect.element(page.getByTestId('signals-sent-link')).toHaveAttribute('href', '/settings/company/signals')
    await expect.element(page.getByTestId('signals-toggle')).toHaveTextContent('Turn product signals off')
  })

  it('an admin sees it read-only: no switch', async () => {
    render(SignalsCard, { data: { status: status(), canSwitch: false }, form: null })
    await expect.element(page.getByTestId('signals-toggle')).not.toBeInTheDocument()
  })

  it('shows why nothing is sent', async () => {
    render(SignalsCard, { data: { status: status({ hubConfigured: false, hubMessage: 'CONTRIBUTE_HUB_URL is not set', lastError: 'HTTP 400' }), canSwitch: true }, form: null })
    await expect.element(page.getByTestId('signals-not-configured')).toHaveTextContent('CONTRIBUTE_HUB_URL is not set')
    await expect.element(page.getByTestId('signals-last-error')).toHaveTextContent('HTTP 400')
  })

  it('batches the hub has not taken: owner and admins can send them again; nothing to send, or off, no button', async () => {
    render(SignalsCard, { data: { status: status({ retryable: 3, lastError: 'HTTP 404' }), canSwitch: false }, form: null })
    await expect.element(page.getByTestId('signals-retry-failed')).toHaveTextContent('Send failed batches again (3)')
  })

  it('no button when nothing waits, or while off', async () => {
    render(SignalsCard, { data: { status: status({ retryable: 0 }), canSwitch: true }, form: null })
    await expect.element(page.getByTestId('signals-retry-failed')).not.toBeInTheDocument()
    render(SignalsCard, { data: { status: status({ enabled: false, retryable: 2 }), canSwitch: true }, form: null })
    await expect.element(page.getByTestId('signals-retry-failed')).not.toBeInTheDocument()
  })

  it('says how many will be sent again; the switch does not claim "Saved."', async () => {
    render(SignalsCard, { data: { status: status(), canSwitch: true }, form: { action: 'retryFailed', ok: true, retried: 4 } })
    await expect.element(page.getByTestId('signals-retry-done')).toHaveTextContent('4 batches will be sent again')
    await expect.element(page.getByText('Saved.')).not.toBeInTheDocument()
  })
})
