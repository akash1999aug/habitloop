<script lang="ts">
  import { untrack } from 'svelte';
  import { enhance } from '$app/forms';
  import { COMMON_TIME_ZONES } from '#lib/format.ts';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();

  const failed = (action: string) => (form?.action === action ? form : null);
  const values = (action: string): Record<string, string> => (failed(action)?.values as Record<string, string> | undefined) ?? {};

  // initial UI state comes from the server (query string / failed submission); the user drives it afterwards
  let tab = $state<'login' | 'register'>(untrack(() => (form?.action === 'register' ? 'register' : data.mode)));
  let tenantMode = $state<'JOIN' | 'CREATE'>(untrack(() => (values('register').tenantMode as 'JOIN' | 'CREATE') ?? 'JOIN'));
  let timezone = $state(untrack(() => values('register').timezone ?? 'UTC'));
  let busy = $state(false);

  $effect(() => {
    if (!values('register').timezone) timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  });

  const zones = $derived([...new Set([timezone, ...COMMON_TIME_ZONES])]);
  const submit = () => {
    busy = true;
    return async ({ update }: { update: () => Promise<void> }) => {
      await update();
      busy = false;
    };
  };
</script>

<svelte:head><title>Welcome · HabitLoop</title></svelte:head>

<main class="onboarding">
  <section class="hero">
    <div class="brand"><span class="logo" aria-hidden="true">∞</span> HabitLoop</div>
    <h1>Build habits that stick — together.</h1>
    <p>Track your daily activities, join community challenges, sync your wearables and let HabitLoop suggest the times you are most likely to follow through.</p>
    <ul class="points">
      <li><span>📅</span> Habits with flexible schedules and streaks</li>
      <li><span>🏆</span> Public &amp; private community challenges</li>
      <li><span>⌚</span> Wearable and partner app integrations</li>
      <li><span>✨</span> Personalised timing recommendations</li>
    </ul>
    <p class="demo">Demo community: <code>habitloop-demo</code> · join code <code>DEMO2026</code></p>
  </section>

  <section class="panel card">
    <div class="tabs" role="tablist">
      <a href="?mode=login" role="tab" aria-current={tab === 'login' ? 'page' : undefined} onclick={(e) => { e.preventDefault(); tab = 'login'; }}>Sign in</a>
      <a href="?mode=register" role="tab" aria-current={tab === 'register' ? 'page' : undefined} onclick={(e) => { e.preventDefault(); tab = 'register'; }}>Create account</a>
    </div>

    {#if tab === 'login'}
      <form method="POST" action="?/login" use:enhance={submit} class="stack">
        {#if failed('login')}<p class="alert alert-error" role="alert">{failed('login')?.error}</p>{/if}
        <label class="field"><span>Community</span><input type="text" name="tenantSlug" placeholder="habitloop-demo" value={values('login').tenantSlug ?? ''} required autocomplete="organization" /></label>
        <label class="field"><span>Email</span><input type="email" name="email" value={values('login').email ?? ''} required autocomplete="email" /></label>
        <label class="field"><span>Password</span><input type="password" name="password" required autocomplete="current-password" /></label>
        <button class="btn btn-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    {:else}
      <form method="POST" action="?/register" use:enhance={submit} class="stack">
        {#if failed('register')}<p class="alert alert-error" role="alert">{failed('register')?.error}</p>{/if}
        <div class="segmented" role="radiogroup" aria-label="Community">
          <label class:active={tenantMode === 'JOIN'}><input type="radio" name="tenantMode" value="JOIN" bind:group={tenantMode} /> Join a community</label>
          <label class:active={tenantMode === 'CREATE'}><input type="radio" name="tenantMode" value="CREATE" bind:group={tenantMode} /> Create a community</label>
        </div>
        {#if tenantMode === 'CREATE'}
          <label class="field"><span>Community name</span><input type="text" name="tenantName" placeholder="Acme Wellness" value={values('register').tenantName ?? ''} required minlength="2" /></label>
        {/if}
        <div class="form-grid">
          <label class="field"><span>Community ID</span><input type="text" name="tenantSlug" placeholder={tenantMode === 'JOIN' ? 'habitloop-demo' : 'acme-wellness'} value={values('register').tenantSlug ?? ''} required pattern={'[a-z0-9]([a-z0-9\\-]*[a-z0-9])?'} title="Lowercase letters, digits and dashes" /></label>
          <label class="field"><span>{tenantMode === 'JOIN' ? 'Join code' : 'Join code (optional)'}</span><input type="text" name="joinCode" placeholder={tenantMode === 'JOIN' ? 'DEMO2026' : 'auto-generated'} value={values('register').joinCode ?? ''} required={tenantMode === 'JOIN'} /></label>
        </div>
        <label class="field"><span>Your name</span><input type="text" name="displayName" value={values('register').displayName ?? ''} required minlength="2" autocomplete="name" /></label>
        <label class="field"><span>Email</span><input type="email" name="email" value={values('register').email ?? ''} required autocomplete="email" /></label>
        <label class="field"><span>Password</span><input type="password" name="password" required minlength="8" autocomplete="new-password" /></label>
        <label class="field">
          <span>Time zone</span>
          <select name="timezone" bind:value={timezone}>
            {#each zones as zone (zone)}<option value={zone}>{zone}</option>{/each}
          </select>
        </label>
        <button class="btn btn-primary" disabled={busy}>{busy ? 'Creating your account…' : 'Create account'}</button>
      </form>
    {/if}
  </section>
</main>

<style>
  .onboarding {
    min-height: 100vh;
    display: grid;
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
    gap: 2rem;
    align-items: center;
    max-width: 1100px;
    margin: 0 auto;
    padding: 2rem 1.25rem;
  }
  .hero h1 {
    font-size: clamp(1.8rem, 3.5vw, 2.6rem);
    margin: 1rem 0;
  }
  .hero p {
    color: #475569;
    font-size: 1.05rem;
    max-width: 34rem;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-weight: 800;
    font-size: 1.2rem;
    color: var(--hl-color-primary);
  }
  .logo {
    display: grid;
    place-items: center;
    width: 2.2rem;
    height: 2.2rem;
    border-radius: 10px;
    background: var(--hl-color-primary);
    color: #fff;
    font-size: 1.4rem;
  }
  .points {
    list-style: none;
    padding: 0;
    display: grid;
    gap: 0.6rem;
    margin: 1.5rem 0;
  }
  .points li {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    font-weight: 500;
  }
  .points span {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: 9px;
    background: #fff;
    border: 1px solid var(--hl-border);
  }
  .demo {
    font-size: 0.9rem !important;
  }
  code {
    background: #e0e7ff;
    color: #3730a3;
    padding: 0.1rem 0.35rem;
    border-radius: 6px;
    font-size: 0.85rem;
  }
  .panel {
    padding: 1.5rem;
  }
  .segmented {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.35rem;
    background: var(--hl-surface-2);
    border: 1px solid var(--hl-border);
    border-radius: 12px;
    padding: 0.25rem;
  }
  .segmented label {
    text-align: center;
    padding: 0.45rem;
    border-radius: 9px;
    font-weight: 600;
    font-size: 0.88rem;
    cursor: pointer;
    color: var(--hl-color-muted);
  }
  .segmented label.active {
    background: #fff;
    color: var(--hl-text);
    box-shadow: var(--shadow-sm);
  }
  .segmented input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  @media (max-width: 860px) {
    .onboarding {
      grid-template-columns: 1fr;
    }
  }
</style>
