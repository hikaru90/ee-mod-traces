import { bindPageHost, type MemberRole, type TraceCursor, type TraceSourceName, type TraceSourceRow } from 'eigen-sdk/official'
import type { TraceReader } from './view'

/**
 * Test doubles for the module's own specs (they run against the SDK, never the core).
 */

/**
 * Binds an SDK page host for embed / page specs: `roleOf` answers a member's company role (null: not
 * a member); errorReport keeps the plain sentence, as the core's does.
 */
export function bindTestPageHost(roleOf: (userId: string) => Promise<MemberRole | null>, run?: (tool: string, input: unknown) => Promise<unknown>): void {
  bindPageHost({
    member: async (userId) => {
      const role = await roleOf(userId)
      if (!role) return null
      const admin = role === 'owner' || role === 'admin'
      return { id: userId, role, roles: admin ? ['admin', 'member'] : ['member'], admin }
    },
    run: async (tool, input) => {
      if (!run) throw new Error('this test gave no registry')
      return run(tool, input)
    },
    errorReport: (err, ctx) => ({
      error: ctx.plain ? ctx.plain(err) : 'Something went wrong.',
      agent: { attempted: ctx.attempted, ...(ctx.tool ? { tool: ctx.tool } : {}), nextSteps: ctx.nextSteps ?? [] },
    }),
  })
}

/** A reader over fixed rows, as ctx.traces.read answers: after the cursor, before `until`, oldest first, at most `limit`. */
export function rowsReader(rows: TraceSourceRow[]): TraceReader & { calls: Array<{ source: TraceSourceName; after: TraceCursor; until: Date }> } {
  const calls: Array<{ source: TraceSourceName; after: TraceCursor; until: Date }> = []
  return {
    calls,
    read: async (source, after, until, limit) => {
      calls.push({ source, after, until })
      return rows
        .filter((r) => r.source === source)
        .map((r) => ({ ...r, cursor: { at: r.at, id: r.localId } }))
        .filter((r) => (r.at.getTime() > after.at.getTime() || (r.at.getTime() === after.at.getTime() && r.localId > after.id)) && r.at < until)
        .sort((a, b) => a.at.getTime() - b.at.getTime() || a.localId.localeCompare(b.localId))
        .slice(0, limit)
    },
  }
}
