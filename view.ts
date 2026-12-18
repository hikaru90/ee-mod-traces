import type { Locale } from 'eigen-sdk/official'
import { tracesMessages } from './messages'
import type { BoxTraceServices, TraceSourceName, TraceSourceRow } from 'eigen-sdk/official'
import {
  groupTraces,
  spanTree,
  STATS_DIMENSIONS,
  statsBy,
  summarize,
  versionAt,
  type Span,
  type SpanOutcome,
  type StatsDimension,
  type StatsRow,
  type TraceSummary,
} from './spans'

/**
 * traces.list / traces.get / traces.stats on the company's own rows (plan hubs-to-cloud.md P5): read
 * through ctx.traces.read, page by page, for one period. A period that holds more rows than one
 * read takes says so (`truncated`), never a quiet partial answer.
 */

export const TRACE_SOURCES = ['llm_call', 'tool_call', 'run', 'job', 'upgrade', 'module_run'] as const satisfies readonly TraceSourceName[]

/** Rows per page and per source for one answer. */
const PAGE = 1000
export const MAX_ROWS_PER_SOURCE = 20_000
const DAY = 86_400_000
export const DEFAULT_PERIOD_DAYS = 7
export const MAX_PERIOD_DAYS = 90
/** traces.get reads this long around a trace's start (a co-worker run is read at its end). */
const GET_BEFORE_MS = 3_600_000
const GET_AFTER_MS = DAY

export type TraceReader = Pick<BoxTraceServices, 'read'>
/** Member names by user id (ctx.directory: members, then former members as they read now). */
export type MemberNames = () => Promise<ReadonlyMap<string, string>>

/** A refusal of the traces reads: a catalog key (en/de); the message is English until `in(locale)` writes it for the reader. */
export class TracesError extends Error {
  constructor(
    readonly code: 'invalid_period' | 'not_found',
    readonly key: TracesErrorKey,
    readonly params: Record<string, string | number> = {},
    locale: Locale = 'en',
  ) {
    super(tracesMessages.t(key, locale, params))
    this.name = 'TracesError'
  }

  in(locale: Locale): TracesError {
    return new TracesError(this.code, this.key, this.params, locale)
  }
}

export type TracesErrorKey = 'traces_err_iso' | 'traces_err_order' | 'traces_err_max_days' | 'traces_err_at' | 'traces_err_not_found' | 'traces_err_no_batch'

export type Period = { since: Date; until: Date }

/** since/until (ISO) → a period: until defaults to now, since to 7 days before it; at most 90 days. */
export function periodOf(input: { since?: string | null; until?: string | null }, now: Date): Period {
  const until = input.until ? new Date(input.until) : now
  const since = input.since ? new Date(input.since) : new Date(until.getTime() - DEFAULT_PERIOD_DAYS * DAY)
  if (Number.isNaN(until.getTime()) || Number.isNaN(since.getTime())) throw new TracesError('invalid_period', 'traces_err_iso')
  if (since >= until) throw new TracesError('invalid_period', 'traces_err_order')
  if (until.getTime() - since.getTime() > MAX_PERIOD_DAYS * DAY) throw new TracesError('invalid_period', 'traces_err_max_days', { days: MAX_PERIOD_DAYS })
  return { since, until }
}

/** Every row of the given sources in the period, oldest first per source. */
export async function readPeriod(
  reader: TraceReader,
  period: Period,
  sources: readonly TraceSourceName[] = TRACE_SOURCES,
): Promise<{ rows: TraceSourceRow[]; truncated: boolean }> {
  let truncated = false
  const per = await Promise.all(
    sources.map(async (source) => {
      const out: TraceSourceRow[] = []
      let after = { at: period.since, id: '' }
      for (;;) {
        const page = await reader.read(source, after, period.until, PAGE)
        for (const { cursor: _cursor, ...row } of page) out.push(row as TraceSourceRow)
        if (page.length < PAGE) break
        after = page[page.length - 1]!.cursor
        if (out.length >= MAX_ROWS_PER_SOURCE) {
          if ((await reader.read(source, after, period.until, 1)).length > 0) truncated = true
          break
        }
      }
      return out
    }),
  )
  return { rows: per.flat(), truncated }
}

