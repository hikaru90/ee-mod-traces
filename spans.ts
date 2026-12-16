import type { TraceSourceName, TraceSourceRow } from 'eigen-sdk/official'

/**
 * The company's own traces, read on its own box (plan hubs-to-cloud.md D1, P5): a company's traces
 * are never sent anywhere (traces 2.0 has no exporter). The core hands over its trace rows through
 * ctx.traces.read (model calls, tool calls, co-worker runs, jobs, module breakages, ee updates);
 * these pure functions turn them into spans, traces (rows sharing a trace key: an activity_call_log
 * group_id, a run, a job) and the numbers traces.stats shows. Values stay as the box has them: the
 * view is the company's own, so nothing is gated or hashed.
 */

export type SpanOutcome = 'ok' | 'error' | 'stopped' | 'rolled_back'
/** Worst first: a trace's outcome is the worst of its spans. */
const OUTCOME_RANK: Record<SpanOutcome, number> = { error: 3, rolled_back: 2, stopped: 1, ok: 0 }

export type Span = {
  id: string
  kind: TraceSourceName
  /** What ran: the co-worker trigger, the model task (or model), the tool, the job type, the update step. */
  name: string | null
  /** Who started it, as far as the row says: a person, an agent, a co-worker, a job, ee. */
  who: string | null
  /** The member the row names (ctx.traces userId), null when it names none. */
  userId: string | null
  at: string
  durationMs: number | null
  outcome: SpanOutcome
  /** Why it did not end ok, when the row says (a co-worker stop reason, an update step). */
  reason: string | null
  model: string | null
  task: string | null
  tool: string | null
  tokensIn: number | null
  tokensOut: number | null
  costUsd: number | null
  children: Span[]
}

export type TraceSummary = {
  id: string
  /** The trace's first span (ISO time); traces.get reads around it. */
  at: string
  endedAt: string
  durationMs: number
  who: string | null
  /** The member who started it (the root span's, else the first span naming one). */
  userId: string | null
  /** Their name as the directory has it now (traces.list fills it); null without a userId. */
  userName: string | null
  kind: TraceSourceName
  name: string | null
  steps: number
  tokensIn: number
  tokensOut: number
  costUsd: number
  outcome: SpanOutcome
}

export const traceKeyOf = (row: TraceSourceRow): string => row.traceKey ?? `${row.source}:${row.localId}`

const ROOT_KINDS: readonly TraceSourceName[] = ['run', 'job', 'upgrade', 'module_run']

export function outcomeOf(r: TraceSourceRow): SpanOutcome {
  switch (r.source) {
    case 'run':
      return r.status === 'failed' ? 'error' : r.status === 'stopped' || r.stopReason ? 'stopped' : 'ok'
    case 'llm_call':
      return r.outcome === 'error' ? 'error' : r.outcome === 'cut_short' ? 'stopped' : 'ok'
    case 'tool_call':
    case 'job':
      return r.ok ? 'ok' : 'error'
    case 'upgrade':
      return r.ok ? 'ok' : r.rolledBack ? 'rolled_back' : 'error'
    case 'module_run':
      return 'error'
  }
}

export function toSpan(r: TraceSourceRow): Span {
  const base = {
    id: `${r.source}:${r.localId}`,
    kind: r.source,
    userId: r.userId,
    at: r.at.toISOString(),
    durationMs: 'durationMs' in r ? r.durationMs : null,
    outcome: outcomeOf(r),
    reason: null,
    model: null,
    task: null,
    tool: null,
    tokensIn: null,
    tokensOut: null,
    costUsd: null,
    children: [],
  } satisfies Omit<Span, 'name' | 'who'>
  switch (r.source) {
    case 'run':
      return { ...base, name: `coworker:${r.triggerKind}`, who: 'coworker', reason: r.stopReason, costUsd: r.costUsd }
    case 'llm_call':
      return { ...base, name: r.task ?? r.model, who: null, model: r.model, task: r.task, tokensIn: r.tokensIn, tokensOut: r.tokensOut, costUsd: r.costUsd }
    case 'tool_call':
      return { ...base, name: r.tool, who: r.via ?? 'person', tool: r.tool }
    case 'job':
      return { ...base, name: `job:${r.jobType}`, who: 'job' }
    case 'upgrade':
      return { ...base, name: `upgrade:${r.step}`, who: 'ee', reason: r.ok ? null : r.step }
    case 'module_run':
      return { ...base, name: 'module_failed', who: 'kernel' }
  }
}

const worst = (a: SpanOutcome, b: SpanOutcome): SpanOutcome => (OUTCOME_RANK[b] > OUTCOME_RANK[a] ? b : a)
const endOf = (s: Span): number => Date.parse(s.at) + (s.durationMs ?? 0)

/** Rows grouped by trace key, each group oldest first. */
export function groupTraces(rows: readonly TraceSourceRow[]): Map<string, TraceSourceRow[]> {
  const out = new Map<string, TraceSourceRow[]>()
  for (const r of rows) {
    const k = traceKeyOf(r)
    const g = out.get(k)
    if (g) g.push(r)
    else out.set(k, [r])
  }
  for (const g of out.values()) g.sort((a, b) => a.at.getTime() - b.at.getTime())
  return out
}

