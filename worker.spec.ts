import type { TraceSourceRow } from 'eigen-sdk/official'
import type { TraceBatch, TraceCursor, TraceSource, TraceStore } from './store'
import { describe, expect, it, vi } from 'vitest'
import { memoryTraceStore } from './memory-store'
import { TEST_VOCABULARY } from './testing'
import {
  backoffMs,
  BACKOFF_CAP_MS,
  BUILD_EVERY_MS,
  HOLD_UNCLASSIFIED_MS,
  REVOKED,
  runTraceTick,
  SEND_PER_TICK,
  SENDS_PER_HOUR,
  SETTLE_MS,
  TRACE_PATHS,
  type TraceHub,
  type TraceWorkerDeps,
} from './worker'

const T0 = new Date('2026-11-20T10:00:00Z')

/** A fake source table: rows by source, each with its (at, id) cursor; reads honour after/until/limit. */
function table(rows: Array<TraceSourceRow & { cursor: TraceCursor }>) {
  return vi.fn(async (source: TraceSource, after: TraceCursor, until: Date, limit: number) =>
    rows
      .filter((r) => r.source === source)
      .filter((r) => r.cursor.at > after.at || (r.cursor.at.getTime() === after.at.getTime() && r.cursor.id > after.id))
      .filter((r) => r.cursor.at < until)
      .slice(0, limit),
  )
}

const tool = (id: string, at: Date, name = 'memory.list_tasks'): TraceSourceRow & { cursor: TraceCursor } => ({
  source: 'tool_call', localId: id, traceKey: null, at, tool: name, auditClass: 'read', ok: true, via: null, durationMs: 3, cursor: { at, id },
})

function hub(statuses: number[] = []): TraceHub & { sent: Array<{ method: string; path: string; body: string }> } {
  const sent: Array<{ method: string; path: string; body: string }> = []
  return {
    sent,
    config: () => ({ ok: true }),
    ready: async () => ({ ok: true }),
    send: async (req) => {
      sent.push(req)
      const s = statuses.shift() ?? 200
      if (s === 0) throw new Error('ECONNREFUSED')
      return { status: s, text: '' }
    },
    unauthorized: vi.fn(async () => {}),
  }
}

/** A hub that answers by batch id (the body's batch_id); records which batch each POST carried. */
function hubBy(status: (batchId: string) => number): TraceHub & { posted: string[] } {
  const posted: string[] = []
  return {
    posted,
    config: () => ({ ok: true }),
    ready: async () => ({ ok: true }),
    send: async (req) => {
      const id = (JSON.parse(req.body) as { batch_id: string }).batch_id
      posted.push(id)
      const s = status(id)
      return { status: s, text: s === 400 ? 'invalid body: spans.24.log_context: not a log context' : '' }
    },
    unauthorized: vi.fn(async () => {}),
  }
}

const batchId = (i: number) => `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`

/** `n` batches already built and waiting (oldest first), as a backlog or a batch refused before 1.1.0. */
async function backlog(store: TraceStore, n: number, at: Date, over: Partial<TraceBatch> = {}) {
  const ids: string[] = []
  for (let i = 0; i < n; i++) {
    const id = batchId(i)
    await store.createBatch(
      { id, state: 'pending', spanCount: 1, body: { v: 1, batch_id: id, spans: [] }, withheld: [], attempts: 0, nextAttemptAt: at, lastError: null, createdAt: new Date(at.getTime() - n + i), sentAt: null, withdrawnAt: null, ...over },
      {},
    )
    ids.push(id)
  }
  return ids
}

function deps(over: Partial<TraceWorkerDeps> & { clock?: { t: Date } } = {}) {
  const clock = over.clock ?? { t: T0 }
  let n = 0
  const d: TraceWorkerDeps = {
    store: memoryTraceStore(),
    read: table([]),
    hub: hub(),
    decide: vi.fn(async () => 'usage_meta' as const),
    vocabulary: TEST_VOCABULARY,
    appVersion: '0.5.47',
    eeVersion: null,
    now: () => clock.t,
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    ...over,
  }
  return { d, clock }
}

const later = (ms: number) => new Date(T0.getTime() + ms)

