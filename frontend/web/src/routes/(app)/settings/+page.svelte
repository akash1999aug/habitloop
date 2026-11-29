<script lang="ts">
  import { enhance } from '$app/forms';
  import { COMMON_TIME_ZONES } from '#lib/format.ts';
  import { useAppState } from '#lib/state/app-state.svelte.ts';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const app = useAppState();
  const zones = $derived([...new Set([data.me?.timezone ?? 'UTC', ...COMMON_TIME_ZONES])]);
</script>

<svelte:head><title>Settings · HabitLoop</title></svelte:head>

<div class="stack narrow">
  <h1>Settings</h1>
  <section class="card">
    <h2>Profile</h2>
    <form
      method="POST"
      action="?/update"
      class="stack"
      use:enhance={() => async ({ result, update }) => {
        await update({ reset: false });
        if (result.type === 'success') app.toast('success', 'Profile updated');
      }}
    >
      {#if form && 'error' in form}<p class="alert alert-error" role="alert">{form.error}</p>{/if}
      <div class="form-grid">
        <label class="field"><span>Display name</span><input type="text" name="displayName" value={data.me?.displayName ?? ''} required minlength="2" maxlength="80" /></label>
        <label class="field">
          <span>Time zone</span>
          <select name="timezone" value={data.me?.timezone ?? 'UTC'}>
            {#each zones as zone (zone)}<option value={zone}>{zone}</option>{/each}
          </select>
        </label>
        <label class="field full"><span>Email</span><input type="email" value={data.me?.email ?? ''} disabled /></label>
      </div>
      <p class="muted small">New activities use your time zone; existing activities keep the time zone they were created with.</p>
      <div><button class="btn btn-primary">Save profile</button></div>
    </form>
  </section>

  {#if data.tenant}
    <section class="card">
      <h2>Community</h2>
      <dl class="facts">
        <dt>Name</dt><dd>{data.tenant.name}</dd>
        <dt>Community ID</dt><dd><code>{data.tenant.slug}</code></dd>
        <dt>Members</dt><dd>{data.tenant.memberCount ?? '–'}</dd>
        {#if data.tenant.joinCode}
          <dt>Join code</dt><dd><code>{data.tenant.joinCode}</code> <span class="muted small">— share it with people you want to invite (visible to admins only)</span></dd>
        {/if}
      </dl>
    </section>
  {/if}
</div>

<style>
  .narrow {
    max-width: 760px;
  }
  .facts {
    display: grid;
    grid-template-columns: 140px 1fr;
    gap: 0.5rem 1rem;
    margin: 0;
  }
  dt {
    color: var(--hl-color-muted);
    font-weight: 600;
  }
  dd {
    margin: 0;
  }
  code {
    background: var(--hl-color-primary-soft);
    color: #3730a3;
    padding: 0.1rem 0.35rem;
    border-radius: 6px;
  }
</style>
