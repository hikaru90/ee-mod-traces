<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- the app has no base path (svelte.config.js paths): these are the resolved paths (+ a query string) */
  import type { load, actions } from './+page.server'
  import { messageFns } from 'eigen-sdk/official'
  import { Button, docTitle, enhance, ErrorNotice, uiLocale, type PageProps } from 'eigen-sdk/official/ui'
  import { tracesMessages } from '../../../../messages'

  /** What was sent (plan/traces-phone-home.md §4): every batch, its exact JSON, and the owner's withdraw. */
  let { data, form }: PageProps<typeof load, typeof actions> = $props()
  // The module's own strings (messages.ts), in the page's UI language.
  const m = messageFns(tracesMessages, uiLocale)
  const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const when = (iso: string | null) => (iso ? dateFmt.format(new Date(iso)) : '—')
  const STATE_WORDS = {
    pending: () => m.traces_state_pending(),
    sent: () => m.traces_state_sent(),
    failed: () => m.traces_state_failed(),
    withdrawn: () => m.traces_state_withdrawn(),
  } as const
</script>

<svelte:head>
  <title>{docTitle(m.traces_what_was_sent(), m.wish_area_settings())}</title>
</svelte:head>

<div class="space-y-4">
  <div>
    <a class="text-xs underline" href="/settings/company">{m.traces_back_company()}</a>
    <h2 class="mt-1 text-base font-semibold tracking-tight">{m.traces_what_was_sent()}</h2>
    <p class="text-xs text-foreground/60">
      {m.traces_sent_intro()}
    </p>
  </div>

  {#if data.canWithdraw && data.batches.some((b) => b.state === 'sent')}
    <form method="post" action="?/withdraw" use:enhance>
      <Button type="submit" size="sm" variant="outline" data-testid="signals-withdraw-all">{m.traces_withdraw_all()}</Button>
    </form>
  {/if}
  {#if form && 'error' in form}
    <ErrorNotice class="text-xs" error={form.error} agent={form.agent ?? null} attempted={m.traces_attempted_withdraw()} />
  {/if}

  {#if data.batches.length === 0}
    <p class="text-sm text-foreground/60" data-testid="signals-none">{m.traces_nothing_sent()}</p>
  {:else}
    <table class="w-full text-left text-xs" data-testid="signals-batches">
      <thead class="text-foreground/60">
        <tr><th class="py-1">{m.traces_col_made()}</th><th>{m.traces_col_state()}</th><th>{m.traces_col_signals()}</th><th>{m.traces_col_withheld()}</th><th></th></tr>
      </thead>
      <tbody>
        {#each data.batches as b (b.id)}
          <tr class="border-t border-border">
            <td class="py-1">{when(b.createdAt)}</td>
            <td>{STATE_WORDS[b.state]()}{#if b.lastError}<span class="block text-foreground/60 [overflow-wrap:anywhere]">{b.lastError}</span>{/if}</td>
            <td>{b.spanCount}</td>
            <td>{b.withheldCount}</td>
            <td class="space-x-2 text-right">
              <a
                href={`/settings/company/signals?batch=${encodeURIComponent(b.id)}`}
                class="underline">{m.traces_open()}</a
              >
              {#if data.canWithdraw && b.state === 'sent'}
                <form method="post" action="?/withdraw" class="inline" use:enhance>
                  <input type="hidden" name="batch" value={b.id} />
                  <button type="submit" class="underline">{m.traces_delete_from_hub()}</button>
                </form>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}

  {#if data.open}
    <section class="space-y-2 rounded-lg border border-border p-3" data-testid="signals-open">
      <h3 class="text-sm font-medium">{m.traces_batch({ id: data.open.id })}</h3>
      {#if data.open.withheld.length > 0}
        <p class="text-xs text-foreground/70">
          {m.traces_not_sent_withheld({ list: data.open.withheld.map((w) => `${w.field} “${w.value}”`).join(', ') })}
        </p>
      {/if}
      <pre class="max-h-[28rem] overflow-auto rounded bg-foreground/[0.04] p-2 text-xs">{JSON.stringify(data.open.body, null, 2)}</pre>
    </section>
  {/if}
</div>
