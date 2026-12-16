import type { TraceCursor, TraceSourceName, TraceSourceRows } from 'eigen-sdk/official'
import type { Withheld } from './spans'
import type { VerdictCache } from './value-kind'

/** The sources the exporter reads, each through its own cursor (plan/traces-phone-home.md §3). */
export const TRACE_SOURCES = ['llm_call', 'tool_call', 'run', 'job', 'upgrade', 'module_run'] as const satisfies readonly TraceSourceName[]
export type TraceSource = (typeof TRACE_SOURCES)[number]

export type { TraceCursor }

export type TraceSettings = {
  enabled: boolean
  /** Never leaves the box: export ids are HMACs under it. */
  salt: string
  lastSentAt: Date | null
  lastError: string | null
  updatedBy: string | null
  updatedAt: Date
  /** The owner saw the one-time Needs you notice (what is shared, where the switch is); null on new and upgraded installs. */
  noticeSeenAt: Date | null
}

/**
 * `failed`: refused for good by an exporter before 1.1.0 (worker.ts header); nothing writes it now,
 * traces.retry_failed puts such batches back to `pending`.
 */
export const BATCH_STATES = ['pending', 'sent', 'failed', 'withdrawn'] as const
export type BatchState = (typeof BATCH_STATES)[number]

export type TraceBatch = {
  id: string
  state: BatchState
  spanCount: number
  /** The exact JSON body sent (hubTraceBatchV1). */
  body: unknown
  withheld: Withheld[]
  attempts: number
  nextAttemptAt: Date
  lastError: string | null
  createdAt: Date
  sentAt: Date | null
  withdrawnAt: Date | null
}

export type TraceStore = {
  /** The settings row, made on first read (on by default, a fresh salt). */
  settings(): Promise<TraceSettings>
  setEnabled(enabled: boolean, by: string, at: Date): Promise<void>
  setSent(at: Date): Promise<void>
  setLastError(error: string | null, at: Date): Promise<void>
  setNoticeSeen(at: Date): Promise<void>

  /** The cursor of a source; made at `now` on first read (no backfill: only rows after the feature lands). */
  cursor(source: TraceSource, now: Date): Promise<TraceCursor>
  /** A batch and the cursors it advances, in one transaction: a row is in exactly one batch. */
  createBatch(batch: TraceBatch, cursors: Partial<Record<TraceSource, TraceCursor>>): Promise<void>
  dueBatches(now: Date, limit: number): Promise<TraceBatch[]>
  markSent(id: string, at: Date): Promise<void>
  markRetry(id: string, error: string, attempts: number, next: Date): Promise<void>
  /** The queue pauses: every pending batch due before `until` waits until then (attempts unchanged; never moved earlier). */
  deferPending(until: Date): Promise<void>
  /** The most attempts of any pending batch (0 if none): the queue's streak of hub problems. */
  pendingStreak(): Promise<number>
  /** Batches sent at or after `since` (the hourly send budget). */
  sentSince(since: Date): Promise<number>
  /** Batches the hub has not taken after a problem: `failed` ones, and pending ones waiting for a retry (due after `now`). */
  retryable(now: Date): Promise<number>
  /** Those batches (never a withdrawn one) back to pending, due `now`, attempts reset. Returns how many. */
  retryFailed(now: Date): Promise<number>
  /** Withdrawn from the hub: one batch, or (no id) every sent one. Returns the ids. */
  markWithdrawn(id: string | null, at: Date): Promise<string[]>
  listBatches(limit: number): Promise<TraceBatch[]>
  getBatch(id: string): Promise<TraceBatch | null>

  verdicts: VerdictCache
}

/** Rows of one source after its cursor, oldest first, settled before `until` (late commits are not missed). */
export type TraceSourceReader = (source: TraceSource, after: TraceCursor, until: Date, limit: number) => Promise<TraceSourceRows>
