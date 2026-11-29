<script lang="ts">
  import { enhance } from '$app/forms';
  import type { SubmitFunction } from '$app/forms';
  import type { ActivitySchedule, RecommendationDto } from '@habitloop/contracts';
  import { WEEKDAYS, formatDateTime, pct, relativeTime } from '#lib/format.ts';
  import { useAppState } from '#lib/state/app-state.svelte.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const app = useAppState();
  let busyId = $state<string | null>(null);

  const TYPE = {
    TIMING: { icon: '⏰', label: 'Timing' },
    FREQUENCY: { icon: '📆', label: 'Frequency' },
    DAYS: { icon: '🔁', label: 'Days' },
  } as const;

  function describe(s: Partial<ActivitySchedule>): string {
    if (s.preferredTime && !s.daysOfWeek && !s.frequency) return s.preferredTime;
    if (s.frequency === 'DAILY' || s.daysOfWeek?.length === 7) return `Every day${s.preferredTime ? ` at ${s.preferredTime}` : ''}`;
    const days = (s.daysOfWeek ?? []).map((d) => WEEKDAYS[d]).join(', ');
    return s.preferredTime ? `${days} at ${s.preferredTime}` : days;
  }

  function evidence(r: RecommendationDto) {
    if (r.type === 'TIMING') {
      const cur = r.current.preferredTime ? Number(r.current.preferredTime.slice(0, 2)) : -1;
      const sug = r.suggested.preferredTime ? Number(r.suggested.preferredTime.slice(0, 2)) : -1;
      return {
        heading: 'When you completed it (by hour)',
        data: Array.from({ length: 24 }, (_, h) => ({
          label: String(h).padStart(2, '0'),
          value: r.evidence.hourDone[h] ?? 0,
          secondary: r.evidence.hourMissed[h] ?? 0,
          highlight: h === sug ? ('suggested' as const) : h === cur ? ('current' as const) : undefined,
        })),
      };
    }
    const before = new Set(r.current.daysOfWeek ?? [0, 1, 2, 3, 4, 5, 6]);
    const after = new Set(r.suggested.daysOfWeek ?? []);
    return {
      heading: 'Done vs missed by weekday',
      data: WEEKDAYS.map((label, d) => ({
        label,
        value: r.evidence.dowDone[d] ?? 0,
        secondary: r.evidence.dowMissed[d] ?? 0,
        highlight: after.has(d) && !before.has(d) ? ('suggested' as const) : before.has(d) && !after.has(d) ? ('current' as const) : undefined,
      })),
    };
  }

  const act =
    (id: string): SubmitFunction =>
    () => {
      busyId = id;
      return async ({ result, update }) => {
        await update();
        busyId = null;
        if (result.type === 'success') {
          const d = result.data as { action: string; title?: string; activityName?: string; schedule?: string; count?: number };
          if (d.action === 'accept') app.toast('success', 'Recommendation applied', `${d.activityName}: ${d.schedule}`);
          else if (d.action === 'dismiss') app.toast('info', 'Suggestion dismissed', 'We won’t suggest it again for a week.');
        } else if (result.type === 'failure') {
          app.toast('error', 'Action failed', (result.data as { error?: string } | undefined)?.error);
        }
      };
    };
  const refresh: SubmitFunction = () => {
    busyId = 'refresh';
    return async ({ result, update }) => {
      await update();
      busyId = null;
      if (result.type === 'success') app.toast('success', 'Recommendations refreshed', `${(result.data as { count?: number }).count ?? 0} active suggestion(s)`);
    };
  };
</script>

<svelte:head><title>Recommendations · HabitLoop</title></svelte:head>

