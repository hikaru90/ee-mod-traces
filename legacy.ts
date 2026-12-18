import { desc, eq } from 'drizzle-orm'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type { Locale } from 'eigen-sdk/official'
import { tracesMessages } from './messages'
import * as schema from './schema'
import { TracesError } from './view'

/**
 * The 1.x sharing tools, deprecated (core contracts/deprecations.ts, since 0.6.4; removed once the
 * window ends with a major coreApi bump). Sharing product signals no longer exists (plan
 * hubs-to-cloud.md D1): nothing here sends or shares anything. The reads answer honestly from what
 * the old tables still hold (what was sent before 2.0); the writes refuse.
 */

/** The removed note in the reader's language (tool callers: toolLocale). */
export const sharingRemoved = (locale: Locale): string => tracesMessages.t('traces_sharing_removed', locale)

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

export async function legacySentList(db: LegacyDb, limit: number, locale: Locale): Promise<{ removed: string; batches: LegacyBatchRow[] }> {
  const rows = await db.select().from(schema.traceBatch).orderBy(desc(schema.traceBatch.createdAt)).limit(limit)
  return {
    removed: sharingRemoved(locale),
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

export async function legacySentGet(db: LegacyDb, id: string, locale: Locale) {
  const [r] = await db.select().from(schema.traceBatch).where(eq(schema.traceBatch.id, id))
  if (!r) throw new TracesError('not_found', 'traces_err_no_batch', { id }).in(locale)
  return { removed: sharingRemoved(locale), id: r.id, state: r.state, body: r.body, withheld: r.withheld, createdAt: r.createdAt.toISOString(), sentAt: iso(r.sentAt) }
}

/** Sharing is off for good: enabled is false whatever the old row says; lastSentAt is when the last batch went (before 2.0). */
export async function legacySettingsGet(db: LegacyDb, locale: Locale) {
  const [r] = await db.select({ lastSentAt: schema.traceShareSettings.lastSentAt }).from(schema.traceShareSettings).limit(1)
  return { enabled: false, removed: sharingRemoved(locale), lastSentAt: iso(r?.lastSentAt ?? null) }
}
