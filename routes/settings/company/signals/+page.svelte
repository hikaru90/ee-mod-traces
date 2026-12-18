<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- the app has no base path (svelte.config.js paths): these are the resolved paths (+ a query string) */
  import type { load } from './+page.server'
  import { messageFns } from 'eigen-sdk/official'
  import { Button, docTitle, ErrorNotice, uiLocale, type PageProps } from 'eigen-sdk/official/ui'
  import { tracesMessages } from '../../../../messages'
  import { STATS_DIMENSIONS, type Span, type SpanOutcome, type StatsDimension } from '../../../../spans'
  import { TRACE_SOURCES } from '../../../../view'

  /** Settings → Company → Traces (plan hubs-to-cloud.md P5): the company's own traces, read with traces.stats / list / get. */
  let { data }: PageProps<typeof load> = $props()
  const m = messageFns(tracesMessages, uiLocale)
  const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const when = (iso: string) => dateFmt.format(new Date(iso))
  const ms = (v: number | null) => (v == null ? '—' : v < 1000 ? `${v} ms` : `${(v / 1000).toFixed(1)} s`)
  const usd = (v: number) => `$${v.toFixed(4)}`
  const pct = (v: number) => `${(v * 100).toFixed(1)} %`
  const OUTCOMES: SpanOutcome[] = ['ok', 'error', 'stopped', 'rolled_back']
  const WHO = ['person', 'agent', 'coworker', 'job', 'ee', 'kernel']
  const OUTCOME_WORDS: Record<SpanOutcome, () => string> = {
    ok: () => m.traces_outcome_ok(),
    error: () => m.traces_outcome_error(),
    stopped: () => m.traces_outcome_stopped(),
    rolled_back: () => m.traces_outcome_rolled_back(),
  }
  const DIM_WORDS: Record<StatsDimension, () => string> = {
    task: () => m.traces_dim_task(),
    tool: () => m.traces_dim_tool(),
    model: () => m.traces_dim_model(),
    version: () => m.traces_dim_version(),
    day: () => m.traces_dim_day(),
  }
  /** The current filters plus one trace to open (a link keeps the view). */
  function openHref(id: string, at: string): string {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(data.filters)) if (v) q.set(k, v)
    q.set('trace', id)
    q.set('at', at)
    return `/settings/company/signals?${q}`
  }
  const closeHref = $derived.by(() => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(data.filters)) if (v) q.set(k, v)
    return `/settings/company/signals${q.size ? `?${q}` : ''}`
  })
  /** The people in the traces shown (and the one filtered on), for the Person filter. */
  const people = $derived.by(() => {
    const byId = new Map<string, string>()
    for (const t of data.list?.traces ?? []) if (t.userId) byId.set(t.userId, t.userName ?? t.userId)
    if (data.filters.user_id && !byId.has(data.filters.user_id)) byId.set(data.filters.user_id, data.filters.user_id)
    return [...byId].sort((a, b) => a[1].localeCompare(b[1]))
  })
  const dateOnly = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '')
</script>

