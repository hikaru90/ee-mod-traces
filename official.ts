// Traces as an official module (plan/phase-module-releases.md §10, §11; plan hubs-to-cloud.md P5):
// built by scripts/module-build into modules-dist/traces/<version>/ and loaded by the core's module host
// at boot; it imports only the SDK. Its page (/settings/company/signals, "Traces") is routes/. The rows
// are the core's (ctx.traces.read); nothing leaves the box, so there is no tick and no hub transport.
// Its old tables (schema.ts) stay in mod_traces until the contract release drops them; only the
// deprecated 1.x tools read them (legacy.ts).
import { boxTraces, defineOfficialModule, directoryOf, type OfficialModuleContext } from 'eigen-sdk/official'
import { bindTracesContext } from './context'
import { tracesManifest } from './manifest'
import { createTracesTools } from './tools'

export default defineOfficialModule({
  manifest: tracesManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindTracesContext(ctx)
    return createTracesTools({
      reader: () => boxTraces(ctx),
      names: async () => {
        const d = directoryOf(ctx)
        const [now, former] = await Promise.all([d.memberNames(), d.formerMemberNames()])
        return new Map([...former, ...now])
      },
      legacyDb: async () => {
        const [{ drizzle }, schema] = await Promise.all([import('drizzle-orm/postgres-js'), import('./schema')])
        return drizzle(ctx.data.db(), { schema })
      },
    })
  },
})
