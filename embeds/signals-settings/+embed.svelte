<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- the app has no base path (svelte.config.js paths), so these are the resolved paths */
  import type { TracesSettingsView } from '../../service'
  import { messageFns, type PageAgentReport } from 'eigen-sdk/official'
  import { Button, enhance, ErrorNotice, uiLocale } from 'eigen-sdk/official/ui'
  import { tracesMessages } from '../../messages'

  /**
   * Settings → Company (plan/traces-phone-home.md §4): the box tells the eigenEnterprise makers
   * how the product behaved — usage statistics only, never content. On by default; the exact
   * field list; the last send and problem; the owner's switch (off can also delete everything
   * sent). Admins see it read-only. "What was sent" lists every batch and its exact JSON.
   * The traces.signals-settings embed (plan/phase-module-releases.md §11), placed by the core's
   * Settings → Company page; its switch posts to this embed's own setSignals action. Batches the
   * hub has not taken yet (refused, or waiting for a retry) show with "Send failed batches again"
   * for owner and admins (retryFailed = traces.retry_failed).
   */
  type Props = {
    data: { status: TracesSettingsView; canSwitch: boolean }
    form: { action?: 'setSignals' | 'retryFailed'; error?: string; agent?: PageAgentReport; ok?: boolean; retried?: number } | null
  }
  let { data, form }: Props = $props()

  // The module's own strings (messages.ts), in the page's UI language.
  const m = messageFns(tracesMessages, uiLocale)
  const status = $derived(data.status)
  const canSwitch = $derived(data.canSwitch)
  const result = $derived(form?.action === 'retryFailed' ? null : form)
  const retryResult = $derived(form?.action === 'retryFailed' ? form : null)

  let withdraw = $state(false)
  let busy = $state(false)
  let retrying = $state(false)
  const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const when = (iso: string) => dateFmt.format(new Date(iso))
</script>

<section class="space-y-4 rounded-lg border border-border p-4" data-testid="signals-settings">
  <div class="flex items-start justify-between gap-3">
    <div>
      <h3 class="text-sm font-medium">{m.traces_title()}</h3>
      <p class="mt-0.5 text-xs text-foreground/60">
        {m.traces_intro()}
      </p>
    </div>
    <span
      class="shrink-0 rounded-full px-2 py-0.5 text-[13px] font-medium {status.enabled
        ? 'bg-primary/10 text-primary'
        : 'bg-foreground/[0.06] text-foreground/60'}"
      data-testid="signals-enabled">{status.enabled ? m.coworkers_on() : m.coworkers_off()}</span
    >
  </div>

  <div class="text-xs">
    <p class="font-medium">{m.traces_fields_title()}</p>
    <p class="mt-1 text-foreground/70 [overflow-wrap:anywhere]" data-testid="signals-fields">{status.fields.join(' · ')}</p>
    <p class="mt-2 text-foreground/60">
      {m.traces_fields_note()}
      <a class="underline" href="/settings/company/signals" data-testid="signals-sent-link">{m.traces_what_was_sent()}</a>
    </p>
  </div>

  <div class="space-y-1 text-xs" role="status">
    {#if !status.hubConfigured}
      <p class="text-destructive" data-testid="signals-not-configured">{status.hubMessage}</p>
    {/if}
    {#if status.lastSentAt}
      <p class="text-foreground/70" data-testid="signals-last-sent">{m.traces_last_sent({ when: when(status.lastSentAt) })}</p>
    {/if}
    {#if status.lastError}
      <p class="text-foreground/70 [overflow-wrap:anywhere]" data-testid="signals-last-error">{m.traces_last_problem({ error: status.lastError })}</p>
    {/if}
  </div>

  {#if status.enabled && status.retryable > 0}
    <form
      method="post"
      action="?/retryFailed"
      class="space-y-2"
      use:enhance={() => {
        retrying = true
        return async ({ update }) => {
          await update({ reset: false })
          retrying = false
        }
      }}
    >
      <p class="text-xs text-foreground/60">{m.traces_retry_note({ count: status.retryable })}</p>
      <Button type="submit" size="sm" variant="outline" disabled={retrying} data-testid="signals-retry-failed">
        {m.traces_retry_failed({ count: status.retryable })}
      </Button>
    </form>
  {/if}
  {#if retryResult?.error}
    <ErrorNotice class="text-xs" error={retryResult.error} agent={retryResult.agent ?? null} attempted={m.traces_attempted_retry()} />
  {:else if retryResult?.ok}
    <p class="text-xs text-foreground/60" role="status" data-testid="signals-retry-done">{m.traces_retry_done({ count: retryResult.retried ?? 0 })}</p>
  {/if}

  {#if canSwitch}
    <form
      method="post"
      action="?/setSignals"
      class="space-y-2"
      use:enhance={() => {
        busy = true
        return async ({ update }) => {
          await update({ reset: false })
          busy = false
          withdraw = false
        }
      }}
    >
      <input type="hidden" name="enabled" value={status.enabled ? 'off' : 'on'} />
      {#if status.enabled}
        <label class="flex items-center gap-2 text-xs">
          <input type="checkbox" name="withdraw" bind:checked={withdraw} data-testid="signals-withdraw" />
          {m.traces_withdraw_label()}
        </label>
      {/if}
      <Button type="submit" size="sm" variant={status.enabled ? 'outline' : 'default'} disabled={busy} data-testid="signals-toggle">
        {status.enabled ? (withdraw ? m.traces_turn_off_delete() : m.traces_turn_off()) : m.traces_turn_on()}
      </Button>
      {#if result?.error}
        <ErrorNotice class="text-xs" error={result.error} agent={result.agent ?? null} attempted={m.traces_attempted_toggle()} />
      {:else if result?.ok}
        <p class="text-xs text-foreground/60" role="status">{m.coworkers_saved()}</p>
      {/if}
    </form>
  {/if}
</section>
