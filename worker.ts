import type { TraceValueChoice } from './decision-kinds'
import type { TraceBatch, TraceCursor, TraceSource, TraceSourceReader, TraceStore } from './store'
import { MAX_SPANS_PER_BATCH, type BoxTraceVocabulary, type TraceHub, type TraceHubResponse, type TraceSourceRow } from 'eigen-sdk/official'
import { toHubSpansV1, traceWireOf, type Withheld } from './spans'
import { TRACE_SOURCES } from './store'
import { classifyOpenValues, openValuesOf, type OpenValue } from './value-kind'

/**
 * The traces exporter on the global job-queue tick (plan/traces-phone-home.md §3, T2). No second
 * write path: it reads the box's own tables after a cursor per source, classifies the batch's
 * open values (Jev gate, T1b), builds Tier A spans with toHubSpansV1, and writes the exact batch
 * with its advanced cursors in one transaction before sending — so a row is never sent twice.
 *
 * Sending, oldest due batch first (batch_id is the hub's idempotency key, so a batch sent again
 * after a lost answer is stored once):
 * - 2xx: sent.
 * - 403: the hub refused this install. Stop; the batch stays waiting (sent if the hub admits the
 *   install again).
 * - Every other answer backs off 1 min doubling to 6 h and the batch is sent again; lastError says
 *   what the hub answered and when it is tried next. 401: register again first. 404: the hub's
 *   trace endpoint is off or not there yet (trace-hub module switched off). 400 / 413 / 422: the
 *   hub cannot read this batch yet — typically a hub on an older release whose vocabulary predates
 *   this box. 429 / 5xx / no answer: the hub is busy or down.
 * - No answer is terminal (owner, 2026-12-16: a switched-off or older hub silently threw away
 *   500+ batches on one.eigenenterprise.app). A batch's body is fixed but the hub changes (switched
 *   on, upgraded), so the box never gives a batch up on its own; nothing is marked `failed` any
 *   more. `failed` rows from before are put back by traces.retry_failed ("Send failed batches
 *   again" in Settings → Company), which also makes every batch waiting for a retry due now.
 *
 * A problem with the hub pauses the whole queue, not one batch: the failing batch backs off from
 * the queue's streak (the most attempts of any waiting batch, + 1) and every waiting batch due
 * before that moves to the same time (deferPending), so an outage is probed about once per backoff
 * step, not once per tick with a different batch. A refusal of one body (400 / 413 / 422) first
 * tries the next due batch in the same tick: if that one is taken, only the refused batch backs off
 * (on its own attempts) and the rest keep going, so a batch the hub never takes delays nothing
 * behind it; a second refusal, or no other batch to tell, pauses the queue. A batch waiting on its
 * backoff never blocks newer ones: dueBatches skips it, building goes on (≤ 1 per BUILD_EVERY_MS).
 *
 * Rate: the hub allows an install 60 requests an hour, shared with Contribute. Building makes at
 * most 4 batches an hour (BUILD_EVERY_MS); sending is capped at SENDS_PER_HOUR (30, half the hub's
 * budget, counted from the batches' sentAt over the last hour) and SEND_PER_TICK (5 a minute). A
 * backlog of 500 batches (e.g. after an outage) therefore drains in about 17 h, ~20 h while the box
 * keeps adding its own ≤ 4 an hour; a 429 on the way pauses the queue like any hub problem.
 * Switched off: nothing is read or sent.
 */

export const TRACE_PATHS = {
  traces: '/api/hub/traces',
  batch: (batchId: string) => `/api/hub/traces/${batchId}`,
} as const

/** Rows younger than this are left for the next tick (a late commit can't slip behind the cursor). */
export const SETTLE_MS = 60_000
export const SEND_PER_TICK = 5
/** At most this many batches sent in any hour: half the hub's per-install 60 an hour, the rest is Contribute's. */
export const SENDS_PER_HOUR = 30
export const HOUR_MS = 60 * 60_000
/**
 * At most one new batch per this interval: the hub's per-install limit (60 requests an hour) is
 * shared with Contribute, so a box builds ≤ 4 batches an hour (≤ 2,000 spans), and catches up after.
 */