{#snippet spanRow(s: Span, depth: number)}
  <tr class="border-t border-border" data-testid="trace-span">
    <td class="py-1" style={`padding-left:${depth * 1.25}rem`}>{s.kind}</td>
    <td class="[overflow-wrap:anywhere]">{s.name ?? '—'}</td>
    <td>{ms(s.durationMs)}</td>
    <td>{OUTCOME_WORDS[s.outcome]()}{#if s.reason}<span class="text-foreground/60"> · {s.reason}</span>{/if}</td>
    <td>{s.tokensIn != null ? `${s.tokensIn} / ${s.tokensOut ?? 0}` : '—'}</td>
    <td>{s.costUsd != null ? usd(s.costUsd) : '—'}</td>
  </tr>
  {#each s.children as c (c.id)}
    {@render spanRow(c, depth + 1)}
  {/each}
{/snippet}

<svelte:head>
  <title>{docTitle(m.traces_page_title(), m.wish_area_settings())}</title>
</svelte:head>

<div class="space-y-5">
  <div>
    <a class="text-xs underline" href="/settings/company">{m.traces_back_company()}</a>
    <h2 class="mt-1 text-base font-semibold tracking-tight">{m.traces_page_title()}</h2>
    <p class="text-xs text-foreground/60">{m.traces_page_intro()}</p>
  </div>

  <form method="get" class="flex flex-wrap items-end gap-3 text-xs" data-testid="traces-filters">
    <label class="flex flex-col gap-1">{m.traces_since()}<input type="date" name="since" value={dateOnly(data.filters.since)} class="rounded border border-border bg-background px-2 py-1" /></label>
    <label class="flex flex-col gap-1">{m.traces_until()}<input type="date" name="until" value={dateOnly(data.filters.until)} class="rounded border border-border bg-background px-2 py-1" /></label>
    <label class="flex flex-col gap-1"
      >{m.traces_person()}
      <select name="user_id" class="rounded border border-border bg-background px-2 py-1">
        <option value="">{m.traces_any()}</option>
        {#each people as [id, name] (id)}<option value={id} selected={data.filters.user_id === id}>{name}</option>{/each}
      </select>
    </label>
    <label class="flex flex-col gap-1"
      >{m.traces_who()}
      <select name="who" class="rounded border border-border bg-background px-2 py-1">
        <option value="">{m.traces_any()}</option>
        {#each WHO as w (w)}<option value={w} selected={data.filters.who === w}>{w}</option>{/each}
      </select>
    </label>
    <label class="flex flex-col gap-1"
      >{m.traces_kind()}
      <select name="kind" class="rounded border border-border bg-background px-2 py-1">
        <option value="">{m.traces_any()}</option>
        {#each TRACE_SOURCES as k (k)}<option value={k} selected={data.filters.kind === k}>{k}</option>{/each}
      </select>
    </label>
    <label class="flex flex-col gap-1"
      >{m.traces_outcome()}
      <select name="outcome" class="rounded border border-border bg-background px-2 py-1">
        <option value="">{m.traces_any()}</option>
        {#each OUTCOMES as o (o)}<option value={o} selected={data.filters.outcome === o}>{OUTCOME_WORDS[o]()}</option>{/each}
      </select>
    </label>
    <Button type="submit" size="sm" variant="outline">{m.traces_apply()}</Button>
  </form>

  {#if data.error}
    <ErrorNotice class="text-xs" error={data.error} agent={data.agent ?? null} attempted={m.traces_attempted_read()} />
  {/if}

  {#if data.stats}
    {#if data.stats.truncated || data.list?.truncated}
      <p class="text-xs text-foreground/70" data-testid="traces-truncated">{m.traces_truncated()}</p>
    {/if}
    <dl class="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5" data-testid="traces-totals">
      <div><dt class="text-foreground/60">{m.traces_stat_traces()}</dt><dd class="text-sm font-medium">{data.stats.traces.count}</dd></div>
      <div><dt class="text-foreground/60">{m.traces_stat_failure_rate()}</dt><dd class="text-sm font-medium">{pct(data.stats.traces.failureRate)}</dd></div>
      <div><dt class="text-foreground/60">{m.traces_stat_duration()}</dt><dd class="text-sm font-medium">{ms(data.stats.traces.durationMsAvg)}</dd></div>
      <div><dt class="text-foreground/60">{m.traces_stat_tokens()}</dt><dd class="text-sm font-medium">{data.stats.traces.tokensIn} / {data.stats.traces.tokensOut}</dd></div>
      <div><dt class="text-foreground/60">{m.traces_stat_cost()}</dt><dd class="text-sm font-medium">{usd(data.stats.traces.costUsd)}</dd></div>
    </dl>
  {/if}

  {#if data.open}
    <section class="space-y-2 rounded-lg border border-border p-3" data-testid="traces-open">
      <div class="flex items-center justify-between">
        <h3 class="text-sm font-medium">{m.traces_trace({ id: data.open.trace.id })} · {when(data.open.trace.at)}{#if data.open.trace.userName ?? data.open.trace.userId} · {data.open.trace.userName ?? data.open.trace.userId}{/if}</h3>
        <a class="text-xs underline" href={closeHref}>{m.traces_close()}</a>
      </div>
      <table class="w-full text-left text-xs">
        <thead class="text-foreground/60">
          <tr><th class="py-1">{m.traces_col_kind()}</th><th>{m.traces_col_what()}</th><th>{m.traces_col_duration()}</th><th>{m.traces_col_outcome()}</th><th>{m.traces_col_tokens()}</th><th>{m.traces_col_cost()}</th></tr>
        </thead>
        <tbody>
          {#each data.open.spans as s (s.id)}
            {@render spanRow(s, 0)}
          {/each}
        </tbody>
      </table>
    </section>
  {/if}

  {#if data.list}
    <section class="space-y-2">
      <h3 class="text-sm font-medium">{m.traces_recent()} <span class="text-xs font-normal text-foreground/60">{m.traces_shown({ shown: data.list.traces.length, total: data.list.total })}</span></h3>
      {#if data.list.traces.length === 0}
        <p class="text-sm text-foreground/60" data-testid="traces-none">{m.traces_none()}</p>
      {:else}
        <div class="overflow-x-auto">
          <table class="w-full text-left text-xs" data-testid="traces-list">
            <thead class="text-foreground/60">
              <tr>
                <th class="py-1">{m.traces_col_when()}</th><th>{m.traces_col_who()}</th><th>{m.traces_col_kind()}</th><th>{m.traces_col_what()}</th>
                <th>{m.traces_col_steps()}</th><th>{m.traces_col_duration()}</th><th>{m.traces_col_tokens()}</th><th>{m.traces_col_cost()}</th><th>{m.traces_col_outcome()}</th><th></th>
              </tr>
            </thead>
            <tbody>
              {#each data.list.traces as t (t.id)}
                <tr class="border-t border-border">
                  <td class="py-1 whitespace-nowrap">{when(t.at)}</td>
                  <td>{t.userName ?? t.userId ?? t.who ?? '—'}{#if t.userId && t.who}<span class="text-foreground/60">{' · '}{t.who}</span>{/if}</td>
                  <td>{t.kind}</td>
                  <td class="[overflow-wrap:anywhere]">{t.name ?? '—'}</td>
                  <td>{t.steps}</td>
                  <td>{ms(t.durationMs)}</td>
                  <td>{t.tokensIn} / {t.tokensOut}</td>
                  <td>{usd(t.costUsd)}</td>
                  <td>{OUTCOME_WORDS[t.outcome]()}</td>
                  <td class="text-right"><a class="underline" href={openHref(t.id, t.at)}>{m.traces_open()}</a></td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </section>
  {/if}

  {#if data.stats}
    {#each STATS_DIMENSIONS as d (d)}
      {#if data.stats.by[d].length > 0}
        <section class="space-y-2" data-testid={`traces-by-${d}`}>
          <h3 class="text-sm font-medium">{m.traces_by_title({ dimension: DIM_WORDS[d]() })}</h3>
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead class="text-foreground/60">
                <tr><th class="py-1">{m.traces_col_key()}</th><th>{m.traces_col_count()}</th><th>{m.traces_col_failed()}</th><th>{m.traces_col_avg()}</th><th>{m.traces_col_p95()}</th><th>{m.traces_col_tokens()}</th><th>{m.traces_col_cost()}</th></tr>
              </thead>
              <tbody>
                {#each data.stats.by[d] as r (r.key)}
                  <tr class="border-t border-border">
                    <td class="py-1 [overflow-wrap:anywhere]">{r.key ?? m.traces_unknown()}</td>
                    <td>{r.count}</td>
                    <td>{pct(r.failureRate)}</td>
                    <td>{ms(r.durationMsAvg)}</td>
                    <td>{ms(r.durationMsP95)}</td>
                    <td>{r.tokensIn} / {r.tokensOut}</td>
                    <td>{usd(r.costUsd)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </section>
      {/if}
    {/each}
  {/if}
</div>
