import type { TraceSourceRow } from 'eigen-sdk/official'

/** One co-worker run with two model calls and a failed tool call, a person's lone tool call, and two ee updates. */
export const T0 = new Date('2026-12-10T10:00:00Z')
const at = (ms: number) => new Date(T0.getTime() + ms)

export const RUN: TraceSourceRow = { source: 'run', localId: 'r1', userId: 'u-ana', traceKey: 'r1', at: at(0), triggerKind: 'mention', status: 'done', stopReason: null, costUsd: 0.05, durationMs: 9000 }
export const LLM1: TraceSourceRow = { source: 'llm_call', localId: 'l1', userId: 'u-ana', traceKey: 'r1', at: at(1000), task: 'coworkers.turn', model: 'claude-x', provider: 'anthropic', attempt: 1, outcome: 'ok', tokensIn: 100, tokensOut: 20, costUsd: 0.02, durationMs: 2000 }
export const LLM2: TraceSourceRow = { source: 'llm_call', localId: 'l2', userId: 'u-ana', traceKey: 'r1', at: at(4000), task: 'coworkers.turn', model: 'claude-x', provider: 'anthropic', attempt: 1, outcome: 'ok', tokensIn: 200, tokensOut: 40, costUsd: 0.03, durationMs: 3000 }
export const TOOL_FAIL: TraceSourceRow = { source: 'tool_call', localId: 't1', userId: null, traceKey: 'r1', at: at(3500), tool: 'memory.list_tasks', auditClass: 'read', ok: false, via: 'agent', durationMs: 50 }
export const TOOL_PERSON: TraceSourceRow = { source: 'tool_call', localId: 't2', userId: 'u-ben', traceKey: null, at: at(60_000), tool: 'drive.list', auditClass: 'read', ok: true, via: null, durationMs: 30 }
export const UPGRADE_OLD: TraceSourceRow = { source: 'upgrade', localId: 'u0', userId: null, traceKey: null, at: new Date('2026-12-01T00:00:00Z'), step: 'done', ok: true, rolledBack: false, release: '0.6.3', durationMs: 1000 }
export const UPGRADE_NEW: TraceSourceRow = { source: 'upgrade', localId: 'u1', userId: null, traceKey: null, at: at(30_000), step: 'done', ok: true, rolledBack: false, release: '0.6.4', durationMs: 1000 }

/** The directory's names. */
export const NAMES = async () => new Map([['u-ana', 'Ana'], ['u-ben', 'Ben']])

export const ROWS: TraceSourceRow[] = [RUN, LLM1, LLM2, TOOL_FAIL, TOOL_PERSON, UPGRADE_OLD, UPGRADE_NEW]
