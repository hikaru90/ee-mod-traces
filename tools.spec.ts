import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { ToolContext } from 'eigen-sdk/official'
import { NAMES, ROWS } from './fixtures'
import { bindTestHost, bindTestReaderLocale } from 'eigen-sdk/official/test-kernel'
import { sharingRemoved, type LegacyDb } from './legacy'
import { TRACES_DEPRECATED_TOOL_NAMES, TRACES_TOOL_NAMES } from './manifest'
import { rowsReader } from './testing'
import { createTracesTools } from './tools'

/** The old tables as drizzle reads them: one batch sent before 2.0, the settings row still saying on. */
const BATCH = { id: '00000000-0000-4000-8000-000000000001', state: 'sent', spanCount: 2, withheld: [], body: { v: 1 }, createdAt: new Date('2026-11-20T00:00:00Z'), sentAt: new Date('2026-11-20T00:01:00Z'), withdrawnAt: null, lastError: null }
const chain = (rows: unknown[]) => {
  const q: Record<string, unknown> = {}
  for (const k of ['from', 'orderBy', 'where']) q[k] = () => q
  q.limit = async () => rows
  q.then = (res: (v: unknown) => void) => res(rows)
  return q
}
const legacyDb = { select: (cols?: unknown) => chain(cols ? [{ lastSentAt: BATCH.sentAt }] : [BATCH]) } as unknown as LegacyDb

bindTestHost()
bindTestReaderLocale('en', { people: { 'admin-de': 'de' } })

const ctx = { principal: { id: 'admin-1', kind: 'human', roles: ['admin', 'member'] } } as unknown as ToolContext
const tools = new Map(createTracesTools({ reader: () => rowsReader(ROWS), names: NAMES, legacyDb: async () => legacyDb, now: () => new Date('2026-12-11T00:00:00Z') }).map((t) => [t.name, t]))

