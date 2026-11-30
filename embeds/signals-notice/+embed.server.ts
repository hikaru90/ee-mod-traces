import type { Actions, PageServerLoad } from '$lib/module-kit/types'
import { fail, redirect } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { getUserRole } from '$lib/server/auth/user-role'
import { errorReport } from '$lib/server/errors/report'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'
import { noticeGet } from '../../service'

/**
 * The traces.signals-notice embed (plan/phase-module-releases.md §11; plan/traces-phone-home.md §4):
 * the owner's one-time notice in the dashboard's Needs you — this box shares product signals, and
 * where the switch is (traces.notice_get). "Got it" (signalsNoticeSeen) is traces.notice_seen as the
 * person, through the registry. `notice` is null for everyone else and once seen.
 */

const tracesDeps = async () => (await import('../../live')).tracesDeps()

/** Overridable in tests. */
export const _noticeDeps: { run: PersonRunner } = { run: personRun }

export const load: PageServerLoad = async ({ locals }) => {
  const user = locals.user
  if (!user) throw redirect(302, '/login')
  const role = await getUserRole(user.id)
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
      const refused = err instanceof KernelError
      if (!refused) console.error('[dashboard] traces.notice_seen failed', err)
      return fail(refused ? 400 : 500, {
        action: 'signalsNoticeSeen' as const,
        ...errorReport(err, {
          attempted: 'Marking the product signals notice seen (Needs you)',
          tool: 'traces.notice_seen',
          input: {},
          plain: (e) => (e instanceof KernelError ? e.message : 'That could not be saved. Try again.'),
          nextSteps: ['traces.notice_seen (modules/traces/tools.ts → modules/traces/service.ts noticeSeen) refused or failed.'],
        }),
      })
    }
  },
}
