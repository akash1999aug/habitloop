<script lang="ts">
  import { enhance } from '$app/forms';
  import type { SubmitFunction } from '$app/forms';
  import ScheduleFields from '#lib/components/ScheduleFields.svelte';
  import { CATEGORY_META, relativeTime } from '#lib/format.ts';
  import { useAppState } from '#lib/state/app-state.svelte.ts';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const app = useAppState();
  let frequency = $state<'DAILY' | 'WEEKLY'>('DAILY');

  const tabs = $derived([
    ['discover', 'Discover'],
    ['joined', 'My challenges'],
    ['invites', `Invites${data.invites.length ? ` (${data.invites.length})` : ''}`],
    ['feed', 'Community feed'],
  ] as const);

  const notify: SubmitFunction = () => async ({ result, update }) => {
    await update();
    if (result.type === 'success') {
      const d = result.data as { action?: string; title?: string };
      if (d.action === 'join') app.toast('success', `Joined “${d.title}”`, 'The challenge activity was added to your activities.');
      if (d.action === 'declineInvite') app.toast('info', 'Invite declined');
    } else if (result.type === 'failure') {
      app.toast('error', 'Action failed', (result.data as { error?: string } | undefined)?.error);
    }
  };
</script>

<svelte:head><title>Challenges · HabitLoop</title></svelte:head>

<div class="stack">
  <div class="spread">
    <div>
      <h1>Challenges</h1>
      <p class="muted">Join public challenges in your community, accept invites to private ones, or start your own.</p>
    </div>
  </div>

  <details class="card create" open={form?.action === 'create'}>
    <summary><h2>＋ Start a challenge</h2></summary>
    <form method="POST" action="?/create" use:enhance class="stack">
      {#if form?.action === 'create' && 'error' in form}<p class="alert alert-error" role="alert">{form.error}</p>{/if}
      <div class="form-grid">
        <label class="field full"><span>Title</span><input type="text" name="title" required minlength="3" maxlength="100" placeholder="30-Day Morning Movement" /></label>
        <label class="field full"><span>Description</span><textarea name="description" maxlength="1000" placeholder="What is the challenge about?"></textarea></label>
        <label class="field">
          <span>Visibility</span>
          <select name="visibility"><option value="PUBLIC">Public — anyone in the community</option><option value="PRIVATE">Private — invite only</option></select>
        </label>
        <label class="field"><span>Start</span><input type="date" name="startDate" value={data.defaults.startDate} required /></label>
        <label class="field"><span>End</span><input type="date" name="endDate" value={data.defaults.endDate} required /></label>
        <label class="field"><span>Goal (check-ins)</span><input type="number" name="goalCount" min="1" max="366" value="20" required /></label>
        <label class="field"><span>Activity name</span><input type="text" name="templateName" maxlength="80" placeholder="Daily walk" /></label>
        <label class="field">
          <span>Category</span>
          <select name="category">{#each Object.entries(CATEGORY_META) as [key, meta] (key)}<option value={key}>{meta.icon} {meta.label}</option>{/each}</select>
        </label>
        <label class="field"><span>Target (optional)</span><input type="number" name="targetValue" min="0" step="any" /></label>
        <label class="field"><span>Unit</span><input type="text" name="targetUnit" maxlength="20" placeholder="steps" /></label>
        <label class="field"><span>Cover colour</span><input type="color" name="coverColor" value="#4f46e5" /></label>
      </div>
      <ScheduleFields bind:frequency legend="Participants' schedule" />
      <div><button class="btn btn-primary">Create challenge</button></div>
    </form>
  </details>

  <nav class="tabs" aria-label="Challenge views">
    {#each tabs as [key, label] (key)}<a href="?tab={key}" aria-current={data.tab === key ? 'page' : undefined}>{label}</a>{/each}
  </nav>

  {#if data.tab === 'invites'}
    {#if data.invites.length === 0}
      <div class="card"><p class="muted">No pending invites.</p></div>
    {:else}
      <div class="grid grid-2">
        {#each data.invites as invite (invite.id)}
          <article class="card">
            <h3>{invite.challengeTitle}</h3>
            <p class="muted small">{invite.inviterName} invited you {relativeTime(invite.createdAt)}</p>
            {#if invite.message}<blockquote>“{invite.message}”</blockquote>{/if}
            <div class="row">
              <form method="POST" action="?/acceptInvite" use:enhance={notify}>
                <input type="hidden" name="inviteId" value={invite.id} />
                <button class="btn btn-primary btn-sm">Accept &amp; join</button>
              </form>
              <form method="POST" action="?/declineInvite" use:enhance={notify}>
                <input type="hidden" name="inviteId" value={invite.id} />
                <button class="btn btn-sm">Decline</button>
              </form>
            </div>
          </article>
        {/each}
      </div>
    {/if}
  {:else if data.tab === 'feed'}
    <section class="card">
      {#if data.feed.length === 0}
        <p class="muted">Nothing here yet — join a challenge to see check-ins from your community.</p>
      {:else}
        <ul class="list">
          {#each data.feed as item (item.id)}
            <li class="spread">
              <span>{item.message} <a class="small" href={`/challenges/${item.challengeId}`}>· {item.challengeTitle}</a></span>
              <span class="muted small">{relativeTime(item.createdAt)}</span>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {:else if data.challenges.length === 0}
    <div class="card"><p class="muted">{data.tab === 'joined' ? "You haven't joined a challenge yet." : 'No open public challenges right now — start one!'}</p></div>
  {:else}
    <div class="grid grid-3">
      {#each data.challenges as challenge (challenge.id)}
        <hl-challenge-card {challenge} href={`/challenges/${challenge.id}`}>
          <div slot="actions" class="row">
            {#if !challenge.joined && challenge.status !== 'ENDED'}
              <form method="POST" action="?/join" use:enhance={notify}>
                <input type="hidden" name="challengeId" value={challenge.id} />
                <button class="btn btn-sm btn-primary">Join</button>
              </form>
            {/if}
            <a class="btn btn-sm" href={`/challenges/${challenge.id}`}>View</a>
          </div>
        </hl-challenge-card>
      {/each}
    </div>
  {/if}
</div>

<style>
  .create summary {
    cursor: pointer;
    list-style: none;
  }
  .create summary::-webkit-details-marker {
    display: none;
  }
  .create summary h2 {
    display: inline;
  }
  .create[open] summary {
    margin-bottom: 1rem;
  }
  blockquote {
    margin: 0 0 0.75rem;
    padding: 0.5rem 0.75rem;
    border-left: 3px solid var(--hl-color-primary);
    background: var(--hl-surface-2);
    border-radius: 0 8px 8px 0;
  }
  input[type='color'] {
    height: 2.4rem;
    padding: 0.2rem;
    border: 1px solid var(--hl-border);
    border-radius: 10px;
    width: 100%;
    background: #fff;
  }
</style>
