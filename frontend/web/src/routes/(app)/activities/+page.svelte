<script lang="ts">
  import { enhance } from '$app/forms';
  import LogButtons from '#lib/components/LogButtons.svelte';
  import ScheduleFields from '#lib/components/ScheduleFields.svelte';
  import { CATEGORY_META } from '#lib/format.ts';
  import { useAppState } from '#lib/state/app-state.svelte.ts';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const app = useAppState();
  const statsById = $derived(new Map(data.stats.map((s) => [s.activityId, s])));
  let frequency = $state<'DAILY' | 'WEEKLY'>('DAILY');
  let formKey = $state(0);
  const views = [
    ['active', 'Active'],
    ['paused', 'Paused'],
    ['completed', 'Completed'],
    ['archived', 'Archived'],
  ] as const;
</script>

<svelte:head><title>Activities · HabitLoop</title></svelte:head>

<div class="stack">
  <div class="spread">
    <div>
      <h1>Activities</h1>
      <p class="muted">Your habits, their schedule rules and today's status.</p>
    </div>
  </div>

  <details class="card create" id="create" open={data.activities.length === 0 || form?.action === 'create'}>
    <summary><h2>＋ New activity</h2></summary>
    {#key formKey}
      <form
        method="POST"
        action="?/create"
        class="stack"
        use:enhance={() => async ({ result, update }) => {
          await update();
          if (result.type === 'success') {
            app.toast('success', 'Activity created', (result.data as { created?: { name: string } })?.created?.name);
            formKey++;
          }
        }}
      >
        {#if form?.action === 'create' && 'error' in form}<p class="alert alert-error" role="alert">{form.error}</p>{/if}
        <div class="form-grid">
          <label class="field full"><span>Name</span><input type="text" name="name" required maxlength="80" placeholder="e.g. Morning Run" /></label>
          <label class="field">
            <span>Category</span>
            <select name="category">
              {#each Object.entries(CATEGORY_META) as [key, meta] (key)}<option value={key}>{meta.icon} {meta.label}</option>{/each}
            </select>
          </label>
          <label class="field"><span>Target (optional)</span><input type="number" name="targetValue" min="0" step="any" placeholder="5" /></label>
          <label class="field"><span>Unit</span><input type="text" name="targetUnit" maxlength="20" placeholder="km" /></label>
          <label class="field"><span>Colour</span><input type="color" name="color" value="#4f46e5" /></label>
          <label class="field full"><span>Description (optional)</span><input type="text" name="description" maxlength="500" placeholder="Why this habit matters to you" /></label>
        </div>
        <ScheduleFields bind:frequency />
        <div><button class="btn btn-primary">Create activity</button></div>
      </form>
    {/key}
  </details>

  <nav class="tabs" aria-label="Filter activities">
    {#each views as [key, label] (key)}
      <a href="?view={key}" aria-current={data.view === key ? 'page' : undefined}>{label}</a>
    {/each}
  </nav>

  {#if data.activities.length === 0}
    <div class="card"><p class="muted">No {data.view} activities.</p></div>
  {:else}
    <div class="grid grid-3">
      {#each data.activities as activity (activity.id)}
        <hl-activity-summary {activity} stats={statsById.get(activity.id)} href={`/activities/${activity.id}`}>
          {#if activity.status === 'ACTIVE' && activity.today?.scheduled}
            <div slot="actions" class="spread">
              <LogButtons activityId={activity.id} activityName={activity.name} status={activity.today?.status ?? null} />
              <a class="btn btn-sm btn-ghost" href={`/activities/${activity.id}`}>Details</a>
            </div>
          {:else}
            <div slot="actions"><a class="btn btn-sm" href={`/activities/${activity.id}`}>Details</a></div>
          {/if}
        </hl-activity-summary>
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
    margin: 0;
  }
  .create[open] summary {
    margin-bottom: 1rem;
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
