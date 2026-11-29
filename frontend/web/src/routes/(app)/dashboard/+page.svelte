<script lang="ts">
  import LogButtons from '#lib/components/LogButtons.svelte';
  import { formatDate, greeting, pct, relativeTime } from '#lib/format.ts';
  import { useAppState } from '#lib/state/app-state.svelte.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const app = useAppState();

  const statsById = $derived(new Map((data.summary?.activities ?? []).map((s) => [s.activityId, s])));
  const firstName = $derived(data.user.name.split(' ')[0]);
  const doneToday = $derived(data.today.filter((a) => a.today?.status === 'DONE').length);
  const todayLabel = $derived(new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: data.user.timezone }));
  const topRecommendation = $derived(data.recommendations[0]);
</script>

<svelte:head><title>Dashboard · HabitLoop</title></svelte:head>

<div class="stack">
  <div class="spread">
    <div>
      <h1>{greeting(data.user.timezone)}, {firstName}</h1>
      <p class="muted">{todayLabel} · {doneToday} of {data.today.length} scheduled habits done today</p>
    </div>
    <div class="row">
      {#if app.lastUpdate}<span class="badge badge-success" title="Last live update">● Updated {relativeTime(app.lastUpdate.at)}</span>{/if}
      <a class="btn btn-primary" href="/activities#create">＋ New activity</a>
    </div>
  </div>

  {#if data.welcome}
    <p class="alert alert-success">🎉 Your first habit is ready. Mark it done when you complete it — your streaks, analytics and timing suggestions build up from there.</p>
  {/if}

  <section class="grid grid-4" aria-label="Key figures">
    <hl-stat-tile label="Current streak" value={`${data.summary?.currentStreak ?? 0} days`} hint={`Best: ${data.summary?.bestStreak ?? 0} days`} icon="🔥" trend={(data.summary?.currentStreak ?? 0) > 0 ? 'up' : 'flat'}></hl-stat-tile>
    <hl-stat-tile label="Completion rate" value={pct(data.summary?.completionRate)} hint={`${data.summary?.totalDone ?? 0} done · ${data.summary?.totalMissed ?? 0} missed`} icon="✅"></hl-stat-tile>
    <hl-stat-tile label="Done today" value={`${doneToday}/${data.today.length}`} hint={data.today.length ? 'scheduled for today' : 'nothing scheduled'} icon="📅"></hl-stat-tile>
    <hl-stat-tile label="Active habits" value={data.summary?.activeActivities ?? data.today.length} hint="being tracked" icon="🌱"></hl-stat-tile>
  </section>

  <div class="layout">
    <section class="card">
      <div class="card-header">
        <h2>Today</h2>
        <a href="/activities" class="small">All activities →</a>
      </div>
      {#if data.today.length === 0}
        <p class="muted">Nothing scheduled for today. <a href="/activities#create">Create an activity</a> or enjoy your rest day.</p>
      {:else}
        <div class="grid">
          {#each data.today as activity (activity.id)}
            <hl-activity-summary {activity} stats={statsById.get(activity.id)} compact href={`/activities/${activity.id}`}>
              <div slot="actions">
                <LogButtons activityId={activity.id} activityName={activity.name} status={activity.today?.status ?? null} />
              </div>
            </hl-activity-summary>
          {/each}
        </div>
      {/if}
    </section>

    <div class="stack">
      <section class="card">
        <h2>Last 14 days</h2>
        <hl-trend-chart points={data.trends} heading="Done vs missed per day"></hl-trend-chart>
      </section>

      <section class="card reco">
        <div class="card-header">
          <h2>✨ Recommendations</h2>
          <a class="small" href="/recommendations">Open →</a>
        </div>
        {#if topRecommendation}
          <p><strong>{topRecommendation.title}</strong></p>
          <p class="muted small">{topRecommendation.message}</p>
          <a class="btn btn-sm btn-primary" href="/recommendations">Review {data.recommendations.length} suggestion{data.recommendations.length === 1 ? '' : 's'}</a>
        {:else}
          <p class="muted small">Keep logging — HabitLoop suggests better times and frequencies once it has seen a few days of your rhythm.</p>
        {/if}
      </section>
    </div>
  </div>

  <div class="grid grid-2">
    <section class="card">
      <h2>Recent activity</h2>
      {#if data.recent.length === 0}
        <p class="muted small">No check-ins yet.</p>
      {:else}
        <ul class="list">
          {#each data.recent as log (log.id)}
            <li class="spread">
              <span>
                <span class="badge {log.status === 'DONE' ? 'badge-success' : 'badge-danger'}">{log.status === 'DONE' ? '✓ Done' : '✗ Missed'}</span>
                <strong>{log.activityName}</strong>
                <span class="muted small">· {formatDate(log.localDate)}</span>
                {#if log.source === 'INTEGRATION'}<span class="badge badge-primary" title={log.note ?? 'Synced from a device'}>⌚ device</span>{/if}
              </span>
              <span class="muted small">{relativeTime(log.createdAt)}</span>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
    <section class="card">
      <div class="card-header">
        <h2>Community</h2>
        <a class="small" href="/challenges?tab=feed">Challenge feed →</a>
      </div>
      {#if data.feed.length === 0}
        <p class="muted small">Join a challenge to see what your community is up to.</p>
      {:else}
        <ul class="list">
          {#each data.feed as item (item.id)}
            <li>
              <span>{item.message}</span>
              <div class="muted small">{item.challengeTitle} · {relativeTime(item.createdAt)}</div>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  </div>
</div>

<style>
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
    gap: 1rem;
    align-items: start;
  }
  .reco {
    background: linear-gradient(135deg, #eef2ff, #fff 60%);
  }
  @media (max-width: 1000px) {
    .layout {
      grid-template-columns: 1fr;
    }
  }
</style>