describe('runTraceTick (plan/traces-phone-home.md T2)', () => {
  it('first tick only places the cursors (no backfill); rows after that are sent once, never again', async () => {
    const rows = [tool('a', later(-10_000)), tool('b', later(1000)), tool('c', later(2000))]
    const h = hub()
    const { d, clock } = deps({ read: table(rows), hub: h })
    await runTraceTick(d)
    expect(h.sent).toHaveLength(0)
    clock.t = later(2000 + SETTLE_MS + 1)
    const out = await runTraceTick(d)
    expect(out).toMatchObject({ built: 1, spans: 2, sent: 1 })
    expect(h.sent[0]).toMatchObject({ method: 'POST', path: TRACE_PATHS.traces })
    expect(JSON.parse(h.sent[0]!.body).spans).toHaveLength(2)
    clock.t = later(10 * SETTLE_MS)
    await runTraceTick(d)
    expect(h.sent).toHaveLength(1)
  })

  it('switched off: nothing is read, built or sent', async () => {
    const read = table([tool('b', later(1000))])
    const h = hub()
    const { d } = deps({ read, hub: h })
    await d.store.setEnabled(false, 'owner', T0)
    expect(await runTraceTick(d)).toMatchObject({ skipped: 'off' })
    expect(read).not.toHaveBeenCalled()
    expect(h.sent).toHaveLength(0)
  })

  it('a 5xx or no answer backs off (1 min doubling), then sends the same batch', async () => {
    const h = hub([503, 0, 200])
    const { d, clock } = deps({ read: table([tool('b', later(1000))]), hub: h })
    await runTraceTick(d)
    clock.t = later(1000 + SETTLE_MS + 1)
    expect(await runTraceTick(d)).toMatchObject({ retried: 1 })
    const [b] = await d.store.listBatches(5)
    expect(b!.nextAttemptAt.getTime() - clock.t.getTime()).toBe(backoffMs(1))
    clock.t = new Date(b!.nextAttemptAt.getTime())
    expect(await runTraceTick(d)).toMatchObject({ retried: 1 })
    clock.t = new Date((await d.store.getBatch(b!.id))!.nextAttemptAt.getTime())
    expect(await runTraceTick(d)).toMatchObject({ sent: 1 })
    expect(new Set(h.sent.map((s) => s.body)).size).toBe(1)
  })

  it('400 (an older hub cannot read it yet) and 404 (hub endpoint off) back off and the same batch is sent once the hub takes it; never marked failed', async () => {
    const h = hub([400, 404, 200])
    const { d, clock } = deps({ read: table([tool('b', later(1000))]), hub: h })
    await runTraceTick(d)
    clock.t = later(1000 + SETTLE_MS + 1)
    expect(await runTraceTick(d)).toMatchObject({ retried: 1, stopped: 0 })
    const [b] = await d.store.listBatches(1)
    expect(b!).toMatchObject({ state: 'pending', attempts: 1 })
    expect(b!.nextAttemptAt.getTime() - clock.t.getTime()).toBe(backoffMs(1))
    const why = (await d.store.settings()).lastError!
    expect(why).toMatch(/HTTP 400/)
    expect(why).toMatch(/older release/)
    expect(why).toContain(`sent again after ${b!.nextAttemptAt.toISOString()}`)
    clock.t = b!.nextAttemptAt
    expect(await runTraceTick(d)).toMatchObject({ retried: 1 })
    const again = (await d.store.getBatch(b!.id))!
    expect(again).toMatchObject({ state: 'pending', attempts: 2 })
    expect((await d.store.settings()).lastError).toMatch(/HTTP 404.*switched off or not there yet/)
    clock.t = again.nextAttemptAt
    expect(await runTraceTick(d)).toMatchObject({ sent: 1 })
    expect((await d.store.getBatch(b!.id))!.state).toBe('sent')
    expect((await d.store.settings()).lastError).toBeNull()
    expect(h.sent).toHaveLength(3)
    expect(new Set(h.sent.map((s) => s.body)).size).toBe(1)
  })

  it('a hub problem pauses the whole queue: one request per backoff step (not one per tick with another batch), then oldest first', async () => {
    let up = false
    const h = hubBy(() => (up ? 200 : 404))
    const { d, clock } = deps({ hub: h })
    const ids = await backlog(d.store, 12, T0)
    for (let min = 0; min < 60; min++) {
      clock.t = later(min * 60_000)
      await runTraceTick(d)
    }
    // Probes at 0, 1, 3, 7, 15 and 31 min: the backoff doubles for the queue, not per batch.
    expect(h.posted).toHaveLength(6)
    expect(new Set(h.posted)).toEqual(new Set([ids[0]]))
    expect((await d.store.listBatches(100)).every((b) => b.state === 'pending')).toBe(true)
    up = true
    const head = (await d.store.getBatch(ids[0]!))!
    clock.t = head.nextAttemptAt
    expect(await runTraceTick(d)).toMatchObject({ sent: SEND_PER_TICK })
    expect(h.posted.slice(6)).toEqual(ids.slice(0, SEND_PER_TICK))
  })

  it('a long outage caps the pause at 6 h; a batch built meanwhile joins the queue’s streak instead of probing every few minutes', async () => {
    const h = hubBy(() => 503)
    const { d, clock } = deps({ hub: h })
    await backlog(d.store, 3, T0, { attempts: 12 })
    await runTraceTick(d)
    const [head] = await d.store.dueBatches(later(BACKOFF_CAP_MS), 1)
    expect(head!.nextAttemptAt.getTime() - T0.getTime()).toBe(BACKOFF_CAP_MS)
    // A fresh batch (attempts 0) fails once and waits as long as the queue, not 1 minute.
    clock.t = later(60_000)
    await d.store.createBatch(
      { id: batchId(99), state: 'pending', spanCount: 1, body: { v: 1, batch_id: batchId(99), spans: [] }, withheld: [], attempts: 0, nextAttemptAt: clock.t, lastError: null, createdAt: clock.t, sentAt: null, withdrawnAt: null },
      {},
    )
    await runTraceTick(d)
    expect((await d.store.getBatch(batchId(99)))!.nextAttemptAt.getTime() - clock.t.getTime()).toBe(BACKOFF_CAP_MS)
    expect(h.posted).toHaveLength(2)
  })

  it('one batch the hub cannot read does not hold up the others: it backs off alone, newer batches are sent', async () => {
    const ids: string[] = []
    const h = hubBy((id) => (id === ids[0] ? 400 : 200))
    const { d, clock } = deps({ hub: h })
    ids.push(...(await backlog(d.store, 3, T0)))
    expect(await runTraceTick(d)).toMatchObject({ retried: 1, sent: 2 })
    expect((await d.store.getBatch(ids[0]!))!).toMatchObject({ state: 'pending', attempts: 1 })
    expect((await d.store.getBatch(ids[1]!))!.state).toBe('sent')
    expect((await d.store.getBatch(ids[2]!))!.state).toBe('sent')
    // Later the refused one is tried again on its own backoff; a newer batch is not held behind it.
    clock.t = later(30_000)
    await d.store.createBatch(
      { id: batchId(50), state: 'pending', spanCount: 1, body: { v: 1, batch_id: batchId(50), spans: [] }, withheld: [], attempts: 0, nextAttemptAt: clock.t, lastError: null, createdAt: clock.t, sentAt: null, withdrawnAt: null },
      {},
    )
    expect(await runTraceTick(d)).toMatchObject({ sent: 1, retried: 0 })
    expect((await d.store.getBatch(batchId(50)))!.state).toBe('sent')
    expect((await d.store.getBatch(ids[0]!))!.state).toBe('pending')
  })

  it('two refusals in one tick are the hub’s vocabulary, not one batch: the queue pauses', async () => {
    const h = hubBy(() => 400)
    const { d } = deps({ hub: h })
    const ids = await backlog(d.store, 4, T0)
    expect(await runTraceTick(d)).toMatchObject({ retried: 2, sent: 0 })
    expect(h.posted).toEqual(ids.slice(0, 2))
    expect(await d.store.dueBatches(later(59_000), 10)).toEqual([])
  })

  it('a backlog drains within the hourly budget (the hub limit is shared with Contribute)', async () => {
    const h = hubBy(() => 200)
    const { d, clock } = deps({ hub: h })
    await backlog(d.store, 40, T0)
    for (let min = 0; min < 61; min++) {
      clock.t = later(min * 60_000)
      await runTraceTick(d)
    }
    expect(h.posted).toHaveLength(SENDS_PER_HOUR)
    clock.t = later(61 * 60_000)
    expect(await runTraceTick(d)).toMatchObject({ sent: SEND_PER_TICK })
    expect(new Set(h.posted).size).toBe(h.posted.length)
  })

  it('403 stops sending and says the hub refused this install; 401 asks to register again', async () => {
    const h = hub([401, 403])
    const { d, clock } = deps({ read: table([tool('b', later(1000))]), hub: h })
    await runTraceTick(d)
    clock.t = later(1000 + SETTLE_MS + 1)
    await runTraceTick(d)
    expect(h.unauthorized).toHaveBeenCalledTimes(1)
    clock.t = later(1000 + SETTLE_MS + 1 + backoffMs(1))
    expect(await runTraceTick(d)).toMatchObject({ stopped: 1 })
    expect((await d.store.settings()).lastError).toBe(REVOKED)
    expect((await d.store.listBatches(1))[0]!.state).toBe('pending')
  })

  it('an open value the decision model could not check holds the batch (nothing sent, the reason shown); once it answers, the batch goes with the verdict', async () => {
    let up = false
    const decide = vi.fn(async () => {
      if (!up) throw new Error('no decision slot')
      return 'personal_or_content' as const
    })
    const h = hub()
    const { d, clock } = deps({ read: table([tool('b', later(1000), 'jane_doe.push')]), hub: h, decide })
    await runTraceTick(d)
    clock.t = later(1000 + SETTLE_MS + 1)
    const held = await runTraceTick(d)
    expect(held.built).toBe(0)
    expect(h.sent).toHaveLength(0)
    expect(await d.store.listBatches(1)).toHaveLength(0)
    expect((await d.store.settings()).lastError).toMatch(/could not be checked for personal data.*Nothing is sent/)
    up = true
    clock.t = later(1000 + SETTLE_MS + 60_001)
    const out = await runTraceTick(d)
    expect(out).toMatchObject({ built: 1, sent: 1 })
    expect(h.sent[0]!.body).not.toContain('jane_doe')
    expect(JSON.parse(h.sent[0]!.body).spans[0]).toMatchObject({ tool: 'other', outcome: 'ok' })
  })

  it('a decision model that stays down past HOLD_UNCLASSIFIED_MS: the batch goes with the value withheld (never raw) and listed', async () => {
    const decide = vi.fn(async () => {
      throw new Error('no decision slot')
    })
    const h = hub()
    const { d, clock } = deps({ read: table([tool('b', later(1000), 'acme_crm.push')]), hub: h, decide })
    await runTraceTick(d)
    clock.t = later(1000 + SETTLE_MS + 1)
    await runTraceTick(d)
    expect(h.sent).toHaveLength(0)
    clock.t = later(1000 + HOLD_UNCLASSIFIED_MS + 1)
    await runTraceTick(d)
    const [b] = await d.store.listBatches(1)
    expect(b!.withheld).toEqual([{ field: 'tool', value: 'acme_crm.push' }])
    expect(h.sent[0]!.body).not.toContain('acme_crm')
  })

  it('not registered yet: the batch is built and kept, the reason shown, nothing sent', async () => {
    const h = { ...hub(), ready: async () => ({ ok: false as const, revoked: false, message: 'Registering failed' }) }
    const { d, clock } = deps({ read: table([tool('b', later(1000))]), hub: h })
    await runTraceTick(d)
    clock.t = later(1000 + SETTLE_MS + 1)
    expect(await runTraceTick(d)).toMatchObject({ skipped: 'not_ready', built: 1 })
    expect(h.sent).toHaveLength(0)
    expect((await d.store.settings()).lastError).toBe('Registering failed')
  })

  it('builds at most one batch per BUILD_EVERY_MS (the hub limit is shared with Contribute); the rest waits, nothing is lost', async () => {
    const rows = [tool('b', later(1000)), tool('c', later(SETTLE_MS * 3))]
    const h = hub()
    const { d, clock } = deps({ read: table(rows), hub: h })
    await runTraceTick(d)
    clock.t = later(2 * SETTLE_MS)
    expect(await runTraceTick(d)).toMatchObject({ built: 1, spans: 1 })
    clock.t = later(5 * SETTLE_MS)
    expect(await runTraceTick(d)).toMatchObject({ built: 0 })
    clock.t = later(2 * SETTLE_MS + BUILD_EVERY_MS)
    expect(await runTraceTick(d)).toMatchObject({ built: 1, spans: 1 })
    expect(h.sent).toHaveLength(2)
  })

  it('T5: an upgrade outcome and a module breakage are sent as Tier A spans — reason, from and the sentence never', async () => {
    const at = later(1000)
    const rows: Array<TraceSourceRow & { cursor: TraceCursor }> = [
      { source: 'upgrade', localId: 'u1', traceKey: null, at, step: 'watching', ok: false, rolledBack: true, release: 'eigenenterprise-0.5.48-0123456789ab', durationMs: null, cursor: { at, id: 'u1' } },
      { source: 'module_run', localId: 'm1', traceKey: null, at, cursor: { at, id: 'm1' } },
    ]
    const h = hub()
    const { d, clock } = deps({ read: table(rows), hub: h })
    await runTraceTick(d)
    clock.t = later(1000 + SETTLE_MS + 1)
    expect(await runTraceTick(d)).toMatchObject({ sent: 1, spans: 2 })
    const spans = JSON.parse(h.sent[0]!.body).spans
    expect(spans).toEqual([
      expect.objectContaining({ kind: 'upgrade', outcome: 'rolled_back', error_code: 'upgrade_step:watching', app_version: 'eigenenterprise-0.5.48-0123456789ab' }),
      expect.objectContaining({ kind: 'module_run', outcome: 'error', error_code: 'module_failed' }),
    ])
    expect(h.sent[0]!.body).not.toMatch(/reason|"from"|sentence/)
  })
})
