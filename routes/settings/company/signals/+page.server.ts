import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { randomUUID } from 'node:crypto'
import { pageHost, readerLocale, toolErrorCode } from 'eigen-sdk/official'
import { tracesMessages } from '../../../../messages'
import { requireCompanyManager } from '../../../../members'
import type { Span, TraceSummary } from '../../../../spans'
import type { TraceStats } from '../../../../view'

/**
 * Settings → Company → Traces (plan hubs-to-cloud.md P5): how the product ran for this company,
 * on its own box — the numbers for a period (traces.stats), recent traces (traces.list) and one
 * trace's span tree (traces.get). A client of those registry tools, run as the signed-in owner or
 * admin; filters are the query string (a GET form), so every view is a link.
 */

const FILTERS = ['since', 'until', 'user_id', 'who', 'kind', 'outcome'] as const

/** A date input (YYYY-MM-DD) or an ISO time → an ISO time; a day's `until` is the end of that day. */
function isoOf(v: string | null, endOfDay: boolean): string | null {
  if (!v) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return endOfDay ? new Date(Date.parse(`${v}T00:00:00Z`) + 86_400_000).toISOString() : `${v}T00:00:00.000Z`
  return v
}

export const load = (async (event) => {
  const { locals, url } = event
  const locale = await readerLocale(event)
  const { user } = await requireCompanyManager(locals, tracesMessages.t('traces_only_managers', locale))
  const m = await pageHost().member(user.id)
  const run = <T>(tool: string, input: unknown) =>
    pageHost().run(tool, input, { principal: { id: user.id, kind: 'human', roles: m!.roles }, requestId: randomUUID() }) as Promise<T>
  const q = Object.fromEntries(FILTERS.map((k) => [k, url.searchParams.get(k) || null])) as Record<(typeof FILTERS)[number], string | null>
  const period = { since: isoOf(q.since, false), until: isoOf(q.until, true) }
  const traceId = url.searchParams.get('trace')
  const traceAt = url.searchParams.get('at')
  try {
    const [stats, list, open] = await Promise.all([
      run<TraceStats>('traces.stats', period),
      run<{ traces: TraceSummary[]; total: number; truncated: boolean }>('traces.list', { ...period, user_id: q.user_id, who: q.who, kind: q.kind, outcome: q.outcome, limit: 100 }),
      traceId && traceAt ? run<{ trace: TraceSummary; spans: Span[] }>('traces.get', { id: traceId, at: traceAt }) : Promise.resolve(null),
    ])
    return { filters: q, stats, list, open, error: null, agent: null }
  } catch (err) {
    return {
      filters: q,
      stats: null,
      list: null,
      open: null,
      ...pageHost().errorReport(err, {
        attempted: 'Reading the company’s traces (Settings → Company → Traces)',
        input: { ...q, trace: traceId, at: traceAt },
        plain: (e) => (toolErrorCode(e) !== null && e instanceof Error ? e.message : tracesMessages.t('traces_err_generic', locale)),
        nextSteps: ['traces.stats / traces.list / traces.get (ee-mod-traces view.ts) failed; the sentence says why (a period is at most 90 days, since before until).'],
      }),
    }
  }
}) satisfies PageServerLoad
