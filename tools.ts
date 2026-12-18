import { z } from 'zod'
import { toolLocale, toolRefusal, type ToolContext, type ToolDescriptor } from 'eigen-sdk/official'
import { TRACES_MODULE_ID } from './manifest'
import { legacySentGet, legacySentList, legacySettingsGet, sharingRemoved, type LegacyDb } from './legacy'
import { tracesMessages } from './messages'
import { getTrace, listTraces, TRACE_SOURCES, TracesError, traceStats, type MemberNames, type TraceReader } from './view'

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
    user_id: z.string().min(1).max(200).nullable().default(null).describe('only traces this member started (userId as traces.list reports it)'),
    who: z.string().min(1).max(64).nullable().default(null).describe('person | agent | coworker | job | ee | kernel (as traces.list reports it)'),
    kind: z.enum(TRACE_SOURCES).nullable().default(null),
    outcome: z.enum(['ok', 'error', 'stopped', 'rolled_back']).nullable().default(null),
    limit: z.number().int().min(1).max(500).default(50),
  })
  .strict()
export const getInput = z.object({ id: z.string().min(1).max(200), at: iso.describe('the trace’s start, as traces.list gives it') }).strict()
export const statsInput = z.object(period).strict()

const ROLES = { roles: ['owner', 'admin'] }

/** The 1.x sharing tools, kept deprecated for the contract window (legacy.ts): honest reads, refused writes, no UI. */
const DEPRECATED = 'Deprecated: sharing product signals was removed (traces are never sent anywhere); use traces.list / traces.get / traces.stats. '
const refuse = async (ctx: ToolContext): Promise<never> => {
  throw toolRefusal('invalid_input', sharingRemoved(await toolLocale(ctx)), { removed: true })
}

/** A traces read in the caller's language: its refusals become the kernel's, written for whoever asked. */
const answer =
  <T>(read: (ctx: ToolContext, input: unknown) => Promise<T>) =>
  async (ctx: ToolContext, input: unknown): Promise<T> => {
    try {
      return await read(ctx, input)
    } catch (err) {
      if (!(err instanceof TracesError)) throw err
      const message = err.in(await toolLocale(ctx)).message
      throw toolRefusal(err.code === 'not_found' ? 'data_not_found' : 'invalid_input', message)
    }
  }

