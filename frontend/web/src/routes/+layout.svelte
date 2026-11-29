<script lang="ts">
  import '../app.css';
  import Toasts from '#lib/components/Toasts.svelte';
  import { provideAppState } from '#lib/state/app-state.svelte.ts';

  let { children } = $props();
  provideAppState();
</script>

{@render children()}
<Toasts />
