<script lang="ts">
  import { enhance } from '$app/forms';
  import type { SubmitFunction } from '$app/forms';
  import LogButtons from '#lib/components/LogButtons.svelte';
  import ScheduleFields from '#lib/components/ScheduleFields.svelte';
  import { CATEGORY_META, WEEKDAYS, formatDate, formatDateTime, pct, scheduleText } from '#lib/format.ts';
  import { useAppState } from '#lib/state/app-state.svelte.ts';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const app = useAppState();

  const a = $derived(data.activity);
  const meta = $derived(CATEGORY_META[a.category]);
  const editable = $derived(a.status === 'ACTIVE' || a.status === 'PAUSED');
  const today = $derived(a.today?.localDate ?? new Date().toISOString().slice(0, 10));
  const heatDays = $derived(data.logs.map((l) => ({ date: l.localDate, status: l.status })));
  const currentHour = $derived(Number(a.schedule.preferredTime.slice(0, 2)));
  const hourData = $derived(
    Array.from({ length: 24 }, (_, h) => ({
      label: String(h).padStart(2, '0'),
      value: data.stats?.hourDone[h] ?? 0,
      secondary: data.stats?.hourMissed[h] ?? 0,
      highlight: h === currentHour ? ('current' as const) : undefined,
    })),
  );
  const dowData = $derived(WEEKDAYS.map((d, i) => ({ label: d, value: data.stats?.dowDone[i] ?? 0, secondary: data.stats?.dowMissed[i] ?? 0 })));
  let scheduleFrequency = $state<'DAILY' | 'WEEKLY'>('DAILY');
  $effect.pre(() => {
    scheduleFrequency = a.schedule.frequency;
  });

  const messages: Record<string, string> = {
    log: 'Occurrence saved',
    updateSchedule: 'Schedule updated',
    setStatus: 'Status updated',
    complete: '🎉 Activity marked as completed',
    backfill: 'Sample history imported - recommendations will appear shortly',
  };
  const notify: SubmitFunction = () => async ({ result, update }) => {
    await update({ reset: false });
    if (result.type === 'success') {
      const d = result.data as { action?: string; imported?: number } | undefined;
      app.toast('success', messages[d?.action ?? ''] ?? 'Saved', d?.imported ? `${d.imported} days imported` : undefined);
    } else if (result.type === 'failure') {
      app.toast('error', 'Could not save', (result.data as { error?: string } | undefined)?.error);
    }
  };
</script>

<svelte:head><title>{a.name} · HabitLoop</title></svelte:head>

