import type { TracesDeps } from './service'
import type { TraceTickResult } from './worker'
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import {
  boxTraces,
  decisionsOf,
  INSTALL_IDENTITY_PORT,
  type OfficialModuleContext,
  type TraceHub,
  type TraceHubPort,
} from 'eigen-sdk/official'
import { TRACE_VALUE_DEF, type TraceValueChoice } from './decision-kinds'
import * as schema from './schema'

/**
 * Live wiring of the traces phone-home (plan/traces-phone-home.md §3), all through the SDK context
 * (imported lazily, so loading the module touches no database): the store is Traces' own tables
 * (schema.ts, mod_traces, ctx.data.db()); the box's trace rows, the core's vocabulary, the release
 * and the owner come from ctx.traces; the Jev gate is ctx.decisions; the install's identity,
 * registration and hub transport are Contribute's, through its port `contribute.install-identity`
 * (looked up at every call: port_unavailable while Contribute is not loaded) — a module never
 * imports another. The central hub itself sends nothing.
 */

/** The makers' hub as Contribute's install identity reaches it (the port is read again on every call). */
async function contributeTraceHub(ctx: OfficialModuleContext): Promise<TraceHub> {
  const identity = () => ctx.ports.get<TraceHubPort>(INSTALL_IDENTITY_PORT)
  const hub = (await identity()).traceHub
  return {
    config: () => hub.config(),
    ready: async () => (await identity()).traceHub.ready(),
    send: async (req) => (await identity()).traceHub.send(req),
    unauthorized: async () => (await identity()).traceHub.unauthorized(),
  }
}

export async function tracesDeps(ctx: OfficialModuleContext): Promise<TracesDeps> {
  const { dbTraceStore } = await import('./db-store')
  return { store: dbTraceStore(drizzle(ctx.data.db(), { schema })), hub: await contributeTraceHub(ctx), now: () => new Date() }
}

/** One Jev decision on an open value, on the company's provider, billed to the owner. */
async function decideValue(ctx: OfficialModuleContext, v: { field: 'tool' | 'model'; value: string }): Promise<TraceValueChoice> {
  const owner = await boxTraces(ctx).companyOwner()
  if (!owner) throw new Error('The company has no owner yet, so open trace values cannot be classified.')
  const r = await ctx.people.asPerson(owner, () =>
    ctx.llm.onCompanyProvider(() => decisionsOf(ctx).decide(TRACE_VALUE_DEF, v, { requestedBy: owner })),
  )
  if (r.outcome !== 'decided') throw new Error(`traces.trace_value was not decided (${r.outcome})`)
  return r.choice
}

/** The makers' own install (the central Contribute board, the contribute-hub module, is on): it sends nothing. */
const CONTRIBUTE_HUB_MODULE_ID = 'contribute-hub'

/**
 * One exporter pass for the job-queue tick (official.ts provides it as the `traces` module tick);
 * one at a time per process. `now` is the tick's clock: only the dev/e2e harness passes one (to
 * skip the settle and build waits), the ticker never does.
 */
let running: Promise<TraceTickResult | null> | null = null
export function tracesTick(ctx: OfficialModuleContext, now?: () => Date): Promise<TraceTickResult | null> {
  running ??= (async () => {
    if (await ctx.activations.get(CONTRIBUTE_HUB_MODULE_ID)) return null
    const { runTraceTick } = await import('./worker')
    const traces = boxTraces(ctx)
    const deps = await tracesDeps(ctx)
    const out = await runTraceTick({
      ...deps,
      read: (source, after, until, limit) => traces.read(source, after, until, limit),
      vocabulary: await traces.vocabulary(),
      decide: (v) => decideValue(ctx, v),
      appVersion: traces.appVersion(),
      eeVersion: null,
      newId: randomUUID,
      ...(now ? { now } : {}),
    })
    if (out.built > 0 || out.sent > 0 || out.stopped > 0) console.info('[traces] tick', out)
    return out
  })().finally(() => {
    running = null
  })
  return running
}
