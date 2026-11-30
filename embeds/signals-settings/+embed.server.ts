import type { Actions, PageServerLoad } from '$lib/module-kit/types'
import { fail } from '@sveltejs/kit'
import { requireCapability } from '$lib/server/auth/require-capability'
import { errorReport, refusalReport } from '$lib/server/errors/report'
import { settingsGet, settingsSet, TracesError } from '../../service'

/**
 * The traces.signals-settings embed (plan/phase-module-releases.md §11; plan/traces-phone-home.md §4):
 * the product signals card the core's Settings → Company page places. Owner and admins see it (the
 * host page's company.manage); only the owner switches (setSignals = traces.settings_set).
 */

const REASON = 'Only the owner or an admin can change the company name and logo.'
const ATTEMPTED = 'Turning product signals to the makers on or off (Settings → Company)'
const WHERE = 'settingsSet (modules/traces/service.ts, the traces.settings_set tool)'

const tracesDeps = async () => (await import('../../live')).tracesDeps()

export const load: PageServerLoad = async ({ locals }) => {
  const { role } = await requireCapability(locals, 'company.manage', REASON)
  return { status: await settingsGet(await tracesDeps()), canSwitch: role === 'owner' }
}

export const actions: Actions = {
  setSignals: async ({ locals, request }) => {
    const { user, role } = await requireCapability(locals, 'company.manage', REASON)
    const form = await request.formData()
    const enabled = form.get('enabled')
    if (enabled !== 'on' && enabled !== 'off')
      return fail(400, {
        action: 'setSignals',
        ...refusalReport('Choose on or off.', {
          attempted: ATTEMPTED,
          input: { enabled },
          nextSteps: [`${WHERE} refused the request before anything was saved; the sentence says why.`],
        }),
      })
    const input = { enabled: enabled === 'on', withdraw: form.get('withdraw') === 'on' }
    try {
      await settingsSet(await tracesDeps(), { id: user.id, isOwner: role === 'owner' }, input)
    } catch (err) {
      if (err instanceof TracesError) {
        console.error('[settings/company] setSignals failed', err)
        return fail(err.code === 'forbidden' ? 403 : 502, {
          action: 'setSignals',
          ...errorReport(err, {
            attempted: ATTEMPTED,
            input,
            plain: () => err.message,
            nextSteps: [`${WHERE} failed with TracesError code "${err.code}" (forbidden: not the owner; anything else: the makers' hub did not answer as expected).`],
          }),
        })
      }
      throw err
    }
    return { action: 'setSignals', ok: true }
  },
}
