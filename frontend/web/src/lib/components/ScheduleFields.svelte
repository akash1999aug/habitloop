<script lang="ts">
  import { untrack } from 'svelte';
  import { WEEKDAYS } from '#lib/format.ts';

  interface Props {
    frequency?: 'DAILY' | 'WEEKLY';
    daysOfWeek?: number[];
    preferredTime?: string;
    /** Optional prefix for field names (e.g. `template_`). */
    prefix?: string;
    legend?: string;
  }

  let { frequency = $bindable('DAILY'), daysOfWeek = [1, 3, 5], preferredTime = '07:00', prefix = '', legend = 'Schedule' }: Props = $props();
  // the form owns the selection after the first render (initial value only, by design)
  let selected = $state<number[]>(untrack(() => [...daysOfWeek]));

  function toggle(day: number, on: boolean) {
    selected = on ? [...new Set([...selected, day])].sort() : selected.filter((d) => d !== day);
  }
</script>

<fieldset class="schedule">
  <legend class="label">{legend}</legend>
  <div class="form-grid">
    <label class="field">
      <span>Frequency</span>
      <select name="{prefix}frequency" bind:value={frequency}>
        <option value="DAILY">Every day</option>
        <option value="WEEKLY">Specific days</option>
      </select>
    </label>
    <label class="field">
      <span>Preferred time</span>
      <input type="time" name="{prefix}preferredTime" value={preferredTime} required />
    </label>
  </div>
  {#if frequency === 'WEEKLY'}
    <div class="days" role="group" aria-label="Days of the week">
      {#each WEEKDAYS as day, i (day)}
        <label class="day-chip">
          <input type="checkbox" name="{prefix}daysOfWeek" value={i} checked={selected.includes(i)} onchange={(e) => toggle(i, e.currentTarget.checked)} />
          <span>{day}</span>
        </label>
      {/each}
    </div>
  {/if}
</fieldset>

<style>
  .schedule {
    border: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  legend {
    margin-bottom: 0.4rem;
  }
</style>
