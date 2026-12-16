import type { TraceValueChoice } from './decision-kinds'
import type { Withheld } from './spans'
import type { BatchState, TraceBatch, TraceCursor, TraceSource, TraceStore } from './store'
import { randomBytes } from 'node:crypto'
import { and, asc, count, desc, eq, gt, gte, inArray, lt, lte, max, or } from 'drizzle-orm'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type * as schema from './schema'
import { traceBatch, traceExportCursor, traceShareSettings, traceValueVerdict } from './schema'
import { valueKey, type VerdictCache } from './value-kind'

/** The traces tables (schema.ts): in mod_traces, on the module's own connection (ctx.data.db()). */
export type TracesDb = PostgresJsDatabase<typeof schema>

/** TraceStore over Postgres (schema.ts: migrations 0201/0204, adopted into mod_traces; no RLS). */

type BatchRow = typeof traceBatch.$inferSelect

/** Not taken by the hub after a problem: failed (before 1.1.0), or pending and waiting for a retry. Never withdrawn. */
const retryableAt = (now: Date) => or(eq(traceBatch.state, 'failed'), and(eq(traceBatch.state, 'pending'), gt(traceBatch.nextAttemptAt, now)))

const toBatch = (r: BatchRow): TraceBatch => ({
  id: r.id,
  state: r.state as BatchState,
  spanCount: r.spanCount,
  body: r.body,
  withheld: r.withheld as Withheld[],
  attempts: r.attempts,
  nextAttemptAt: r.nextAttemptAt,
  lastError: r.lastError,
  createdAt: r.createdAt,
  sentAt: r.sentAt,
  withdrawnAt: r.withdrawnAt,
})

function dbVerdictCache(db: TracesDb): VerdictCache {
  return {
    async get(values) {
      const out = new Map<string, TraceValueChoice>()
      if (values.length === 0) return out
      const rows = await db
        .select()
        .from(traceValueVerdict)
        .where(inArray(traceValueVerdict.value, [...new Set(values.map((v) => v.value))]))
      const wanted = new Set(values.map(valueKey))
      for (const r of rows) {
        const k = valueKey({ field: r.field as never, value: r.value })
        if (wanted.has(k)) out.set(k, r.verdict)
      }
      return out
    },
    async put(v, verdict, at) {
      await db
        .insert(traceValueVerdict)
        .values({ field: v.field, value: v.value, verdict, decidedAt: at })
        .onConflictDoUpdate({ target: [traceValueVerdict.field, traceValueVerdict.value], set: { verdict, decidedAt: at } })
    },
  }
}

