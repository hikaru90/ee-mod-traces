import { describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import SignalsNotice from './+embed.svelte'

// The UI kit's enhance (SvelteKit's, through the SDK) is a no-op here: the specs read markup, they post nothing.
vi.mock('eigen-sdk/official/ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  enhance: () => ({ destroy: () => undefined }),
}))

const NOTICE = { sentence: 'This box shares usage statistics with the eigenEnterprise makers. You can switch it off in Settings → Company.', href: '/settings/company' }

describe('traces.signals-notice embed (plan/traces-phone-home.md §4)', () => {
  it('the owner’s one-time notice: what is shared, Settings to switch it off, and Got it posting this embed’s signalsNoticeSeen', async () => {
    render(SignalsNotice, { data: { notice: NOTICE }, form: null })
    const row = page.getByTestId('dashboard-signals-notice')
    await expect.element(row).toHaveTextContent(/shares usage statistics/)
    await expect.element(row.getByTestId('dashboard-signals-open')).toHaveAttribute('href', '/settings/company')
    expect(row.element().querySelector('form')!.getAttribute('action')).toBe('?/signalsNoticeSeen')
    await expect.element(row.getByTestId('dashboard-signals-seen')).toHaveTextContent('Got it')
  })

  it('no notice: nothing renders', async () => {
    const { container } = render(SignalsNotice, { data: { notice: null }, form: null })
    expect(container.querySelector('[data-testid="dashboard-signals-notice"]')).toBeNull()
  })
})
