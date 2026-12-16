import { describe, expect, it } from 'vitest'
import type { ToolContext } from 'eigen-sdk/official'
import { ROWS } from './fixtures'
import { TRACES_TOOL_NAMES } from './manifest'
import { rowsReader } from './testing'
import { createTracesTools } from './tools'

const ctx = { principal: { id: 'admin-1', kind: 'human', roles: ['admin', 'member'] } } as unknown as ToolContext
const tools = new Map(createTracesTools({ reader: () => rowsReader(ROWS), now: () => new Date('2026-12-11T00:00:00Z') }).map((t) => [t.name, t]))

describe('traces.* tools (plan hubs-to-cloud.md P5)', () => {
  it('declares exactly the manifest tools: reads, owner and admins', () => {
    expect([...tools.keys()]).toEqual([...TRACES_TOOL_NAMES])
    for (const t of tools.values()) {
      expect(t.auditClass).toBe('read')
      expect(t.permission.roles).toEqual(['owner', 'admin'])
    }
  })

  it('nothing to send: no tool of 1.x is left', () => {
    for (const gone of ['traces.sent_list', 'traces.sent_get', 'traces.settings_get', 'traces.settings_set', 'traces.withdraw', 'traces.notice_get', 'traces.notice_seen', 'traces.retry_failed'])
      expect(tools.has(gone)).toBe(false)
  })

  it('list → get → stats', async () => {
    const list = (await tools.get('traces.list')!.handler(ctx, { kind: 'run' })) as { traces: Array<{ id: string; at: string }> }
    const [t] = list.traces
    const one = (await tools.get('traces.get')!.handler(ctx, { id: t!.id, at: t!.at })) as { trace: { steps: number } }
    expect(one.trace.steps).toBe(4)
    const stats = (await tools.get('traces.stats')!.handler(ctx, {})) as { traces: { count: number } }
    expect(stats.traces.count).toBe(3)
  })

  it('refuses unknown input', async () => {
    await expect(tools.get('traces.list')!.handler(ctx, { limit: 0 })).rejects.toThrow()
    await expect(tools.get('traces.get')!.handler(ctx, { id: 'r1' })).rejects.toThrow()
  })
})
