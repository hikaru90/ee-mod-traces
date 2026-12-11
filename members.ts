import { error, redirect } from '@sveltejs/kit'
import { pageHost, type MemberRole } from 'eigen-sdk/official'
import type { ModuleRequestEvent } from 'eigen-sdk/official/ui/types'

/**
 * Who is asking, for the module's embeds and page (their route files run outside a hook): the
 * signed-in member through the SDK page host (contracts/sdk/official/pages.ts).
 */

/** Signed out → /login; not an owner or admin (Settings → Company's `company.manage`) → 403 with the reason. */
export async function requireCompanyManager(
  locals: ModuleRequestEvent['locals'],
  reason: string,
): Promise<{ user: { id: string }; role: MemberRole }> {
  const user = locals.user
  if (!user) throw redirect(302, '/login')
  const m = await pageHost().member(user.id)
  if (!m?.admin) error(403, reason)
  return { user, role: m.role }
}