<div class="stack">
  <div class="spread">
    <div>
      <h1>✨ Recommendations</h1>
      <p class="muted">Personalised timing and frequency suggestions, learned from when you actually complete your habits.</p>
    </div>
    <form method="POST" action="?/refresh" use:enhance={refresh}>
      <button class="btn" disabled={busyId === 'refresh'}>{busyId === 'refresh' ? 'Analysing…' : '↻ Refresh suggestions'}</button>
    </form>
  </div>

  {#if data.pending.length === 0}
    <div class="card empty">
      <h2>No suggestions right now</h2>
      <p class="muted">
        Recommendations appear after a few logged days. HabitLoop looks for patterns such as completing a habit consistently later than scheduled, low adherence on a
        daily habit, or a weekday you keep missing.
      </p>
    </div>
  {/if}

  {#each data.pending as r (r.id)}
    {@const chart = evidence(r)}
    <article class="card reco">
      <div class="reco-main">
        <div class="row">
          <span class="badge badge-primary">{TYPE[r.type].icon} {TYPE[r.type].label}</span>
          <a class="small" href={`/activities/${r.activityId}`}>{r.activityName}</a>
          <span class="muted small">· suggested {relativeTime(r.createdAt)}</span>
        </div>
        <h2>{r.title}</h2>
        <p>{r.message}</p>
        <div class="change" aria-label="Schedule change">
          <div><span class="label">Now</span><strong>{describe(r.current)}</strong></div>
          <span class="arrow" aria-hidden="true">→</span>
          <div class="to"><span class="label">Suggested</span><strong>{describe(r.suggested)}</strong></div>
        </div>
        <div class="metrics">
          <div>
            <span class="label">Confidence</span>
            <div class="meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(r.confidence * 100)}><span style={`width:${Math.round(r.confidence * 100)}%`}></span></div>
            <span class="small">{pct(r.confidence)}</span>
          </div>
          <div>
            <span class="label">Completion rate</span>
            <strong>{pct(r.currentCompletionRate)}</strong>
            {#if r.expectedCompletionRate !== null}{' '}<span class="muted">→ expected</span>{' '}<strong class="up">{pct(r.expectedCompletionRate)}</strong>{/if}
          </div>
          <div>
            <span class="label">Based on</span>
            <strong>{r.evidence.sampleSize}</strong> <span class="muted">logged days</span>
          </div>
        </div>
        <div class="row actions">
          <form method="POST" action="?/accept" use:enhance={act(r.id)}>
            <input type="hidden" name="id" value={r.id} />
            <button class="btn btn-primary" disabled={busyId === r.id}>{busyId === r.id ? 'Applying…' : '✓ Accept & update schedule'}</button>
          </form>
          <form method="POST" action="?/dismiss" use:enhance={act(r.id)} class="row">
            <input type="hidden" name="id" value={r.id} />
            <select name="reason" aria-label="Reason for dismissing">
              <option value="">Not now</option>
              <option value="Doesn't fit my routine">Doesn't fit my routine</option>
              <option value="I prefer the current schedule">I prefer the current schedule</option>
            </select>
            <button class="btn btn-ghost" disabled={busyId === r.id}>Dismiss</button>
          </form>
        </div>
      </div>
      <div class="reco-chart">
        <hl-bar-chart data={chart.data} stacked heading={chart.heading} labels={{ value: 'Done', secondary: 'Missed', current: 'Current', suggested: 'Suggested' }}></hl-bar-chart>
      </div>
    </article>
  {/each}

  {#if data.history.length}
    <section class="card">
      <h2>History</h2>
      <ul class="list">
        {#each data.history as r (r.id)}
          <li class="spread">
            <span>
              <span class="badge {r.status === 'ACCEPTED' ? 'badge-success' : r.status === 'DISMISSED' ? '' : 'badge-warning'}">{r.status}</span>
              {r.title}
            </span>
            <span class="muted small">{formatDateTime(r.respondedAt ?? r.updatedAt)}</span>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>

<style>
  .reco {
    display: grid;
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
    gap: 1.25rem;
    align-items: center;
    border-left: 4px solid var(--hl-color-primary);
  }
  .reco h2 {
    margin: 0.6rem 0 0.4rem;
  }
  .change {
    display: flex;
    align-items: center;
    gap: 0.9rem;
    flex-wrap: wrap;
    margin: 0.75rem 0;
  }
  .change > div {
    display: flex;
    flex-direction: column;
    padding: 0.55rem 0.8rem;
    border-radius: 10px;
    background: var(--hl-surface-2);
    border: 1px solid var(--hl-border);
  }
  .change .to {
    background: var(--hl-color-primary-soft);
    border-color: #c7d2fe;
  }
  .arrow {
    font-size: 1.4rem;
    color: var(--hl-color-primary);
  }
  .label {
    display: block;
    font-size: 0.72rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--hl-color-muted);
    font-weight: 700;
  }
  .metrics {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
    gap: 0.75rem;
    margin-bottom: 0.9rem;
  }
  .meter {
    height: 0.5rem;
    border-radius: 999px;
    background: var(--hl-border);
    overflow: hidden;
    margin: 0.3rem 0 0.15rem;
  }
  .meter span {
    display: block;
    height: 100%;
    background: var(--hl-color-primary);
  }
  .up {
    color: var(--hl-color-success);
  }
  .actions select {
    width: auto;
  }
  .empty {
    text-align: center;
    padding: 2rem;
  }
  @media (max-width: 900px) {
    .reco {
      grid-template-columns: 1fr;
    }
  }
</style>
