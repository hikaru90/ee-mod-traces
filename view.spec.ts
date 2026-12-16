import { describe, expect, it } from 'vitest'
import { NAMES, ROWS, T0 } from './fixtures'
import { rowsReader } from './testing'
import { getTrace, listTraces, MAX_ROWS_PER_SOURCE, periodOf, readPeriod, traceStats } from './view'
import type { TraceSourceRow } from 'eigen-sdk/official'

const NOW = new Date('2026-12-11T00:00:00Z')

describe('traces view (plan hubs-to-cloud.md P5)', () => {
  it('a period defaults to the last 7 days and refuses more than 90 or a reversed one', () => {
    expect(periodOf({}, NOW)).toEqual({ since: new Date('2026-12-04T00:00:00Z'), until: NOW })
    expect(() => periodOf({ since: '2026-01-01T00:00:00Z' }, NOW)).toThrow(/at most 90 days/)
    expect(() => periodOf({ since: NOW.toISOString(), until: '2026-12-01T00:00:00Z' }, NOW)).toThrow(/before until/)
  })

  it('lists traces newest first with who, kind, steps, tokens, cost, outcome', async () => {
    const out = await listTraces(rowsReader(ROWS), NAMES, { limit: 50 }, NOW)
    expect(out.traces.map((t) => t.id)).toEqual(['tool_call:t2', 'upgrade:u1', 'r1'])
    expect(out.traces[0]).toMatchObject({ userId: 'u-ben', userName: 'Ben' })
    expect(out.traces[2]).toMatchObject({ userId: 'u-ana', userName: 'Ana', who: 'coworker', kind: 'run', steps: 4, tokensIn: 300, costUsd: 0.05, outcome: 'error' })
    expect(out.truncated).toBe(false)
  })

  it('filters by who, kind and outcome', async () => {
    const r = rowsReader(ROWS)
    expect((await listTraces(r, NAMES, { who: 'person', limit: 50 }, NOW)).traces.map((t) => t.id)).toEqual(['tool_call:t2'])
    expect((await listTraces(r, NAMES, { kind: 'run', limit: 50 }, NOW)).traces.map((t) => t.id)).toEqual(['r1'])
    expect((await listTraces(r, NAMES, { user_id: 'u-ana', limit: 50 }, NOW)).traces.map((t) => t.id)).toEqual(['r1'])
    expect((await listTraces(r, NAMES, { outcome: 'error', limit: 50 }, NOW)).total).toBe(1)
  })

  it('gets one trace as a span tree; an unknown one is not found', async () => {
    const r = rowsReader(ROWS)
    const one = await getTrace(r, NAMES, { id: 'r1', at: T0.toISOString() })
    expect(one.spans).toHaveLength(1)
    expect(one.spans[0]!.children).toHaveLength(3)
    await expect(getTrace(r, NAMES, { id: 'nope', at: T0.toISOString() })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('stats: failure rate over traces, and by task, tool, model, version and day', async () => {
    const s = await traceStats(rowsReader(ROWS), {}, NOW)
    expect(s.traces).toMatchObject({ count: 3, failed: 1 })
    expect(s.by.task).toEqual([expect.objectContaining({ key: 'coworkers.turn', count: 2 })])
    expect(s.by.version.map((v) => v.key).sort()).toEqual(['0.6.3', '0.6.4'])
    expect(s.by.day).toEqual([expect.objectContaining({ key: '2026-12-10' })])
  })

  it('a period with more rows than one answer reads says truncated', async () => {
    const many: TraceSourceRow[] = Array.from({ length: MAX_ROWS_PER_SOURCE + 1 }, (_, i) => ({
      source: 'tool_call', localId: String(i).padStart(6, '0'), userId: null, traceKey: null, at: new Date(T0.getTime() + i), tool: 'x.y', auditClass: 'read', ok: true, via: 'person', durationMs: 1,
    }))
    const out = await readPeriod(rowsReader(many), periodOf({}, NOW), ['tool_call'])
    expect(out.truncated).toBe(true)
    expect(out.rows.length).toBe(MAX_ROWS_PER_SOURCE)
  })
})
