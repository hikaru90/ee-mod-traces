import { beforeEach, describe, expect, it, vi } from 'vitest'

const { roleMock, deps } = vi.hoisted(() => ({
  roleMock: vi.fn(async (_id: string): Promise<string | null> => 'admin'),
  deps: { current: null as unknown },
}))
vi.mock('../../live', () => ({ tracesDeps: async () => deps.current }))

import { officialTestContext } from 'eigen-sdk/official/test-kernel'
import type { MemberRole } from 'eigen-sdk/official'
import { bindTracesContext } from '../../context'
import { memoryTraceStore } from '../../memory-store'
import { bindTestPageHost } from '../../testing'
import { actions, load } from './+embed.server'

bindTracesContext(officialTestContext({ moduleId: 'traces' }))
bindTestPageHost((id) => roleMock(id) as Promise<MemberRole | null>)

const HUB_NOT_CONFIGURED = 'CONTRIBUTE_HUB_URL is not set'

function ev(form?: FormData, user: { id: string } | null = { id: 'u-admin' }) {
  return {
    locals: { user },
    url: new URL('http://x/settings/company'),
    params: {},
    request: new Request('http://x/_embed/traces/signals-settings', { method: 'POST', body: form ?? new FormData() }),
  } as never
}
const switchForm = (enabled: string) => {
  const f = new FormData()
  f.set('enabled', enabled)
  return f
}

describe('traces.signals-settings embed (Settings → Company, plan/traces-phone-home.md §4)', () => {
  beforeEach(() => {
    roleMock.mockResolvedValue('admin')
    deps.current = {
      store: memoryTraceStore(),
      hub: { config: () => ({ ok: false, message: HUB_NOT_CONFIGURED }), ready: async () => ({ ok: true }), send: async () => ({ status: 200, text: '' }), unauthorized: async () => {} },
      now: () => new Date('2026-11-21T00:00:00Z'),
    }
  })

  it('product signals: owner and admins see them; only the owner switches (traces.settings_set)', async () => {
    const signals = async () => (await load(ev())) as { status: { enabled: boolean }; canSwitch: boolean }
    expect(await signals()).toMatchObject({ status: { enabled: true }, canSwitch: false })
    expect(await actions.setSignals!(ev(switchForm('off')))).toMatchObject({ status: 403, data: { action: 'setSignals' } })
    roleMock.mockResolvedValue('owner')
    expect(await signals()).toMatchObject({ canSwitch: true })
    expect(await actions.setSignals!(ev(switchForm('off')))).toEqual({ action: 'setSignals', ok: true })
    expect((await signals()).status.enabled).toBe(false)
    expect(await actions.setSignals!(ev(switchForm('maybe')))).toMatchObject({ status: 400 })
  })

  it.each(['member', null])('a %s gets 403 — the card and the switch', async (role) => {
    roleMock.mockResolvedValue(role)
    await expect(load(ev())).rejects.toMatchObject({ status: 403 })
    await expect(actions.setSignals!(ev(switchForm('off')))).rejects.toMatchObject({ status: 403 })
  })
})
