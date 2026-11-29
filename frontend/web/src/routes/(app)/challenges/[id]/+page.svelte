<script lang="ts">
  import { enhance } from '$app/forms';
  import type { SubmitFunction } from '$app/forms';
  import { formatDate, pct, relativeTime, scheduleText } from '#lib/format.ts';
  import { useAppState } from '#lib/state/app-state.svelte.ts';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const app = useAppState();
  const c = $derived(data.challenge);
  const me = $derived(data.leaderboard.find((e) => e.userId === data.user.id));
  const progress = $derived(c.joined ? { doneCount: me?.doneCount ?? 0, goalCount: c.goalCount, rank: me?.rank } : undefined);

  const notify: SubmitFunction = () => async ({ result, update }) => {
    await update();
    if (result.type === 'success') {
      const d = result.data as { action: string; count?: number };
      if (d.action === 'join') app.toast('success', `Joined “${c.title}”`, 'Its activity is now in your activity list.');
      if (d.action === 'leave') app.toast('info', 'You left the challenge');
      if (d.action === 'invite') app.toast('success', `${d.count} invite${d.count === 1 ? '' : 's'} sent`);
    } else if (result.type === 'failure') {
      app.toast('error', 'Action failed', (result.data as { error?: string } | undefined)?.error);
    }
  };
</script>

<svelte:head><title>{c.title} · HabitLoop</title></svelte:head>

<div class="stack">
  <p class="small"><a href="/challenges">← Challenges</a></p>
  {#if data.banner === 'created'}<p class="alert alert-success">🎉 Challenge created — you're the first participant. Invite members below.</p>{/if}
  {#if data.banner === 'joined'}<p class="alert alert-success">You joined “{c.title}”. Its activity was added to your activities.</p>{/if}
  {#if form && 'error' in form}<p class="alert alert-error" role="alert">{form.error}</p>{/if}

  <div class="layout">
    <div class="stack">
      <hl-challenge-card challenge={c} {progress}>
        <div slot="actions" class="row">
          {#if !c.joined && c.status !== 'ENDED'}
            <form method="POST" action="?/join" use:enhance={notify}><button class="btn btn-primary btn-sm">Join challenge</button></form>
          {:else if c.joined}
            {#if c.myActivityId}<a class="btn btn-sm" href={`/activities/${c.myActivityId}`}>My activity</a>{/if}
            <form method="POST" action="?/leave" use:enhance={notify}><button class="btn btn-sm btn-danger">Leave</button></form>
          {/if}
        </div>
      </hl-challenge-card>

      <section class="card">
        <h2>Details</h2>
        <dl class="facts">
          <dt>Activity</dt><dd>{c.activityTemplate.name} — {scheduleText(c.activityTemplate)}{c.activityTemplate.targetValue ? ` · ${c.activityTemplate.targetValue} ${c.activityTemplate.targetUnit ?? ''}` : ''}</dd>
          <dt>Runs</dt><dd>{formatDate(c.startDate)} – {formatDate(c.endDate)}</dd>
          <dt>Goal</dt><dd>{c.goalCount} check-ins</dd>
          <dt>Created by</dt><dd>{c.ownerName}</dd>
        </dl>
      </section>

      {#if (c.joined || c.ownerId === data.user.id) && c.status !== 'ENDED'}
        <section class="card">
          <h2>Invite members</h2>
          {#if data.invitable.length === 0}
            <p class="muted small">Everyone in your community is already participating.</p>
          {:else}
            <form method="POST" action="?/invite" use:enhance={notify} class="stack">
              <div class="members">
                {#each data.invitable as m (m.id)}
                  <label class="member"><input type="checkbox" name="inviteeIds" value={m.id} /> {m.displayName}</label>
                {/each}
              </div>
              <label class="field"><span>Message (optional)</span><input type="text" name="message" maxlength="280" placeholder="Join me!" /></label>
              <div><button class="btn btn-primary btn-sm">Send invites</button></div>
            </form>
          {/if}
        </section>
      {/if}
    </div>

    <div class="stack">
      <section class="card">
        <h2>Leaderboard</h2>
        {#if data.leaderboard.length === 0}
          <p class="muted small">No check-ins yet.</p>
        {:else}
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>#</th><th>Member</th><th>Check-ins</th><th>Streak</th><th>Rate</th></tr></thead>
              <tbody>
                {#each data.leaderboard as e (e.userId)}
                  <tr class:me={e.userId === data.user.id}>
                    <td>{e.rank <= 3 ? ['🥇', '🥈', '🥉'][e.rank - 1] : e.rank}</td>
                    <td>{e.displayName}{e.userId === data.user.id ? ' (you)' : ''}</td>
                    <td>{e.doneCount} / {c.goalCount}</td>
                    <td>🔥 {e.currentStreak}</td>
                    <td>{pct(e.completionRate)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </section>
      <section class="card">
        <h2>Activity feed</h2>
        {#if data.feed.length === 0}
          <p class="muted small">Nothing yet.</p>
        {:else}
          <ul class="list">
            {#each data.feed as item (item.id)}
              <li class="spread"><span>{item.message}</span><span class="muted small">{relativeTime(item.createdAt)}</span></li>
            {/each}
          </ul>
        {/if}
      </section>
    </div>
  </div>
</div>

<style>
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 1rem;
    align-items: start;
  }
  .facts {
    display: grid;
    grid-template-columns: 110px 1fr;
    gap: 0.45rem 1rem;
    margin: 0;
  }
  dt {
    color: var(--hl-color-muted);
    font-weight: 600;
  }
  dd {
    margin: 0;
  }
  .members {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
    gap: 0.4rem;
  }
  .member {
    display: flex;
    gap: 0.45rem;
    align-items: center;
    padding: 0.4rem 0.55rem;
    border: 1px solid var(--hl-border);
    border-radius: 9px;
    font-size: 0.9rem;
  }
  tr.me {
    background: var(--hl-color-primary-soft);
  }
  @media (max-width: 960px) {
    .layout {
      grid-template-columns: 1fr;
    }
  }
</style>
