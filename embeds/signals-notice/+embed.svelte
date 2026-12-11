<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- the app has no base path (svelte.config.js paths), so this is the resolved path */
  import { messageFns, type PageAgentReport } from 'eigen-sdk/official'
  import { enhance, ErrorNotice, uiLocale } from 'eigen-sdk/official/ui'
  import { tracesMessages } from '../../messages'
  import type { SignalsNotice } from '../../service'

  /**
   * The owner's one-time notice in the dashboard's Needs you (traces.signals-notice, placed by the
   * core's dashboard): this box shares product signals (traces.notice_get); Settings is where the
   * switch is; Got it = traces.notice_seen. Renders nothing once seen and for everyone but the owner.
   */
  type Props = {
    data: { notice: SignalsNotice | null }
    form: { error?: string; agent?: PageAgentReport; ok?: boolean } | null
  }
  let { data, form }: Props = $props()

  // The module's own strings (messages.ts), in the page's UI language.
  const m = messageFns(tracesMessages, uiLocale)

  // The dashboard's Needs-you row and pills (src/routes/(nucleus)/dashboard.svelte).
  const taskRow =
    'flex min-h-11 min-w-0 items-center justify-between gap-3 rounded-[1.375rem] bg-background py-1.5 pr-1.5 pl-1.5 text-sm'
  const softPill =
    'inline-flex h-8 shrink-0 items-center rounded-full bg-muted px-3.5 text-sm font-medium outline-none hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
  const inkPill =
    'inline-flex h-8 shrink-0 items-center rounded-full bg-primary px-3.5 text-sm font-medium text-primary-foreground outline-none hover:opacity-85 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
</script>

{#if data.notice}
  <div class={taskRow} data-testid="dashboard-signals-notice">
    <span class="flex min-w-0 items-center gap-3">
      <span class="grid size-8 shrink-0 place-items-center rounded-full bg-ink" aria-hidden="true"
        ><span class="size-2 rounded-full bg-white"></span></span
      >
      <span class="min-w-0">{data.notice.sentence}</span>
    </span>
    <span class="flex shrink-0 items-center gap-1.5">
      <a href="/settings/company" class={softPill} data-testid="dashboard-signals-open">{m.wish_area_settings()}</a>
      <form method="POST" action="?/signalsNoticeSeen" use:enhance>
        <button type="submit" class={inkPill} data-testid="dashboard-signals-seen">{m.coworkers_notice_seen()}</button>
      </form>
    </span>
  </div>
  {#if form?.error}
    <ErrorNotice class="px-4 text-xs" error={form.error} agent={form.agent ?? null} attempted={m.traces_attempted_notice_seen()} />
  {/if}
{/if}