describe('traces.* tools (plan hubs-to-cloud.md P5)', () => {
  it('declares exactly the manifest tools; the new ones are reads for owner and admins', () => {
    expect([...tools.keys()]).toEqual([...TRACES_TOOL_NAMES, ...TRACES_DEPRECATED_TOOL_NAMES])
    for (const t of TRACES_TOOL_NAMES.map((n) => tools.get(n)!)) {
      expect(t.auditClass).toBe('read')
      expect(t.permission.roles).toEqual(['owner', 'admin'])
    }
  })

  it('the deprecated 1.x writes always refuse; retry_failed (never released) is gone', async () => {
    for (const n of ['traces.settings_set', 'traces.withdraw', 'traces.notice_seen'])
      await expect(tools.get(n)!.handler(ctx, { enabled: true })).rejects.toThrow(sharingRemoved('en'))
    expect(tools.has('traces.retry_failed')).toBe(false)
  })

  it('the deprecated 1.x reads answer honestly from the old tables: sharing is off for good', async () => {
    expect(await tools.get('traces.settings_get')!.handler(ctx, {})).toEqual({ enabled: false, removed: sharingRemoved('en'), lastSentAt: '2026-11-20T00:01:00.000Z' })
    expect(await tools.get('traces.notice_get')!.handler(ctx, {})).toEqual({ notice: null, removed: sharingRemoved('en') })
    expect(await tools.get('traces.sent_list')!.handler(ctx, {})).toMatchObject({ removed: sharingRemoved('en'), batches: [{ id: BATCH.id, state: 'sent', spanCount: 2 }] })
    expect(await tools.get('traces.sent_get')!.handler(ctx, { id: BATCH.id })).toMatchObject({ body: { v: 1 } })
  })

  it('list → get → stats', async () => {
    const list = (await tools.get('traces.list')!.handler(ctx, { kind: 'run' })) as { traces: Array<{ id: string; at: string; userName: string }> }
    expect(list.traces[0]!.userName).toBe('Ana')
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

  it('refuses and answers in the caller’s language (toolLocale)', async () => {
    const de = { principal: { id: 'admin-de', kind: 'human', roles: ['admin', 'member'] } } as unknown as ToolContext
    await expect(tools.get('traces.withdraw')!.handler(de, {})).rejects.toThrow(sharingRemoved('de'))
    expect(sharingRemoved('de')).toMatch(/nicht mehr geteilt/)
    await expect(tools.get('traces.stats')!.handler(de, { since: '2026-01-01T00:00:00Z' })).rejects.toThrow('Ein Zeitraum umfasst höchstens 90 Tage.')
    await expect(tools.get('traces.stats')!.handler(ctx, { since: '2026-01-01T00:00:00Z' })).rejects.toMatchObject({ code: 'invalid_input', message: 'A period is at most 90 days.' })
    await expect(tools.get('traces.get')!.handler(de, { id: 'nope', at: '2026-12-10T10:00:00.000Z' })).rejects.toMatchObject({ code: 'data_not_found', message: 'Kein Trace nope um 2026-12-10T10:00:00.000Z.' })
    expect(await tools.get('traces.notice_get')!.handler(de, {})).toEqual({ notice: null, removed: sharingRemoved('de') })
  })
})

describe('traces.* activity (the kernel refuses a non-read tool without one)', () => {
  it('every non-read tool, the deprecated refused writes included, says in plain words what it did', () => {
    const writes = [...tools.values()].filter((t) => t.auditClass !== 'read')
    expect(writes.map((t) => t.name).sort()).toEqual(['traces.notice_seen', 'traces.settings_set', 'traces.withdraw'])
    for (const t of writes) {
      expect(typeof t.activity, t.name).toBe('function')
      expect(t.activity!({}, undefined).trim().length, t.name).toBeGreaterThan(0)
    }
  })
})

describe('traces.* deprecated 1.x writes keep their locked 1.x shape (contracts/core-api.lock.json)', () => {
  const inputOf = (name: string) => z.toJSONSchema(tools.get(name)!.inputSchema as z.ZodType, { io: 'input' }) as { properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean }

  it('settings_set: enabled (required) + withdraw; withdraw: batch_id; notice_seen: nothing; audit classes as in 1.x', () => {
    expect(Object.keys(inputOf('traces.settings_set').properties).sort()).toEqual(['enabled', 'withdraw'])
    expect(inputOf('traces.settings_set').required).toEqual(['enabled'])
    expect(Object.keys(inputOf('traces.withdraw').properties)).toEqual(['batch_id'])
    expect(inputOf('traces.notice_seen').properties).toEqual({})
    for (const n of ['traces.settings_set', 'traces.withdraw', 'traces.notice_seen']) expect(inputOf(n).additionalProperties).toBe(false)
    expect(tools.get('traces.settings_set')!.auditClass).toBe('external')
    expect(tools.get('traces.withdraw')!.auditClass).toBe('external')
    expect(tools.get('traces.notice_seen')!.auditClass).toBe('mutate')
  })

  it('accepts the 1.x input and refuses the write in en and de', async () => {
    const de = { principal: { id: 'admin-de', kind: 'human', roles: ['admin', 'member'] } } as unknown as ToolContext
    const calls: [string, unknown][] = [
      ['traces.settings_set', { enabled: false, withdraw: true }],
      ['traces.withdraw', { batch_id: '00000000-0000-4000-8000-000000000001' }],
      ['traces.notice_seen', {}],
    ]
    for (const [n, input] of calls) {
      expect(tools.get(n)!.inputSchema.safeParse(input).success, n).toBe(true)
      await expect(tools.get(n)!.handler(ctx, input)).rejects.toMatchObject({ code: 'invalid_input', message: sharingRemoved('en') })
      await expect(tools.get(n)!.handler(de, input)).rejects.toMatchObject({ code: 'invalid_input', message: sharingRemoved('de') })
    }
  })
})
