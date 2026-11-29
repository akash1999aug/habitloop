<script lang="ts">
  import { enhance } from '$app/forms';
  import type { LogStatus } from '@habitloop/contracts';
  import { useAppState } from '#lib/state/app-state.svelte.ts';

  interface Props {
    activityId: string;
    activityName: string;
    status: LogStatus | null;
    /** Form action URL (each page that shows the buttons implements a `log` action). */
    action?: string;
  }

  let { activityId, activityName, status, action = '?/log' }: Props = $props();
  const app = useAppState();
  /** Optimistic status while the form action is in flight (undefined = show server state). */
  let optimistic = $state<LogStatus | null | undefined>(undefined);
  const current = $derived(optimistic === undefined ? status : optimistic);
</script>

<form
  method="POST"
  {action}
  class="log-buttons"
  use:enhance={({ formData }) => {
    const previous = current;
    const next = formData.get('status') as LogStatus;
    optimistic = next;
    return async ({ result, update }) => {
      if (result.type === 'failure') {
        optimistic = previous;
        app.toast('error', `Couldn't update ${activityName}`, (result.data as { error?: string } | undefined)?.error);
      } else if (result.type === 'success') {
        app.toast('success', `${activityName} marked ${next === 'DONE' ? 'done' : 'missed'}`);
      }
      await update({ reset: false });
      optimistic = undefined;
    };
  }}
>
  <input type="hidden" name="activityId" value={activityId} />
  <button class="btn btn-sm" class:btn-success={current === 'DONE'} name="status" value="DONE" aria-pressed={current === 'DONE'}>✓ Done</button>
  <button class="btn btn-sm btn-danger" class:active={current === 'MISSED'} name="status" value="MISSED" aria-pressed={current === 'MISSED'}>✗ Missed</button>
</form>

<style>
  .log-buttons {
    display: flex;
    gap: 0.4rem;
  }
  .active {
    background: var(--hl-color-danger);
    color: #fff;
    border-color: var(--hl-color-danger);
  }
</style>