<div class="stack">
  <div class="spread">
    <div>
      <p class="small"><a href="/activities">← Activities</a></p>
      <h1><span aria-hidden="true">{meta.icon}</span> {a.name}</h1>
      <div class="row">
        <span class="badge">{meta.label}</span>
        <span class="badge {a.status === 'ACTIVE' ? 'badge-success' : a.status === 'COMPLETED' ? 'badge-primary' : 'badge-warning'}">{a.status}</span>
        <span class="muted">{scheduleText(a.schedule)} · {a.schedule.timezone}</span>
        {#if a.targetValue}<span class="muted">· Target {a.targetValue} {a.targetUnit ?? ''}</span>{/if}
      </div>
      {#if a.description}<p class="muted">{a.description}</p>{/if}
    </div>
    {#if editable}
      <div class="row">
        <form method="POST" action="?/setStatus" use:enhance={notify}>
          <input type="hidden" name="status" value={a.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE'} />
          <button class="btn btn-sm">{a.status === 'ACTIVE' ? '⏸ Pause' : '▶ Resume'}</button>
        </form>
        <form method="POST" action="?/complete" use:enhance={notify}>
          <button class="btn btn-sm btn-success" title="The habit goal is achieved">✓ Mark completed</button>
        </form>
        <form method="POST" action="?/archive">
          <button class="btn btn-sm btn-danger">Archive</button>
        </form>
      </div>
    {/if}
  </div>

  {#if form && 'error' in form}<p class="alert alert-error" role="alert">{form.error}</p>{/if}
  {#if data.recommendations.length}
    <a class="alert alert-info reco-link" href="/recommendations">✨ {data.recommendations[0].title} — {data.recommendations.length} suggestion{data.recommendations.length > 1 ? 's' : ''} for this activity. Review →</a>
  {/if}

  <section class="grid grid-4" aria-label="Activity statistics">
    <hl-stat-tile label="Completion" value={pct(data.stats?.completionRate)} hint={`${data.stats?.doneCount ?? 0} done · ${data.stats?.missedCount ?? 0} missed`} icon="✅"></hl-stat-tile>
    <hl-stat-tile label="Current streak" value={`${data.stats?.currentStreak ?? 0} days`} hint={`Longest ${data.stats?.longestStreak ?? 0} days`} icon="🔥"></hl-stat-tile>
    <hl-stat-tile label="Last 14 days" value={`${data.stats?.last14Done ?? 0}/${(data.stats?.last14Done ?? 0) + (data.stats?.last14Missed ?? 0)}`} hint="done / logged" icon="📆"></hl-stat-tile>
    <hl-stat-tile label="Last done" value={data.stats?.lastDoneDate ? formatDate(data.stats.lastDoneDate) : '–'} hint={a.today?.scheduled ? `Today: ${a.today.status ?? 'pending'}` : 'Not scheduled today'} icon="🕒"></hl-stat-tile>
  </section>

  <div class="grid grid-2">
    {#if editable}
      <section class="card">
        <h2>Record an occurrence</h2>
        {#if a.today?.scheduled}
          <div class="spread today">
            <span>Today ({formatDate(today)})</span>
            <LogButtons activityId={a.id} activityName={a.name} status={a.today?.status ?? null} />
          </div>
        {/if}
        <form method="POST" action="?/log" use:enhance={notify} class="stack">
          <div class="form-grid">
            <label class="field">
              <span>Outcome</span>
              <select name="status"><option value="DONE">✓ Done</option><option value="MISSED">✗ Missed</option></select>
            </label>
            <label class="field"><span>Day</span><input type="date" name="localDate" max={today} value={today} required /></label>
            <label class="field"><span>Time (optional)</span><input type="time" name="time" /></label>
            {#if a.targetUnit}<label class="field"><span>Amount ({a.targetUnit})</span><input type="number" name="value" min="0" step="any" /></label>{/if}
            <label class="field full"><span>Note (optional)</span><input type="text" name="note" maxlength="280" /></label>
          </div>
          <div><button class="btn btn-primary">Save occurrence</button></div>
        </form>
      </section>

      <section class="card">
        <h2>Schedule</h2>
        <form method="POST" action="?/updateSchedule" use:enhance={notify} class="stack">
          {#key a.schedule.preferredTime + a.schedule.daysOfWeek.join()}
            <ScheduleFields bind:frequency={scheduleFrequency} daysOfWeek={a.schedule.daysOfWeek} preferredTime={a.schedule.preferredTime} legend="When do you plan to do it?" />
          {/key}
          <p class="muted small">Times are in {a.schedule.timezone}. Accepting a recommendation updates this schedule automatically.</p>
          <div><button class="btn">Update schedule</button></div>
        </form>
      </section>
    {/if}

    <section class="card">
      <h2>History</h2>
      <hl-heatmap days={heatDays} weeks={14} endDate={today} heading="Last 14 weeks"></hl-heatmap>
    </section>

    <section class="card">
      <h2>When you complete it</h2>
      <hl-bar-chart data={hourData} stacked heading="Completions by hour of day (local time)" labels={{ value: 'Done', secondary: 'Missed', current: `Scheduled (${a.schedule.preferredTime})` }}></hl-bar-chart>
      <hl-bar-chart data={dowData} stacked heading="By weekday"></hl-bar-chart>
    </section>
  </div>

  <section class="card">
    <h2>Occurrence log</h2>
    {#if data.logs.length === 0}
      <p class="muted">Nothing logged yet.</p>
    {:else}
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Day</th><th>Outcome</th><th>Time</th><th>Amount</th><th>Source</th><th>Note</th></tr></thead>
          <tbody>
            {#each data.logs.slice(0, 30) as log (log.id)}
              <tr>
                <td>{formatDate(log.localDate)}</td>
                <td><span class="badge {log.status === 'DONE' ? 'badge-success' : 'badge-danger'}">{log.status}</span></td>
                <td>{formatDateTime(log.occurredAt, a.schedule.timezone)}</td>
                <td>{log.value ?? '–'} {log.value ? (log.unit ?? '') : ''}</td>
                <td>{log.source === 'INTEGRATION' ? '⌚ device' : 'manual'}</td>
                <td class="muted">{log.note ?? ''}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>

  {#if data.demoTools && editable}
    <section class="card demo">
      <h2>🧪 Demo tools</h2>
      <p class="muted small">
        Imports 14 days of sample history in a "late starter" pattern (usually completed ~75 minutes after {a.schedule.preferredTime}, occasionally missed) so analytics and the
        Recommendation Service have enough data to suggest a better time. Existing days are overwritten.
      </p>
      <form method="POST" action="?/backfill" use:enhance={notify}><button class="btn">Backfill sample history</button></form>
    </section>
  {/if}
</div>

<style>
  .today {
    padding: 0.6rem 0.75rem;
    border-radius: 10px;
    background: var(--hl-surface-2);
    border: 1px solid var(--hl-border);
    margin-bottom: 1rem;
    font-weight: 600;
  }
  .reco-link {
    display: block;
    text-decoration: none;
  }
  .demo {
    border-style: dashed;
  }
</style>
