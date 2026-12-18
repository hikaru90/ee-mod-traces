import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemberRole } from 'eigen-sdk/official'
import { NAMES, ROWS, T0 } from '../../../../fixtures'
import { bindTestPageHost, rowsReader } from '../../../../testing'
import { createTracesTools } from '../../../../tools'
import { bindTestHost, bindTestReaderLocale } from 'eigen-sdk/official/test-kernel'
import { load } from './+page.server'

bindTestHost()
bindTestReaderLocale('en', { people: { 'u-de': 'de' } })

const roleMock = vi.fn(async (_id: string): Promise<MemberRole | null> => 'admin')
const tools = new Map(createTracesTools({ reader: () => rowsReader(ROWS), names: NAMES, legacyDb: async () => { throw new Error('not read by the page') }, now: () => new Date('2026-12-11T00:00:00Z') }).map((t) => [t.name, t]))
const ran: string[] = []
bindTestPageHost(
  (id) => roleMock(id),
  async (tool, input) => {
    ran.push(tool)
    return tools.get(tool)!.handler({ principal: { id: 'u1', kind: 'human', roles: ['admin'] } } as never, input)
  },
)
const ev = (search = '', id = 'u1') => ({ request: new Request('http://x/'), locals: { user: { id } }, url: new URL(`http://x/settings/company/signals${search}`) })

describe('Settings → Company → Traces (plan hubs-to-cloud.md P5)', () => {
  beforeEach(() => {
    ran.length = 0
    roleMock.mockResolvedValue('admin')
  })

  it('reads through the registry tools: stats and recent traces', async () => {
    const data = (await load(ev() as never)) as { stats: { traces: { count: number } }; list: { traces: unknown[] }; open: null }
    expect(ran.sort()).toEqual(['traces.list', 'traces.stats'])
    expect(data.stats.traces.count).toBe(3)
    expect(data.list.traces).toHaveLength(3)
    expect(data.open).toBeNull()
  })

  it('opens one trace with traces.get and keeps the filters', async () => {
    const data = (await load(ev(`?kind=run&trace=r1&at=${encodeURIComponent(T0.toISOString())}`) as never)) as { open: { trace: { id: string } }; filters: { kind: string } }
    expect(data.open.trace.id).toBe('r1')
    expect(data.filters.kind).toBe('run')
  })

  it('a bad period is shown as an error, not thrown', async () => {
    const data = (await load(ev('?since=2026-01-01&until=2026-12-10') as never)) as { error: string; stats: null }
    expect(data.stats).toBeNull()
    expect(data.error).toMatch(/90 days/)
  })

  it('a member is refused', async () => {
    roleMock.mockResolvedValue('member')
    await expect(load(ev() as never)).rejects.toMatchObject({ status: 403, body: { message: 'Only the owner or an admin can see the company’s traces.' } })
    await expect(load(ev('', 'u-de') as never)).rejects.toMatchObject({ status: 403, body: { message: 'Nur die Inhaberin oder der Inhaber oder ein Admin kann die Traces der Firma sehen.' } })
  })
})
