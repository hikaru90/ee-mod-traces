import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dbTraceStore, type TracesDb } from './db-store'
import * as schema from './schema'

/**
 * The traces store against real Postgres (the test DB with migrations 0201/0204, the tables in the
 * company schema as before adoption; names are unqualified, as on the module's own connection).
 * Skipped without DATABASE_URL. The source reader is the core's now (src/lib/server/traces/source-reader.pg.spec.ts). Rows it makes are removed after; the settings row is restored.
 */

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('traces store (Postgres)', () => {
  let sql: postgres.Sql
  let db: TracesDb
  const batchIds: string[] = []
  let saved: readonly unknown[]

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    db = drizzle(sql, { schema })
    saved = await sql`select * from trace_share_settings`
    await sql`delete from trace_export_cursor where source = 'tool_call'`
  })

  afterAll(async () => {
    if (batchIds.length) await sql`delete from trace_batch where id in ${sql(batchIds)}`
    await sql`delete from trace_value_verdict where value like 'pgspec.%'`
    await sql`delete from trace_export_cursor where source = 'tool_call'`
    if (saved.length === 0) await sql`delete from trace_share_settings`
    await sql.end()
  })

  it('makes the settings row on first read: on, with a salt that stays', async () => {
    const store = dbTraceStore(db)
    const a = await store.settings()
    const b = await store.settings()
    expect(a.enabled).toBe(true)
    expect(a.salt.length).toBeGreaterThan(20)
    expect(b.salt).toBe(a.salt)
  })

  it('writes a batch and its cursors in one go; due → sent → withdrawn', async () => {
    const store = dbTraceStore(db)
    const now = new Date()
    await store.cursor('tool_call', new Date(0))
    const id = randomUUID()
    batchIds.push(id)
    await store.createBatch(
      { id, state: 'pending', spanCount: 2, body: { v: 1 }, withheld: [{ field: 'tool', value: 'a.b' }], attempts: 0, nextAttemptAt: now, lastError: null, createdAt: now, sentAt: null, withdrawnAt: null },
      { tool_call: { at: now, id: 'zzz' } },
    )
    expect((await store.cursor('tool_call', new Date(0))).id).toBe('zzz')
    expect((await store.dueBatches(new Date(now.getTime() + 1), 10)).map((b) => b.id)).toContain(id)
    await store.markSent(id, now)
    expect(await store.markWithdrawn(id, now)).toEqual([id])
    expect((await store.getBatch(id))!).toMatchObject({ state: 'withdrawn', withheld: [{ field: 'tool', value: 'a.b' }] })
  })

  it('pauses the queue, counts its streak and the hourly sends, and puts failed and waiting batches back (never a withdrawn one)', async () => {
    const store = dbTraceStore(db)
    const now = new Date()
    const at = (ms: number) => new Date(now.getTime() + ms)
    const make = async (over: { state: 'pending' | 'failed' | 'withdrawn' | 'sent'; attempts: number; next: Date; sentAt?: Date }) => {
      const id = randomUUID()
      batchIds.push(id)
      await store.createBatch(
        { id, state: over.state, spanCount: 1, body: { v: 1 }, withheld: [], attempts: over.attempts, nextAttemptAt: over.next, lastError: null, createdAt: now, sentAt: null, withdrawnAt: null },
        {},
      )
      if (over.sentAt) await store.markSent(id, over.sentAt)
      return id
    }
    const due = await make({ state: 'pending', attempts: 0, next: at(-1000) })
    const later = await make({ state: 'pending', attempts: 3, next: at(3_600_000) })
    const failed = await make({ state: 'failed', attempts: 0, next: at(-1000) })
    const withdrawn = await make({ state: 'withdrawn', attempts: 0, next: at(-1000) })
    await make({ state: 'pending', attempts: 0, next: at(-1000), sentAt: at(-60_000) })

    expect(await store.pendingStreak()).toBeGreaterThanOrEqual(3)
    expect(await store.sentSince(at(-120_000))).toBeGreaterThanOrEqual(1)
    await store.deferPending(at(60_000))
    expect((await store.getBatch(due))!.nextAttemptAt).toEqual(at(60_000))
    expect((await store.getBatch(later))!.nextAttemptAt).toEqual(at(3_600_000))

    const before = await store.retryable(now)
    expect(before).toBeGreaterThanOrEqual(3)
    expect(await store.retryFailed(now)).toBe(before)
    for (const id of [due, later, failed]) expect((await store.getBatch(id))!).toMatchObject({ state: 'pending', attempts: 0, nextAttemptAt: now })
    expect((await store.getBatch(withdrawn))!.state).toBe('withdrawn')
    expect(await store.retryable(now)).toBe(0)
  })

  it('caches verdicts per (field, value)', async () => {
    const store = dbTraceStore(db)
    await store.verdicts.put({ field: 'tool', value: 'pgspec.one' }, 'usage_meta', new Date())
    const got = await store.verdicts.get([{ field: 'tool', value: 'pgspec.one' }, { field: 'model', value: 'pgspec.one' }])
    expect([...got.values()]).toEqual(['usage_meta'])
  })
})
