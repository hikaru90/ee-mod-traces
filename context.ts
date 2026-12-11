import type { OfficialModuleContext } from 'eigen-sdk/official'

/**
 * The SDK context the module host gave this module (official.ts binds it in every hook). Its embed
 * and route files run outside a hook, so they read it here; unbound = the module was not loaded by a
 * host (a loud failure, never a stand-in).
 */
let bound: OfficialModuleContext | null = null

export function bindTracesContext(ctx: OfficialModuleContext): void {
  bound = ctx
}

export function tracesContext(): OfficialModuleContext {
  if (!bound) throw new Error('traces: no module context is bound (the module host binds it when it loads the module)')
  return bound
}
