// Product signals as an official module (plan/phase-module-releases.md §10, §11; plan/traces-phone-home.md):
// built by scripts/module-build into modules-dist/traces/<version>/ and loaded by the core's module host at
// boot; it imports only the SDK. Its page (/settings/company/signals, "What was sent") is routes/; its card
// in Settings → Company and its one-time notice on the dashboard are embeds/ (traces.signals-settings,
// traces.signals-notice). Its tables are its own (schema.ts, adopted into mod_traces by the host, reached
// through ctx.data.db()); the box's trace rows, the core's vocabulary and the tick come from ctx.traces,
// the hub transport is Contribute's install identity (its port). Self-seeded (`system`). start() provides
// the exporter pass as the module's job-queue tick; stop() takes it back.
import { authOf, boxTraces, defineOfficialModule, type OfficialModuleContext } from 'eigen-sdk/official'
import { bindTracesContext } from './context'
import { tracesManifest } from './manifest'
import { createTracesTools } from './tools'

let unprovide: (() => void) | null = null

function stop(): void {
  unprovide?.()
  unprovide = null
}

export default defineOfficialModule({
  manifest: tracesManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindTracesContext(ctx)
    return createTracesTools({
      deps: async () => (await import('./live')).tracesDeps(ctx),
      roleOf: (userId) => authOf(ctx).roleOf(userId),
    })
  },
  start: (ctx: OfficialModuleContext) => {
    bindTracesContext(ctx)
    stop()
    unprovide = boxTraces(ctx).provideTick(async (now) => (await import('./live')).tracesTick(ctx, now))
  },
  stop,
})
