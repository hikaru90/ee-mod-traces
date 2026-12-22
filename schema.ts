import { boolean, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/**
 * Unused since 2.0 (plan hubs-to-cloud.md P5: traces are never sent, so no settings, cursors, batches
 * or verdicts): kept in place, nothing reads or writes them. The next release drops them in a
 * `-- ee:contract` migration (expand/contract); until then a rollback to 1.x finds them intact.
 *
 * Traces phone-home, the box side (plan/traces-phone-home.md T2): the module's own tables
 * (plan/phase-module-repos.md R4). Core migrations 0201 and 0204 created them in the company schema
 * before module schemas existed; the host adopts them into mod_traces with their data when it
 * provisions the module (src/lib/server/module-db-adopt.ts), leaving a compatibility view in the
 * company schema for a rollback to an older core. The module reaches them on its own connection
 * (`ctx.data.db()`, search_path mod_traces, so the names here stay unqualified). No foreign key to
 * the core: trace_share_settings.updated_by is a member id without one (no cascade before either),
 * and no other table holds anything about a person, so a member's removal deletes nothing here.
 */

/** The single row (id = 1): on by default (owner, 2026-11-25); `salt` makes export ids and never leaves the box. */
export const traceShareSettings = pgTable('trace_share_settings', {
  id: smallint('id').primaryKey().default(1),
  enabled: boolean('enabled').default(true).notNull(),
  salt: text('salt').notNull(),
  lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
  lastError: text('last_error'),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  /** The owner saw the one-time Needs you notice (migration 0204); null until then, so new and upgraded installs get it. */
  noticeSeenAt: timestamp('notice_seen_at', { withTimezone: true }),
})

/** Where the exporter stands in each source table: (at, id) of the last row it read. */
export const traceExportCursor = pgTable('trace_export_cursor', {
  source: text('source').primaryKey(),
  lastAt: timestamp('last_at', { withTimezone: true }).notNull(),
  lastId: text('last_id').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** Every batch exactly as sent (or to be sent): "What was sent" opens `body`. */
export const traceBatch = pgTable(
  'trace_batch',
  {
    id: uuid('id').primaryKey(),
    state: text('state', { enum: ['pending', 'sent', 'failed', 'withdrawn'] }).notNull(),
    spanCount: integer('span_count').notNull(),
    body: jsonb('body').$type<unknown>().notNull(),
    /** Open values not sent because they could not be classified (field + value, local only). */
    withheld: jsonb('withheld').$type<Array<{ field: string; value: string }>>().default([]).notNull(),
    attempts: integer('attempts').default(0).notNull(),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow().notNull(),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
  },
  (t) => [index('trace_batch_created_idx').on(t.createdAt)],
)

/** Clef's verdict on an open value (T1b), one per distinct (field, value). */
export const traceValueVerdict = pgTable(
  'trace_value_verdict',
  {
    field: text('field').notNull(),
    value: text('value').notNull(),
    verdict: text('verdict', { enum: ['usage_meta', 'personal_or_content'] }).notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.field, t.value], name: 'trace_value_verdict_pk' })],
)