export function dbTraceStore(db: TracesDb): TraceStore {
  const setSettings = async (patch: Partial<typeof traceShareSettings.$inferInsert>) => {
    const out = await db.update(traceShareSettings).set(patch).where(eq(traceShareSettings.id, 1)).returning({ id: traceShareSettings.id })
    if (out.length === 0) throw new Error('trace_share_settings has no row (settings() makes it)')
  }
  const store: TraceStore = {
    async settings() {
      // The row is made on first read, with a fresh salt; on by default (owner, 2026-11-25).
      await db.insert(traceShareSettings).values({ id: 1, salt: randomBytes(32).toString('base64') }).onConflictDoNothing()
      const [r] = await db.select().from(traceShareSettings).where(eq(traceShareSettings.id, 1)).limit(1)
      if (!r) throw new Error('trace_share_settings has no row after insert')
      return { enabled: r.enabled, salt: r.salt, lastSentAt: r.lastSentAt, lastError: r.lastError, updatedBy: r.updatedBy, updatedAt: r.updatedAt, noticeSeenAt: r.noticeSeenAt }
    },
    async setEnabled(enabled, by, at) {
      await store.settings()
      await setSettings({ enabled, updatedBy: by, updatedAt: at, ...(enabled ? {} : { lastError: null }) })
    },
    setSent: (at) => setSettings({ lastSentAt: at, lastError: null }),
    setLastError: (lastError, at) => setSettings({ lastError, updatedAt: at }),
    async setNoticeSeen(at) {
      await store.settings()
      await setSettings({ noticeSeenAt: at })
    },

    async cursor(source, now) {
      await db.insert(traceExportCursor).values({ source, lastAt: now, lastId: '', updatedAt: now }).onConflictDoNothing()
      const [r] = await db.select().from(traceExportCursor).where(eq(traceExportCursor.source, source)).limit(1)
      if (!r) throw new Error(`trace_export_cursor has no row for ${source}`)
      return { at: r.lastAt, id: r.lastId }
    },
    async createBatch(b, cursors) {
      await db.transaction(async (tx) => {
        await tx.insert(traceBatch).values({
          id: b.id,
          state: b.state,
          spanCount: b.spanCount,
          body: b.body,
          withheld: b.withheld,
          attempts: b.attempts,
          nextAttemptAt: b.nextAttemptAt,
          lastError: b.lastError,
          createdAt: b.createdAt,
        })
        for (const [source, c] of Object.entries(cursors) as Array<[TraceSource, TraceCursor]>) {
          await tx
            .update(traceExportCursor)
            .set({ lastAt: c.at, lastId: c.id, updatedAt: b.createdAt })
            .where(eq(traceExportCursor.source, source))
        }
      })
    },
    async dueBatches(now, limit) {
      const rows = await db
        .select()
        .from(traceBatch)
        .where(and(eq(traceBatch.state, 'pending'), lte(traceBatch.nextAttemptAt, now)))
        .orderBy(asc(traceBatch.createdAt))
        .limit(limit)
      return rows.map(toBatch)
    },
    async markSent(id, at) {
      await db.update(traceBatch).set({ state: 'sent', sentAt: at, lastError: null }).where(eq(traceBatch.id, id))
    },
    async markRetry(id, error, attempts, next) {
      await db.update(traceBatch).set({ lastError: error, attempts, nextAttemptAt: next }).where(eq(traceBatch.id, id))
    },
    async deferPending(until) {
      await db
        .update(traceBatch)
        .set({ nextAttemptAt: until })
        .where(and(eq(traceBatch.state, 'pending'), lt(traceBatch.nextAttemptAt, until)))
    },
    async pendingStreak() {
      const [r] = await db.select({ n: max(traceBatch.attempts) }).from(traceBatch).where(eq(traceBatch.state, 'pending'))
      return r?.n ?? 0
    },
    async sentSince(since) {
      const [r] = await db.select({ n: count() }).from(traceBatch).where(gte(traceBatch.sentAt, since))
      return r?.n ?? 0
    },
    async retryable(now) {
      const [r] = await db.select({ n: count() }).from(traceBatch).where(retryableAt(now))
      return r?.n ?? 0
    },
    async retryFailed(now) {
      const rows = await db
        .update(traceBatch)
        .set({ state: 'pending', attempts: 0, nextAttemptAt: now })
        .where(retryableAt(now))
        .returning({ id: traceBatch.id })
      return rows.length
    },
    async markWithdrawn(id, at) {
      const rows = await db
        .update(traceBatch)
        .set({ state: 'withdrawn', withdrawnAt: at })
        .where(id === null ? eq(traceBatch.state, 'sent') : and(eq(traceBatch.state, 'sent'), eq(traceBatch.id, id)))
        .returning({ id: traceBatch.id })
      return rows.map((r) => r.id)
    },
    async listBatches(limit) {
      return (await db.select().from(traceBatch).orderBy(desc(traceBatch.createdAt)).limit(limit)).map(toBatch)
    },
    async getBatch(id) {
      const [r] = await db.select().from(traceBatch).where(eq(traceBatch.id, id)).limit(1)
      return r ? toBatch(r) : null
    },
    verdicts: dbVerdictCache(db),
  }
  return store
}
