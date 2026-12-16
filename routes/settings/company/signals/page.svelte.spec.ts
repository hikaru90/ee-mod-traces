import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import Page from './+page.svelte'

const stats = {
  since: '2026-12-04T00:00:00.000Z',
  until: '2026-12-11T00:00:00.000Z',
  truncated: false,
  traces: { count: 3, failed: 1, failureRate: 1 / 3, durationMsAvg: 3000, tokensIn: 300, tokensOut: 60, costUsd: 0.05 },
  by: { task: [{ key: 'coworkers.turn', count: 2, failures: 0, failureRate: 0, durationMsAvg: 2500, durationMsP95: 3000, tokensIn: 300, tokensOut: 60, costUsd: 0.05 }], tool: [], model: [], version: [], day: [] },
}
const trace = { id: 'r1', at: '2026-12-10T10:00:00.000Z', endedAt: '2026-12-10T10:00:09.000Z', durationMs: 9000, who: 'coworker', userId: 'u-ana', userName: 'Ana', kind: 'run', name: 'coworker:mention', steps: 4, tokensIn: 300, tokensOut: 60, costUsd: 0.05, outcome: 'error' }
const filters = { user_id: null, since: null, until: null, who: null, kind: null, outcome: null }

describe('Traces page', () => {
  it('shows the totals, recent traces with an Open link, and the by-task table', async () => {
    render(Page, { data: { filters, stats, list: { traces: [trace], total: 1, truncated: false }, open: null, error: null, agent: null } } as never)
    await expect.element(page.getByTestId('traces-totals')).toHaveTextContent('33.3 %')
    await expect.element(page.getByTestId('traces-list')).toHaveTextContent('coworker:mention')
    await expect.element(page.getByTestId('traces-list')).toHaveTextContent('Ana · coworker')
    await expect.element(page.getByRole('link', { name: 'Open' })).toHaveAttribute('href', `/settings/company/signals?trace=r1&at=${encodeURIComponent(trace.at)}`)
    await expect.element(page.getByTestId('traces-by-task')).toHaveTextContent('coworkers.turn')
  })

  it('an open trace shows its span tree', async () => {
    const span = (id: string, kind: string, children: unknown[] = []) => ({ id, kind, name: id, who: null, userId: null, at: trace.at, durationMs: 10, outcome: 'ok', reason: null, model: null, task: null, tool: null, tokensIn: null, tokensOut: null, costUsd: null, children })
    render(Page, { data: { filters, stats, list: { traces: [], total: 0, truncated: false }, open: { trace, spans: [span('run:r1', 'run', [span('llm_call:l1', 'llm_call')])] }, error: null, agent: null } } as never)
    await expect.element(page.getByTestId('traces-open')).toBeVisible()
    expect(page.getByTestId('trace-span').all()).toHaveLength(2)
  })
})
