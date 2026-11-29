<script lang="ts">
  import { useAppState } from '#lib/state/app-state.svelte.ts';

  const app = useAppState();
  const icons = { success: '✓', error: '!', info: 'i', device: '⌚' } as const;
</script>

<div class="toasts" aria-live="polite" aria-atomic="false">
  {#each app.toasts as toast (toast.id)}
    <div class="toast toast-{toast.kind}" role="status">
      <span class="icon" aria-hidden="true">{icons[toast.kind]}</span>
      <div class="body">
        <strong>{toast.title}</strong>
        {#if toast.message}<span>{toast.message}</span>{/if}
      </div>
      <button class="close" type="button" aria-label="Dismiss notification" onclick={() => app.dismiss(toast.id)}>×</button>
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    right: 1rem;
    bottom: 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    z-index: 50;
    max-width: min(380px, calc(100vw - 2rem));
  }
  .toast {
    display: flex;
    gap: 0.65rem;
    align-items: flex-start;
    background: #0f172a;
    color: #f8fafc;
    padding: 0.7rem 0.8rem;
    border-radius: 12px;
    box-shadow: 0 10px 30px rgb(15 23 42 / 0.25);
    animation: slide 0.18s ease-out;
  }
  .icon {
    flex: none;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 999px;
    display: grid;
    place-items: center;
    font-weight: 800;
    font-size: 0.8rem;
    background: #334155;
  }
  .toast-success .icon {
    background: var(--hl-color-success);
  }
  .toast-error .icon {
    background: var(--hl-color-danger);
  }
  .toast-device .icon {
    background: #0ea5e9;
  }
  .body {
    display: flex;
    flex-direction: column;
    font-size: 0.88rem;
    flex: 1;
  }
  .body span {
    color: #cbd5e1;
  }
  .close {
    background: none;
    border: none;
    color: #94a3b8;
    font-size: 1.1rem;
    cursor: pointer;
    line-height: 1;
  }
  @keyframes slide {
    from {
      transform: translateY(8px);
      opacity: 0;
    }
  }
</style>
