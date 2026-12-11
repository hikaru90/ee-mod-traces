import { describe, expect, it, vi } from 'vitest'
import { TestToolError, officialTestContext } from 'eigen-sdk/official/test-kernel'
import type { MemberRole } from 'eigen-sdk/official'

const { roleMock, deps } = vi.hoisted(() => ({
  roleMock: vi.fn(async (_id: string): Promise<string | null> => 'admin'),
  deps: { current: null as unknown },
}))
vi.mock('../../live', () => ({ tracesDeps: async () => deps.current }))

import { bindTracesContext } from '../../context'
import { memoryTraceStore } from '../../memory-store'
import { bindTestPageHost } from '../../testing'
import { _noticeDeps, actions, load } from './+embed.server'

bindTracesContext(officialTestContext({ moduleId: 'traces' }))
bindTestPageHost((id) => roleMock(id) as Promise<MemberRole | null>)

const ev = (user: { id: string } | null = { id: 'u1' }) =>
  ({ locals: { user }, url: new URL('https://os.test/'), params: {}, request: new Request('https://os.test/_embed/traces/signals-notice', { method: 'POST', body: new FormData() }) }) as never

describe('traces.signals-notice embed (the dashboard’s Needs you, plan/traces-phone-home.md §4)', () => {
  it('the owner gets the one-time notice (what is shared, the switch) until they mark it seen; an admin never', async () => {
    const store = memoryTraceStore()
    deps.current = { store, hub: { config: () => ({ ok: true }) }, now: () => new Date() }
    roleMock.mockResolvedValue('admin')
    expect(await load(ev())).toEqual({ notice: null })
    roleMock.mockResolvedValue('owner')
    expect(await load(ev())).toMatchObject({ notice: { href: '/settings/company', sentence: expect.stringMatching(/switch it off/) } })
    await store.setNoticeSeen(new Date())
    expect(await load(ev())).toEqual({ notice: null })
  })

  it('signed out: to sign in', async () => {
    await expect(load(ev(null))).rejects.toMatchObject({ status: 302, location: '/login' })
  })

  it('Got it is traces.notice_seen as the signed-in person, through the registry', async () => {
    const run = vi.fn(async () => ({ ok: true }))
    _noticeDeps.run = run as never
    expect(await actions.signalsNoticeSeen!(ev())).toEqual({ action: 'signalsNoticeSeen', ok: true })
    expect(run).toHaveBeenCalledWith({ id: 'u1' }, 'traces.notice_seen', {})
  })

  it('a refusal comes back as the tool’s sentence (400)', async () => {
    _noticeDeps.run = (async () => {
      throw new TestToolError('invalid_input', 'Only the owner can mark this seen.')
    }) as never
    const out = (await actions.signalsNoticeSeen!(ev())) as unknown as { status: number; data: { action: string; error: string } }
    expect(out.status).toBe(400)
    expect(out.data).toMatchObject({ action: 'signalsNoticeSeen', error: 'Only the owner can mark this seen.' })
  })
})