function deprecatedTools(db: () => Promise<LegacyDb>): ToolDescriptor[] {
  // The exact 1.x shapes (contracts/core-api.lock.json): a deprecated tool keeps its input and audit class.
  const empty = z.object({}).strict()
  const settingsSetInput = z
    .object({
      enabled: z.boolean(),
      withdraw: z.boolean().default(false).describe('when switching off: also delete everything sent from the hub'),
    })
    .strict()
  const withdrawInput = z.object({ batch_id: z.uuid().nullable().default(null).describe('one batch, or null for everything sent') }).strict()
  const write = (
    name: string,
    summary: string,
    did: string,
    auditClass: 'mutate' | 'external',
    inputSchema: z.ZodType,
  ): ToolDescriptor => ({
    name,
    module: TRACES_MODULE_ID,
    summary: `${DEPRECATED}${summary} Always refused: ${tracesMessages.t('traces_sharing_removed', 'en')}`,
    auditClass,
    // Never reached (the handler always refuses), but the kernel requires every non-read tool to say what it did.
    activity: () => did,
    inputSchema,
    permission: { roles: ['owner', 'admin'] },
    handler: refuse,
  })
  const sentListInput = z.object({ limit: z.number().int().min(1).max(500).default(50) }).strict()
  const sentGetInput = z.object({ id: z.uuid() }).strict()
  return [
    {
      name: 'traces.sent_list',
      module: TRACES_MODULE_ID,
      summary: `${DEPRECATED}The batches this box sent before 2.0, as kept locally.`,
      auditClass: 'read',
      inputSchema: sentListInput,
      permission: { roles: ['owner', 'admin', 'agent'] },
      handler: answer(async (ctx, input) => legacySentList(await db(), sentListInput.parse(input).limit, await toolLocale(ctx))),
    },
    {
      name: 'traces.sent_get',
      module: TRACES_MODULE_ID,
      summary: `${DEPRECATED}One batch sent before 2.0, as kept locally.`,
      auditClass: 'read',
      inputSchema: sentGetInput,
      permission: { roles: ['owner', 'admin', 'agent'] },
      handler: answer(async (ctx, input) => legacySentGet(await db(), sentGetInput.parse(input).id, await toolLocale(ctx))),
    },
    {
      name: 'traces.settings_get',
      module: TRACES_MODULE_ID,
      summary: `${DEPRECATED}Always enabled: false, with a removed note.`,
      auditClass: 'read',
      inputSchema: empty,
      permission: { roles: ['owner', 'admin', 'agent'] },
      handler: async (ctx) => legacySettingsGet(await db(), await toolLocale(ctx)),
    },
    {
      name: 'traces.notice_get',
      module: TRACES_MODULE_ID,
      summary: `${DEPRECATED}There is no notice any more: always null, with a removed note.`,
      auditClass: 'read',
      inputSchema: empty,
      permission: { roles: ['owner', 'admin', 'agent'] },
      handler: async (ctx) => ({ notice: null, removed: sharingRemoved(await toolLocale(ctx)) }),
    },
    write('traces.settings_set', 'Switched sharing on or off.', 'Changed the traces sharing setting', 'external', settingsSetInput),
    write('traces.withdraw', 'Deleted sent batches from the makers’ hub.', 'Withdrew sent traces', 'external', withdrawInput),
    write('traces.notice_seen', 'Marked the sharing notice seen.', 'Marked the traces notice seen', 'mutate', empty),
  ]
}

/**
 * `reader`: the core's trace rows (ctx.traces, read again on every call); `names`: member names
 * (ctx.directory); `legacyDb`: the old tables, for the deprecated tools only; `now`: the clock.
 */
export function createTracesTools(opts: { reader: () => TraceReader; names: MemberNames; legacyDb: () => Promise<LegacyDb>; now?: () => Date }): ToolDescriptor[] {
  const now = opts.now ?? (() => new Date())
  return [
    {
      name: 'traces.list',
      module: TRACES_MODULE_ID,
      summary:
        'Recent traces of this company (kept on this box, never sent anywhere): when, who started it (userId, userName), kind, what ran, steps, tokens, cost, outcome. Filters since/until (default the last 7 days, at most 90), user_id, who, kind, outcome; newest first, limit.',
      auditClass: 'read',
      inputSchema: listInput,
      permission: ROLES,
      handler: answer(async (_ctx, input) => listTraces(opts.reader(), opts.names, listInput.parse(input), now())),
    },
    {
      name: 'traces.get',
      module: TRACES_MODULE_ID,
      summary: 'One trace as a span tree (co-worker run, job or update at the root; its model and tool calls below): name, duration, outcome, tokens, cost per span. id and at come from traces.list.',
      auditClass: 'read',
      inputSchema: getInput,
      permission: ROLES,
      handler: answer(async (_ctx, input) => getTrace(opts.reader(), opts.names, getInput.parse(input))),
    },
    {
      name: 'traces.stats',
      module: TRACES_MODULE_ID,
      summary:
        'How this company’s traces went over a period (default the last 7 days, at most 90): trace count, failure rate, average duration, tokens and cost, and the same by model task, tool, model, app version and day (failure rate, average and p95 duration, tokens, cost).',
      auditClass: 'read',
      inputSchema: statsInput,
      permission: ROLES,
      handler: answer(async (_ctx, input) => traceStats(opts.reader(), statsInput.parse(input), now())),
    },
    ...deprecatedTools(opts.legacyDb),
  ]
}
