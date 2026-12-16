import { desc, eq } from 'drizzle-orm'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import * as schema from './schema'

/**
 * The 1.x sharing tools, deprecated (core contracts/deprecations.ts, since 0.6.4; removed once the
 * window ends with a major coreApi bump). Sharing product signals no longer exists (plan
 * hubs-to-cloud.md D1): nothing here sends or shares anything. The reads answer honestly from what
 * the old tables still hold (what was sent before 2.0); the writes refuse.
 */

export const SHARING_REMOVED = 'Product signals are no longer shared; your traces stay in your company (Settings → Company → Traces).'

export class SharingRemovedError extends Error {
  readonly code = 'removed'
  constructor() {
    super(SHARING_REMOVED)
    this.name = 'SharingRemovedError'
  }
}

export type LegacyDb = PostgresJsDatabase<typeof schema>

export type LegacyBatchRow = {
  id: string
  state: 'pending' | 'sent' | 'failed' | 'withdrawn'
  spanCount: number
  withheldCount: number
  createdAt: string
  sentAt: string | null
  withdrawnAt: string | null
  lastError: string | null
}

const iso = (d: Date | null) => (d ? d.toISOString() : null)

export async function legacySentList(db: LegacyDb, limit: number): Promise<{ removed: string; batches: LegacyBatchRow[] }> {
  const rows = await db.select().from(schema.traceBatch).orderBy(desc(schema.traceBatch.createdAt)).limit(limit)
  return {
    removed: SHARING_REMOVED,
    batches: rows.map((r) => ({
      id: r.id,
      state: r.state,
      spanCount: r.spanCount,
      withheldCount: r.withheld.length,
      createdAt: r.createdAt.toISOString(),
      sentAt: iso(r.sentAt),
      withdrawnAt: iso(r.withdrawnAt),
      lastError: r.lastError,
    })),
  }
}

export async function legacySentGet(db: LegacyDb, id: string) {
  const [r] = await db.select().from(schema.traceBatch).where(eq(schema.traceBatch.id, id))
  if (!r) throw new Error(`No batch ${id}.`)
  return { removed: SHARING_REMOVED, id: r.id, state: r.state, body: r.body, withheld: r.withheld, createdAt: r.createdAt.toISOString(), sentAt: iso(r.sentAt) }
}

/** Sharing is off for good: enabled is false whatever the old row says; lastSentAt is when the last batch went (before 2.0). */
export async function legacySettingsGet(db: LegacyDb) {
  const [r] = await db.select({ lastSentAt: schema.traceShareSettings.lastSentAt }).from(schema.traceShareSettings).limit(1)
  return { enabled: false, removed: SHARING_REMOVED, lastSentAt: iso(r?.lastSentAt ?? null) }
}