export type ListInput = {
  since?: string | null
  until?: string | null
  who?: string | null
  user_id?: string | null
  kind?: TraceSourceName | null
  outcome?: SpanOutcome | null
  limit: number
}

export async function listTraces(
  reader: TraceReader,
  names: MemberNames,
  input: ListInput,
  now: Date,
): Promise<{ since: string; until: string; traces: TraceSummary[]; total: number; truncated: boolean }> {
  const period = periodOf(input, now)
  const { rows, truncated } = await readPeriod(reader, period)
  const all = [...groupTraces(rows)].map(([id, g]) => summarize(id, g))
  const matching = all
    .filter((t) => (input.who ? t.who === input.who : true))
    .filter((t) => (input.user_id ? t.userId === input.user_id : true))
    .filter((t) => (input.kind ? t.kind === input.kind : true))
    .filter((t) => (input.outcome ? t.outcome === input.outcome : true))
    .sort((a, b) => b.at.localeCompare(a.at))
  const shown = matching.slice(0, input.limit)
  if (shown.some((t) => t.userId)) {
    const byId = await names()
    for (const t of shown) t.userName = t.userId ? (byId.get(t.userId) ?? null) : null
  }
  return { since: period.since.toISOString(), until: period.until.toISOString(), traces: shown, total: matching.length, truncated }
}

export async function getTrace(reader: TraceReader, names: MemberNames, input: { id: string; at: string }): Promise<{ trace: TraceSummary; spans: Span[] }> {
  const at = new Date(input.at)
  if (Number.isNaN(at.getTime())) throw new TracesError('invalid_period', 'traces_err_at')
  const { rows } = await readPeriod(reader, { since: new Date(at.getTime() - GET_BEFORE_MS), until: new Date(at.getTime() + GET_AFTER_MS) })
  const mine = groupTraces(rows).get(input.id)
  if (!mine) throw new TracesError('not_found', 'traces_err_not_found', { id: input.id, at: input.at })
  const trace = summarize(input.id, mine)
  if (trace.userId) trace.userName = (await names()).get(trace.userId) ?? null
  return { trace, spans: spanTree(mine) }
}

export type TraceStats = {
  since: string
  until: string
  truncated: boolean
  traces: { count: number; failed: number; failureRate: number; durationMsAvg: number | null; tokensIn: number; tokensOut: number; costUsd: number }
  by: Record<StatsDimension, StatsRow[]>
}

export async function traceStats(reader: TraceReader, input: { since?: string | null; until?: string | null }, now: Date): Promise<TraceStats> {
  const period = periodOf(input, now)
  const [{ rows, truncated }, journal] = await Promise.all([
    readPeriod(reader, period),
    // The release a span ran on comes from the update journal, read from its start.
    readPeriod(reader, { since: new Date(0), until: period.until }, ['upgrade']),
  ])
  const version = versionAt(
    journal.rows.flatMap((r) => (r.source === 'upgrade' && r.ok ? [{ at: r.at, release: r.release }] : [])),
  )
  const traces = [...groupTraces(rows)].map(([id, g]) => summarize(id, g))
  const failed = traces.filter((t) => t.outcome === 'error' || t.outcome === 'rolled_back').length
  const by = Object.fromEntries(STATS_DIMENSIONS.map((d) => [d, statsBy(d, rows, version)])) as Record<StatsDimension, StatsRow[]>
  const round = (n: number) => Math.round(n * 1_000_000) / 1_000_000
  return {
    since: period.since.toISOString(),
    until: period.until.toISOString(),
    truncated: truncated || journal.truncated,
    traces: {
      count: traces.length,
      failed,
      failureRate: traces.length ? failed / traces.length : 0,
      durationMsAvg: traces.length ? Math.round(traces.reduce((a, t) => a + t.durationMs, 0) / traces.length) : null,
      tokensIn: traces.reduce((a, t) => a + t.tokensIn, 0),
      tokensOut: traces.reduce((a, t) => a + t.tokensOut, 0),
      costUsd: round(traces.reduce((a, t) => a + t.costUsd, 0)),
    },
    by,
  }
}