export const BUILD_EVERY_MS = 15 * 60_000
export const BACKOFF_BASE_MS = 60_000
export const BACKOFF_CAP_MS = 6 * 60 * 60_000
/** Answers about one body (the hub cannot read it yet), not the hub as a whole: the next batch is tried to tell. */
/**
 * A batch whose open values could not all be classified (the decision model failed) is not built
 * yet: its rows wait behind the cursor and are asked about again on the next tick, so a failed tool
 * keeps its name once the model answers (owner, 2026-12-16: "Ich muss sehen, wenn was schiefgeht"
 * — and no personal data leaves). Nothing is ever sent raw either way. Only when the oldest row has
 * waited this long is the batch built with the unclassified values withheld (null on the wire,
 * listed under withheld), so a decision model that stays down cannot stop every signal.
 */
export const HOLD_UNCLASSIFIED_MS = 6 * 60 * 60_000

export const BODY_REFUSALS: ReadonlySet<number> = new Set([400, 413, 422])

export const backoffMs = (attempts: number) => Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1), BACKOFF_CAP_MS)

export type { TraceHub, TraceHubResponse } from 'eigen-sdk/official'

export type TraceWorkerDeps = {
  store: TraceStore
  read: TraceSourceReader
  hub: TraceHub
  decide: (v: OpenValue) => Promise<TraceValueChoice>
  /** The core's closed sets (ctx.traces.vocabulary()). */
  vocabulary: BoxTraceVocabulary
  appVersion: string
  eeVersion: string | null
  now: () => Date
  newId: () => string
}

export type TraceTickResult = {
  skipped: 'off' | 'not_configured' | 'not_ready' | null
  built: number
  spans: number
  sent: number
  /** Answers that back off (the batch is sent again later). */
  retried: number
  /** 403: the hub refused this install, sending stopped. */
  stopped: number
}

const empty = (skipped: TraceTickResult['skipped']): TraceTickResult => ({ skipped, built: 0, spans: 0, sent: 0, retried: 0, stopped: 0 })

export const hubAnswer = (r: TraceHubResponse) => {
  const detail = r.text.trim().slice(0, 300)
  return `The makers' hub answered HTTP ${r.status}${detail ? `: ${detail}` : ''}`
}
const noAnswer = (err: unknown) => `The makers' hub could not be reached: ${err instanceof Error ? err.message : String(err)}`.slice(0, 400)
export const REVOKED = 'The makers’ hub refused this install (HTTP 403). Nothing more is sent.'

/** Why an answer backs off, in the owner's words (by status; structure, not meaning). */
function whyRetry(status: number): string {
  if (status === 401) return 'This install registers with the hub again.'
  if (status === 404) return 'The hub’s product signals endpoint is switched off or not there yet.'
  if (BODY_REFUSALS.has(status)) return 'The hub cannot read this batch yet — usually a hub on an older release than this box.'
  if (status === 429) return 'Too many requests to the hub for now.'
  return ''
}

/** lastError for an answer that backs off: what the hub answered, and that nothing is dropped. */
export const retryNote = (error: string, next: Date) => `${error} Nothing is dropped: it is sent again after ${next.toISOString()}.`

/** Read every source after its cursor (≤ one batch), classify, build and store the batch. Null: nothing new. */
export async function buildBatch(d: TraceWorkerDeps): Promise<TraceBatch | null> {
  const now = d.now()
  const [last] = await d.store.listBatches(1)
  if (last && now.getTime() - last.createdAt.getTime() < BUILD_EVERY_MS) return null
  const until = new Date(now.getTime() - SETTLE_MS)
  const rows: TraceSourceRow[] = []
  const next: Partial<Record<TraceSource, TraceCursor>> = {}
  for (const source of TRACE_SOURCES) {
    const room = MAX_SPANS_PER_BATCH - rows.length
    if (room <= 0) break
    const after = await d.store.cursor(source, now)
    const got = await d.read(source, after, until, room)
    if (got.length === 0) continue
    for (const { cursor: _c, ...row } of got) rows.push(row as TraceSourceRow)
    next[source] = got[got.length - 1]!.cursor
  }
  if (rows.length === 0) return null
  const settings = await d.store.settings()
  const gate = await classifyOpenValues(openValuesOf(rows, d.vocabulary.coreToolNames), { cache: d.store.verdicts, decide: d.decide, now: d.now })
  if (gate.failures.length > 0) {
    const oldest = Math.min(...rows.map((r) => r.at.getTime()))
    if (now.getTime() - oldest < HOLD_UNCLASSIFIED_MS) {
      // Fail closed: no batch, cursors unchanged; the same rows are classified again next tick.
      const n = gate.failures.length
      await d.store.setLastError(
        `${n} trace value${n === 1 ? '' : 's'} could not be checked for personal data (${gate.failures[0]!.error.slice(0, 200)}). Nothing is sent until the check answers; after ${new Date(oldest + HOLD_UNCLASSIFIED_MS).toISOString()} the batch goes without ${n === 1 ? 'it' : 'them'}.`,
        now,
      )
      return null
    }
  }
  const { spans, withheld } = toHubSpansV1(rows, { appVersion: d.appVersion, eeVersion: d.eeVersion, salt: settings.salt, values: gate.verdicts, vocabulary: d.vocabulary })
  const id = d.newId()
  const body = traceWireOf(d.vocabulary).batch.parse({ v: 1, batch_id: id, spans })
  const seen = new Set<string>()
  const all: Withheld[] = withheld.filter((w) => {
    const k = `${w.field}\u0000${w.value}`
    return seen.has(k) ? false : (seen.add(k), true)
  })
  const batch: TraceBatch = {
    id,
    state: 'pending',
    spanCount: spans.length,
    body,
    withheld: all,
    attempts: 0,
    nextAttemptAt: now,
    lastError: null,
    createdAt: now,
    sentAt: null,
    withdrawnAt: null,
  }
  await d.store.createBatch(batch, next)
  return batch
}