/** One trace's span tree: a run / job / update / module breakage is the root, every other row its child; without one, the rows are siblings. */
export function spanTree(rows: readonly TraceSourceRow[]): Span[] {
  const spans = [...rows].sort((a, b) => a.at.getTime() - b.at.getTime()).map(toSpan)
  const root = spans.find((s) => ROOT_KINDS.includes(s.kind))
  if (!root) return spans
  root.children = spans.filter((s) => s !== root)
  return [root]
}

export function summarize(id: string, rows: readonly TraceSourceRow[]): TraceSummary {
  const spans = [...rows].sort((a, b) => a.at.getTime() - b.at.getTime()).map(toSpan)
  const root = spans.find((s) => ROOT_KINDS.includes(s.kind)) ?? spans[0]!
  const start = Math.min(...spans.map((s) => Date.parse(s.at)))
  const end = Math.max(...spans.map(endOf))
  const llm = spans.filter((s) => s.kind === 'llm_call')
  const sum = (xs: Array<number | null>) => xs.reduce<number>((a, x) => a + (x ?? 0), 0)
  // A co-worker run carries its own total cost (its model calls included): never count both.
  const runCost = root.kind === 'run' ? root.costUsd : null
  return {
    id,
    at: new Date(start).toISOString(),
    endedAt: new Date(end).toISOString(),
    durationMs: end - start,
    who: root.who ?? spans.find((s) => s.who)?.who ?? null,
    userId: root.userId ?? spans.find((s) => s.userId)?.userId ?? null,
    userName: null,
    kind: root.kind,
    name: root.name,
    steps: spans.length,
    tokensIn: sum(llm.map((s) => s.tokensIn)),
    tokensOut: sum(llm.map((s) => s.tokensOut)),
    costUsd: Math.round((runCost ?? sum(llm.map((s) => s.costUsd))) * 1_000_000) / 1_000_000,
    outcome: spans.map((s) => s.outcome).reduce(worst, 'ok'),
  }
}

export const STATS_DIMENSIONS = ['task', 'tool', 'model', 'version', 'day'] as const
export type StatsDimension = (typeof STATS_DIMENSIONS)[number]

export type StatsRow = {
  key: string | null
  count: number
  failures: number
  failureRate: number
  durationMsAvg: number | null
  durationMsP95: number | null
  tokensIn: number
  tokensOut: number
  costUsd: number
}

/**
 * The release a moment ran on: the last ee update that ended ok at or before it (the update journal is
 * read from the start); null before the first one the journal has.
 */
export function versionAt(updates: ReadonlyArray<{ at: Date; release: string }>): (t: Date) => string | null {
  const sorted = [...updates].sort((a, b) => a.at.getTime() - b.at.getTime())
  return (t) => {
    let v: string | null = null
    for (const u of sorted) {
      if (u.at.getTime() > t.getTime()) break
      v = u.release
    }
    return v
  }
}

function keyOf(dim: StatsDimension, r: TraceSourceRow, version: (t: Date) => string | null): string | null | undefined {
  switch (dim) {
    case 'task':
      return r.source === 'llm_call' ? r.task : undefined
    case 'model':
      return r.source === 'llm_call' ? r.model : undefined
    case 'tool':
      return r.source === 'tool_call' ? r.tool : undefined
    case 'version':
      return version(r.at)
    case 'day':
      return r.at.toISOString().slice(0, 10)
  }
}

const p95 = (xs: number[]): number | null => {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)]!
}

/** Spans grouped by one dimension (task / model: model calls; tool: tool calls; version / day: every span), busiest first (day: oldest first). */
export function statsBy(dim: StatsDimension, rows: readonly TraceSourceRow[], version: (t: Date) => string | null): StatsRow[] {
  const groups = new Map<string | null, Span[]>()
  for (const r of rows) {
    const k = keyOf(dim, r, version)
    if (k === undefined) continue
    const g = groups.get(k)
    if (g) g.push(toSpan(r))
    else groups.set(k, [toSpan(r)])
  }
  const out = [...groups.entries()].map(([key, spans]): StatsRow => {
    const failures = spans.filter((s) => s.outcome === 'error' || s.outcome === 'rolled_back').length
    const durations = spans.map((s) => s.durationMs).filter((d): d is number => d != null)
    return {
      key,
      count: spans.length,
      failures,
      failureRate: failures / spans.length,
      durationMsAvg: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
      durationMsP95: p95(durations),
      tokensIn: spans.reduce((a, s) => a + (s.tokensIn ?? 0), 0),
      tokensOut: spans.reduce((a, s) => a + (s.tokensOut ?? 0), 0),
      costUsd: Math.round(spans.reduce((a, s) => a + (s.kind === 'llm_call' ? (s.costUsd ?? 0) : 0), 0) * 1_000_000) / 1_000_000,
    }
  })
  return dim === 'day' ? out.sort((a, b) => String(a.key).localeCompare(String(b.key))) : out.sort((a, b) => b.count - a.count)
}
