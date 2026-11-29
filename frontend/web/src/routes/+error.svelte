<script lang="ts">
  import { page } from '$app/state';
</script>

<svelte:head><title>{page.status} · HabitLoop</title></svelte:head>

<main class="error">
  <div class="card">
    <p class="code">{page.status}</p>
    <h1>{page.error?.message ?? 'Something went wrong'}</h1>
    <p class="muted">If this keeps happening, try again in a moment.</p>
    <a class="btn btn-primary" href="/">Back to HabitLoop</a>
  </div>
</main>

<style>
  .error {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 1rem;
  }
  .card {
    max-width: 440px;
    text-align: center;
  }
  .code {
    font-size: 3rem;
    font-weight: 800;
    color: var(--hl-color-primary);
    margin: 0;
  }
</style>