export async function runTraceTick(d: TraceWorkerDeps): Promise<TraceTickResult> {
  const settings = await d.store.settings()
  if (!settings.enabled) return empty('off')
  const config = d.hub.config()
  if (!config.ok) return empty('not_configured')
  const out = empty(null)
  const built = await buildBatch(d)
  if (built) {
    out.built = 1
    out.spans = built.spanCount
  }
  const ready = await d.hub.ready()
  if (!ready.ok) {
    await d.store.setLastError(ready.message, d.now())
    return { ...out, skipped: 'not_ready' }
  }
  const room = Math.min(SEND_PER_TICK, SENDS_PER_HOUR - (await d.store.sentSince(new Date(d.now().getTime() - HOUR_MS))))
  if (room <= 0) return out
  const due = await d.store.dueBatches(d.now(), room)
  let refusedOne = false
  for (const [i, b] of due.entries()) {
    const a = await post(d, b)
    if (a.kind === 'sent') {
      await d.store.markSent(b.id, d.now())
      await d.store.setSent(d.now())
      out.sent++
      continue
    }
    if (a.kind === 'revoked') {
      await d.store.setLastError(REVOKED, d.now())
      out.stopped++
      break
    }
    out.retried++
    if (a.scope === 'body' && !refusedOne && i + 1 < due.length) {
      // The hub could not read this one: maybe only this one. It backs off alone; the next tells.
      refusedOne = true
      await backOff(d, b, b.attempts + 1, a.error)
      continue
    }
    // The hub takes nothing right now: the whole queue waits, from the queue's streak.
    const next = await backOff(d, b, (await d.store.pendingStreak()) + 1, a.error)
    await d.store.deferPending(next)
    break
  }
  return out
}

/** Back a batch off to its next attempt; lastError says what the hub answered and when it is tried again. */
async function backOff(d: TraceWorkerDeps, b: TraceBatch, attempts: number, error: string): Promise<Date> {
  const next = new Date(d.now().getTime() + backoffMs(attempts))
  const note = retryNote(error, next)
  await d.store.markRetry(b.id, note, attempts, next)
  await d.store.setLastError(note, d.now())
  return next
}

type HubAnswer = { kind: 'sent' } | { kind: 'revoked' } | { kind: 'retry'; scope: 'hub' | 'body'; error: string }

/** POST one batch and classify the answer (worker header: only 2xx and 403 are not retried). */
async function post(d: TraceWorkerDeps, b: TraceBatch): Promise<HubAnswer> {
  let res: TraceHubResponse
  try {
    res = await d.hub.send({ method: 'POST', path: TRACE_PATHS.traces, body: JSON.stringify(b.body) })
  } catch (err) {
    return { kind: 'retry', scope: 'hub', error: `${noAnswer(err)}.` }
  }
  if (res.status >= 200 && res.status < 300) return { kind: 'sent' }
  if (res.status === 403) return { kind: 'revoked' }
  if (res.status === 401) await d.hub.unauthorized()
  const why = whyRetry(res.status)
  return { kind: 'retry', scope: BODY_REFUSALS.has(res.status) ? 'body' : 'hub', error: `${hubAnswer(res)}.${why ? ` ${why}` : ''}` }
}
