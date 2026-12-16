import { z } from 'zod'
import type { ToolDescriptor } from 'eigen-sdk/official'
import { TRACES_MODULE_ID } from './manifest'
import { getTrace, listTraces, TRACE_SOURCES, traceStats, type TraceReader } from './view'

/**
 * traces.* kernel tools (plan hubs-to-cloud.md P5): the company's own traces, read on its own box and
 * never sent anywhere. The same reads as Settings → Company → Traces, so `ee tool run traces.list`
 * and the agent see exactly what the page shows. Owner and admins.
 */

const iso = z.iso.datetime({ offset: true })
const period = {
  since: iso.nullable().default(null).describe('ISO time; default: 7 days before until'),
  until: iso.nullable().default(null).describe('ISO time; default: now. A period is at most 90 days.'),
}
export const listInput = z
  .object({
    ...period,
    who: z.string().min(1).max(64).nullable().default(null).describe('person | agent | coworker | job | ee | kernel (as traces.list reports it)'),
    kind: z.enum(TRACE_SOURCES).nullable().default(null),
    outcome: z.enum(['ok', 'error', 'stopped', 'rolled_back']).nullable().default(null),
    limit: z.number().int().min(1).max(500).default(50),
  })
  .strict()
export const getInput = z.object({ id: z.string().min(1).max(200), at: iso.describe('the trace’s start, as traces.list gives it') }).strict()
export const statsInput = z.object(period).strict()

const ROLES = { roles: ['owner', 'admin'] }

/** `reader`: the core's trace rows (ctx.traces, read again on every call); `now`: the clock. */
export function createTracesTools(opts: { reader: () => TraceReader; now?: () => Date }): ToolDescriptor[] {
  const now = opts.now ?? (() => new Date())
  return [
    {
      name: 'traces.list',
      module: TRACES_MODULE_ID,
      summary:
        'Recent traces of this company (kept on this box, never sent anywhere): when, who started it, kind, what ran, steps, tokens, cost, outcome. Filters since/until (default the last 7 days, at most 90), who, kind, outcome; newest first, limit.',
      auditClass: 'read',
      inputSchema: listInput,
      permission: ROLES,
      handler: async (_ctx, input) => listTraces(opts.reader(), listInput.parse(input), now()),
    },
    {
      name: 'traces.get',
      module: TRACES_MODULE_ID,
      summary: 'One trace as a span tree (co-worker run, job or update at the root; its model and tool calls below): name, duration, outcome, tokens, cost per span. id and at come from traces.list.',
      auditClass: 'read',
      inputSchema: getInput,
      permission: ROLES,
      handler: async (_ctx, input) => getTrace(opts.reader(), getInput.parse(input)),
    },
    {
      name: 'traces.stats',
      module: TRACES_MODULE_ID,
      summary:
        'How this company’s traces went over a period (default the last 7 days, at most 90): trace count, failure rate, average duration, tokens and cost, and the same by model task, tool, model, app version and day (failure rate, average and p95 duration, tokens, cost).',
      auditClass: 'read',
      inputSchema: statsInput,
      permission: ROLES,
      handler: async (_ctx, input) => traceStats(opts.reader(), statsInput.parse(input), now()),
    },
  ]
}
