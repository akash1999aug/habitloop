<script lang="ts">
  import { CATEGORY_META, WEEKDAYS, formatDate, pct } from '#lib/format.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const activities = $derived(data.summary?.activities ?? []);
  const sum = (key: 'hourDone' | 'hourMissed' | 'dowDone' | 'dowMissed', size: number) =>
    Array.from({ length: size }, (_, i) => activities.reduce((t, a) => t + (a[key][i] ?? 0), 0));
  const hourChart = $derived.by(() => {
    const done = sum('hourDone', 24);
    const missed = sum('hourMissed', 24);
    return done.map((v, h) => ({ label: String(h).padStart(2, '0'), value: v, secondary: missed[h] }));
  });
  const dowChart = $derived.by(() => {
    const done = sum('dowDone', 7);
    const missed = sum('dowMissed', 7);
    return WEEKDAYS.map((label, d) => ({ label, value: done[d], secondary: missed[d] }));
  });
  const rangeRate = $derived.by(() => {
    const done = data.trends.reduce((t, p) => t + p.done, 0);
    const missed = data.trends.reduce((t, p) => t + p.missed, 0);
    return done + missed ? done / (done + missed) : null;
  });
</script>

<svelte:head><title>Analytics · HabitLoop</title></svelte:head>

<div class="stack">
  <div class="spread">
    <div>
      <h1>Analytics</h1>
      <p class="muted">Completion trends, streaks, time-of-day patterns, challenge standings and community cohorts.</p>
    </div>
    <nav class="tabs" aria-label="Range">
      {#each data.ranges as r (r)}<a href="?range={r}" aria-current={data.range === r ? 'page' : undefined}>{r} days</a>{/each}
    </nav>
  </div>

  <section class="grid grid-4" aria-label="Summary">
    <hl-stat-tile label={`Completion (${data.range}d)`} value={pct(rangeRate)} hint={`All time ${pct(data.summary?.completionRate)}`} icon="📈"></hl-stat-tile>
    <hl-stat-tile label="Current streak" value={`${data.summary?.currentStreak ?? 0} days`} hint={`Best ${data.summary?.bestStreak ?? 0} days`} icon="🔥"></hl-stat-tile>
    <hl-stat-tile label="Total check-ins" value={data.summary?.totalDone ?? 0} hint={`${data.summary?.totalMissed ?? 0} missed`} icon="✅"></hl-stat-tile>
    <hl-stat-tile label="Active habits" value={data.summary?.activeActivities ?? 0} hint="tracked right now" icon="🌱"></hl-stat-tile>
  </section>

  <section class="card">
    <h2>Daily completions</h2>
    <hl-trend-chart points={data.trends} heading={`Done vs missed over the last ${data.range} days`}></hl-trend-chart>
  </section>

  <section class="card">
    <h2>Consistency by activity</h2>
    {#if activities.length === 0}
      <p class="muted">No activity statistics yet — log a few occurrences to see your consistency.</p>
    {:else}
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Activity</th><th>Completion</th><th>Current streak</th><th>Longest</th><th>Done</th><th>Missed</th><th>Last done</th></tr></thead>
          <tbody>
            {#each activities as a (a.activityId)}
              <tr>
                <td><a href={`/activities/${a.activityId}`}>{a.category ? CATEGORY_META[a.category].icon : '⭐'} {a.name}</a></td>
                <td><div class="row"><hl-progress-ring value={a.completionRate} size={38}></hl-progress-ring></div></td>
                <td>🔥 {a.currentStreak}</td>
                <td>{a.longestStreak}</td>
                <td>{a.doneCount}</td>
                <td>{a.missedCount}</td>
                <td>{a.lastDoneDate ? formatDate(a.lastDoneDate) : '–'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>

  <div class="grid grid-2">
    <section class="card">
      <h2>Time of day</h2>
      <hl-bar-chart data={hourChart} stacked heading="All activities — completions by local hour"></hl-bar-chart>
    </section>
    <section class="card">
      <h2>Weekdays</h2>
      <hl-bar-chart data={dowChart} stacked heading="Done vs missed by weekday"></hl-bar-chart>
    </section>
  </div>

  <div class="grid grid-2">
    <section class="card">
      <h2>Challenge standings</h2>
      {#if data.standings.length === 0}
        <p class="muted">You haven't joined a challenge yet. <a href="/challenges">Find one →</a></p>
      {:else}
        <ul class="list">
          {#each data.standings as s (s.challenge.id)}
            <li class="spread">
              <span><a href={`/challenges/${s.challenge.id}`}>{s.challenge.title}</a><br /><span class="muted small">{s.me?.doneCount ?? 0} / {s.challenge.goalCount} check-ins · leader: {s.leader?.displayName ?? '–'}</span></span>
              <span class="badge badge-primary">#{s.me?.rank ?? '–'} of {s.participants}</span>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
    <section class="card">
      <h2>Community cohorts</h2>
      <p class="muted small">Share of members (by signup week) with at least one completed habit in each following week.</p>
      {#if data.cohorts.length === 0}
        <p class="muted">Not enough data yet.</p>
      {:else}
        <div class="table-wrap">
          <table class="table cohort">
            <thead>
              <tr><th>Cohort</th><th>Users</th>{#each Array.from({ length: 5 }, (_, i) => i) as w (w)}<th>W{w}</th>{/each}</tr>
            </thead>
            <tbody>
              {#each data.cohorts as c (c.cohort)}
                <tr>
                  <td>{c.cohort}</td>
                  <td>{c.users}</td>
                  {#each Array.from({ length: 5 }, (_, i) => c.retention[i]) as r, i (i)}
                    <td class="cell" style={r === undefined ? '' : `background: color-mix(in srgb, var(--hl-color-primary) ${Math.round(r * 80)}%, white)`}>{r === undefined ? '' : pct(r)}</td>
                  {/each}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </section>
  </div>
</div>

<style>
  .cohort .cell {
    text-align: center;
    font-weight: 600;
    font-size: 0.8rem;
  }
</style>
