import { describe, expect, it } from 'vitest'
import { LLM1, LLM2, RUN, TOOL_FAIL, TOOL_PERSON, UPGRADE_NEW, UPGRADE_OLD } from './fixtures'
import { groupTraces, spanTree, statsBy, summarize, versionAt } from './spans'

describe('local spans (plan hubs-to-cloud.md P5)', () => {
  it('a co-worker run is the root of its model and tool calls; values stay as the box has them', () => {
    const [root, ...rest] = spanTree([LLM2, TOOL_FAIL, RUN, LLM1])
    expect(rest).toEqual([])
    expect(root).toMatchObject({ kind: 'run', name: 'coworker:mention', who: 'coworker', outcome: 'ok' })
    expect(root!.children.map((s) => s.id)).toEqual(['llm_call:l1', 'tool_call:t1', 'llm_call:l2'])
    expect(root!.children[0]).toMatchObject({ model: 'claude-x', task: 'coworkers.turn', tokensIn: 100 })
  })

  it('without a root the rows are siblings', () => {
    expect(spanTree([TOOL_PERSON]).map((s) => s.kind)).toEqual(['tool_call'])
  })

  it('a trace summary: worst outcome, steps, tokens, the run’s own cost (never also its calls’)', () => {
    const t = summarize('r1', [RUN, LLM1, LLM2, TOOL_FAIL])
    expect(t).toMatchObject({ id: 'r1', kind: 'run', who: 'coworker', userId: 'u-ana', userName: null, steps: 4, tokensIn: 300, tokensOut: 60, costUsd: 0.05, outcome: 'error', durationMs: 9000 })
  })

  it('a lone tool call without via was a person', () => {
    expect(summarize('tool_call:t2', [TOOL_PERSON])).toMatchObject({ who: 'person', kind: 'tool_call', name: 'drive.list', costUsd: 0 })
  })

  it('groups rows by trace key (a row without one is its own trace)', () => {
    expect([...groupTraces([RUN, LLM1, TOOL_PERSON]).keys()]).toEqual(['r1', 'tool_call:t2'])
  })

  it('a span runs on the release of the last update before it', () => {
    const v = versionAt([UPGRADE_NEW, UPGRADE_OLD].map((u) => ({ at: u.at, release: (u as { release: string }).release })))
    expect(v(new Date('2026-11-30T00:00:00Z'))).toBeNull()
    expect(v(RUN.at)).toBe('0.6.3')
    expect(v(TOOL_PERSON.at)).toBe('0.6.4')
  })

  it('stats by tool count failures; by model sum tokens and cost', () => {
    const v = () => null
    expect(statsBy('tool', [TOOL_FAIL, TOOL_PERSON], v)).toEqual([
      expect.objectContaining({ key: 'memory.list_tasks', count: 1, failures: 1, failureRate: 1 }),
      expect.objectContaining({ key: 'drive.list', count: 1, failures: 0 }),
    ])
    expect(statsBy('model', [LLM1, LLM2, TOOL_FAIL], v)).toEqual([
      expect.objectContaining({ key: 'claude-x', count: 2, tokensIn: 300, tokensOut: 60, costUsd: 0.05, durationMsAvg: 2500, durationMsP95: 3000 }),
    ])
  })
})
