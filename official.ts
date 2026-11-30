// Product signals as an official module (plan/phase-module-releases.md §10, §11; plan/traces-phone-home.md):
// built by scripts/module-build into modules-dist/traces/<version>/ and loaded by the core's module host at
// boot. Its page (/settings/company/signals, "What was sent") is routes/; its card in Settings → Company
// and its one-time notice on the dashboard are embeds/ (traces.signals-settings, traces.signals-notice).
// Its tables stay in the core's schema (src/lib/server/db/traces.schema.ts). Self-seeded (`system`).
// start() provides the exporter pass as the module's job-queue tick; stop() takes it back.
import { provideModuleTick } from '$lib/server/job-queue/module-ticks'
import { tracesManifest } from './manifest'
import { createTracesTools } from './tools'

let unprovide: (() => void) | null = null

export default {
  manifest: tracesManifest,
  tools: () => createTracesTools(),
  start: () => {
    unprovide = provideModuleTick(tracesManifest.id, async (now) => (await import('./live')).tracesTick(now))
  },
  stop: () => {
    unprovide?.()
    unprovide = null
  },
}
