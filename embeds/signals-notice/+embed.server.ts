import type { Actions, PageServerLoad } from 'eigen-sdk/official/ui/types'
import { randomUUID } from 'node:crypto'
import { fail, redirect } from '@sveltejs/kit'
import { pageHost, toolErrorCode } from 'eigen-sdk/official'
import { tracesContext } from '../../context'
import { noticeGet } from '../../service'

/**
 * The traces.signals-notice embed (plan/phase-module-releases.md §11; plan/traces-phone-home.md §4):
 * the owner's one-time notice in the dashboard's Needs you — this box shares product signals, and
 * where the switch is (traces.notice_get). "Got it" (signalsNoticeSeen) is traces.notice_seen as the
 * person, through the registry (the SDK page host). `notice` is null for everyone else and once seen.
 */

const tracesDeps = async () => (await import('../../live')).tracesDeps(tracesContext())

/** Runs a registry tool as the signed-in member (permission, audit as for any call). */
export type PersonRunner = <T>(user: { id: string }, tool: string, input: unknown) => Promise<T>

const personRun: PersonRunner = async <T>(user: { id: string }, tool: string, input: unknown): Promise<T> => {
  const m = await pageHost().member(user.id)
  if (!m) throw new Error(`No member ${user.id}: the product signals notice is marked seen by a member of the company.`)
  return (await pageHost().run(tool, input, { principal: { id: m.id, kind: 'human', roles: m.roles }, requestId: randomUUID() })) as T
}

/** Overridable in tests. */
export const _noticeDeps: { run: PersonRunner } = { run: personRun }

export const load: PageServerLoad = async ({ locals }) => {
  const user = locals.user
  if (!user) throw redirect(302, '/login')
  const role = (await pageHost().member(user.id))?.role ?? null
  return { notice: (await noticeGet(await tracesDeps(), { id: user.id, isOwner: role === 'owner' })).notice }
}

export const actions: Actions = {
  signalsNoticeSeen: async ({ locals }) => {
    const user = locals.user
    if (!user) throw redirect(302, '/login')
    try {
      await _noticeDeps.run(user, 'traces.notice_seen', {})
      return { action: 'signalsNoticeSeen' as const, ok: true as const }
    } catch (err) {
      const refused = toolErrorCode(err) !== null
      if (!refused) console.error('[dashboard] traces.notice_seen failed', err)
      return fail(refused ? 400 : 500, {
        action: 'signalsNoticeSeen' as const,
        ...pageHost().errorReport(err, {
          attempted: 'Marking the product signals notice seen (Needs you)',
          tool: 'traces.notice_seen',
          input: {},
          plain: (e) => (toolErrorCode(e) !== null && e instanceof Error ? e.message : 'That could not be saved. Try again.'),
          nextSteps: ['traces.notice_seen (modules/traces/tools.ts → modules/traces/service.ts noticeSeen) refused or failed.'],
        }),
      })
    }
  },
}
