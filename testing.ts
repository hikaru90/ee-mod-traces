import { bindPageHost, type BoxTraceVocabulary, type MemberRole } from 'eigen-sdk/official'

/**
 * Test doubles for the module's own specs (they run against the SDK, never the core).
 *
 * TEST_VOCABULARY: a vocabulary in the core's shape (contracts/sdk/official/box-traces.ts) with the
 * values the specs use — the core's real sets come from ctx.traces.vocabulary() (the host proves
 * their shape; src/lib/traces/enums.ts holds them).
 */
const TRIGGERS = ['mention', 'dm', 'assignment', 'rhythm', 'event'] as const
const STOPS = ['thread_budget', 'daily_cap', 'model_error', 'post_error', 'turn_error', 'interrupted', 'unavailable', 'not_member', 'task_unavailable'] as const
const JOBS = ['overnight_consolidation', 'webhook_delivery', 'company_export'] as const
const STEPS = ['verifying', 'safety-copy', 'backup', 'installing', 'watching', 'rolling-back', 'done'] as const

export const TEST_VOCABULARY: BoxTraceVocabulary = {
  coworkerTriggerKinds: TRIGGERS,
  coworkerStopReasons: STOPS,
  jobTypes: JOBS,
  upgradeSteps: STEPS,
  runKinds: [...TRIGGERS.map((k) => `coworker:${k}`), ...JOBS.map((j) => `job:${j}`), 'upgrade'],
  errorCodes: ['permission_denied', 'invalid_input', ...STOPS, ...STEPS.map((s) => `upgrade_step:${s}`), 'job_failed', 'module_failed', 'other'],
  logContexts: new Set(['coworkers.turn']),
  coreToolNames: new Set(['memory.list_tasks']),
}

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
