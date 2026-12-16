import type { OfficialModuleManifestFull } from 'eigen-sdk/official'

export const TRACES_MODULE_ID = 'traces'

/** The company's own traces, read on its box (plan hubs-to-cloud.md P5). */
export const TRACES_TOOL_NAMES = ['traces.list', 'traces.get', 'traces.stats'] as const
/** The 1.x sharing tools, deprecated (core contracts/deprecations.ts since 0.6.4): honest reads, refused writes, no UI. */
export const TRACES_DEPRECATED_TOOL_NAMES = ['traces.sent_list', 'traces.sent_get', 'traces.settings_get', 'traces.notice_get', 'traces.settings_set', 'traces.withdraw', 'traces.notice_seen'] as const

/**
 * Traces (plan hubs-to-cloud.md D1, P5): a company's traces stay private — kept on its box and never
 * sent anywhere (2.0 removed the phone-home exporter, its switch, batches, withdraw and notice). The
 * module shows the owner and admins how the product ran for them: recent traces, one trace's span
 * tree, failure rates, durations, tokens and cost. A system module (self-seeded active: its id stays
 * in modules/index.ts SYSTEM_MODULE_IDS); internal: it lives in Settings → Company, never a sidebar entry.
 */
export const tracesManifest: OfficialModuleManifestFull = {
  id: TRACES_MODULE_ID,
  name: 'Traces',
  internal: true,
  version: '0.2.0',
  description: 'How the product ran for this company — traces, failures, durations, tokens, cost — kept on this box and never sent anywhere.',
  tools: [...TRACES_TOOL_NAMES, ...TRACES_DEPRECATED_TOOL_NAMES],
  permissions: { roles: ['owner', 'admin', 'agent'] },
}
