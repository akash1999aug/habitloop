<script lang="ts">
  import { enhance } from '$app/forms';
  import ScheduleFields from '#lib/components/ScheduleFields.svelte';
  import { CATEGORY_META } from '#lib/format.ts';
  import type { ActivityCategory } from '@habitloop/contracts';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();

  const suggestions: { name: string; category: ActivityCategory; time: string; target?: [number, string] }[] = [
    { name: 'Morning Run', category: 'FITNESS', time: '06:00', target: [5, 'km'] },
    { name: 'Meditate 10 minutes', category: 'MINDFULNESS', time: '07:00', target: [10, 'min'] },
    { name: 'Read 20 pages', category: 'LEARNING', time: '21:00', target: [20, 'pages'] },
    { name: 'Drink 2L of water', category: 'HEALTH', time: '09:00', target: [2000, 'ml'] },
  ];
  let name = $state('');
  let category = $state<ActivityCategory>('FITNESS');
  let time = $state('06:00');
  let targetValue = $state<number | undefined>(5);
  let targetUnit = $state('km');
  let frequency = $state<'DAILY' | 'WEEKLY'>('DAILY');
  let scheduleKey = $state(0);

  function pick(s: (typeof suggestions)[number]) {
    name = s.name;
    category = s.category;
    time = s.time;
    targetValue = s.target?.[0];
    targetUnit = s.target?.[1] ?? '';
    scheduleKey++;
  }
</script>

<svelte:head><title>Your first habit · HabitLoop</title></svelte:head>

<main class="wrap">
  <div class="card">
    <p class="step">Step 2 of 2</p>
    <h1>Welcome, {data.user.name.split(' ')[0]}! What do you want to build?</h1>
    <p class="muted">Pick a suggestion or describe your own habit. You can change the schedule any time — HabitLoop will also suggest better times once it learns your rhythm.</p>

    <div class="suggestions">
      {#each suggestions as s (s.name)}
        <button type="button" class="chip" onclick={() => pick(s)}>{CATEGORY_META[s.category].icon} {s.name} · {s.time}</button>
      {/each}
    </div>

    <form method="POST" action="?/create" use:enhance class="stack">
      {#if form?.error}<p class="alert alert-error" role="alert">{form.error}</p>{/if}
      <div class="form-grid">
        <label class="field full"><span>Habit name</span><input type="text" name="name" bind:value={name} placeholder="e.g. Morning Run" required maxlength="80" /></label>
        <label class="field">
          <span>Category</span>
          <select name="category" bind:value={category}>
            {#each Object.entries(CATEGORY_META) as [key, meta] (key)}<option value={key}>{meta.icon} {meta.label}</option>{/each}
          </select>
        </label>
        <label class="field"><span>Daily target (optional)</span><input type="number" name="targetValue" bind:value={targetValue} min="0" step="any" /></label>
        <label class="field"><span>Unit</span><input type="text" name="targetUnit" bind:value={targetUnit} maxlength="20" placeholder="km, min, pages" /></label>
      </div>
      {#key scheduleKey}
        <ScheduleFields bind:frequency preferredTime={time} />
      {/key}
      <div class="row">
        <button class="btn btn-primary">Create habit &amp; open dashboard</button>
        <a class="btn btn-ghost" href="/dashboard">Skip for now</a>
      </div>
    </form>
  </div>
</main>

<style>
  .wrap {
    max-width: 720px;
    margin: 0 auto;
    padding: 3rem 1.25rem;
  }
  .step {
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--hl-color-primary);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .suggestions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 1rem 0 1.25rem;
  }
  .chip {
    border: 1px solid var(--hl-border);
    background: var(--hl-surface-2);
    border-radius: 999px;
    padding: 0.4rem 0.8rem;
    font: inherit;
    font-size: 0.85rem;
    cursor: pointer;
  }
  .chip:hover {
    border-color: var(--hl-color-primary);
    color: var(--hl-color-primary);
  }
</style>
