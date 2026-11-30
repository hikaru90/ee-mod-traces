import type { TracesDeps } from './service'
import type { TraceTickResult } from './worker'
import { randomUUID } from 'node:crypto'
import { APP_VERSION } from '$lib/app-version'

/**
 * Live wiring of the traces phone-home (plan/traces-phone-home.md §3): the store, the exporter and
 * the Jev gate are Traces'; the install's identity, registration and hub transport are Contribute's,
 * which the core composes for it ($lib/server/traces/contribute-hub) — a module never imports
 * another. The central hub itself sends nothing.
 */

async function db() {
  const { appSql, createScopedDrizzle } = await import('$lib/server/db')
  return createScopedDrizzle(appSql)
}

let depsPromise: Promise<TracesDeps> | null = null

export function tracesDeps(): Promise<TracesDeps> {
  depsPromise ??= (async (): Promise<TracesDeps> => {
    const { dbTraceStore } = await import('./db-store')
    const { contributeTraceHub } = await import('$lib/server/traces/contribute-hub')
    return { store: dbTraceStore(await db()), hub: await contributeTraceHub(), now: () => new Date() }
  })().catch((err) => {
    depsPromise = null
    throw err
  })
  return depsPromise
}

/** One Jev decision on an open value, on the company's provider, billed to the owner. */
async function decideValue(v: { field: 'tool' | 'model'; value: string }) {
  const { decide } = await import('$lib/server/decisions/decide')
  const { tracesTraceValue } = await import('./decision-kinds')
  const { companyOwnerId, onCompanyProvider } = await import('$lib/server/llm/company-provider')
  const { withDbUser } = await import('$lib/server/db')
  const owner = await companyOwnerId()
  if (!owner) throw new Error('The company has no owner yet, so open trace values cannot be classified.')
  const r = await withDbUser(owner, () => onCompanyProvider(() => decide(tracesTraceValue, v, { requestedBy: owner, judge: { none: true } })))
  if (r.outcome !== 'decided') throw new Error(`traces.trace_value was not decided (${r.outcome})`)
  return r.choice
}

/**
 * One exporter pass for the job-queue tick (official.ts provides it as the `traces` module tick);
 * one at a time per process. `now` is the tick's clock: only the dev/e2e harness passes one (to
 * skip the settle and build waits), the ticker never does.
 */
let running: Promise<TraceTickResult | null> | null = null
export function tracesTick(now?: () => Date): Promise<TraceTickResult | null> {
  running ??= (async () => {
    const { isTracesHubInstall } = await import('$lib/server/traces/contribute-hub')
    if (await isTracesHubInstall()) return null
    const { runTraceTick } = await import('./worker')
    const { dbTraceSourceReader } = await import('./db-store')
    const { upgradeTraceRows } = await import('$lib/server/traces/upgrades')
    const deps = await tracesDeps()
    const out = await runTraceTick({
      ...deps,
      read: dbTraceSourceReader(await db(), upgradeTraceRows),
      decide: decideValue,
      appVersion: APP_VERSION,
      eeVersion: null,
      newId: randomUUID,
      ...(now ? { now } : {}),
    })
    if (out.built > 0 || out.sent > 0 || out.failed > 0) console.info('[traces] tick', out)
    return out
  })().finally(() => {
    running = null
  })
  return running
}
