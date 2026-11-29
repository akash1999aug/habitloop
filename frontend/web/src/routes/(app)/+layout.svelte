<script lang="ts">
  import { page } from '$app/state';
  import { useAppState } from '#lib/state/app-state.svelte.ts';
  import { connectLiveUpdates } from '#lib/state/live.svelte.ts';
  import type { LayoutProps } from './$types';

  let { data, children }: LayoutProps = $props();
  const app = useAppState();
  let menuOpen = $state(false);

  const nav = [
    { href: '/dashboard', label: 'Dashboard', icon: '🏠' },
    { href: '/activities', label: 'Activities', icon: '✅' },
    { href: '/analytics', label: 'Analytics', icon: '📈' },
    { href: '/challenges', label: 'Challenges', icon: '🏆' },
    { href: '/integrations', label: 'Integrations', icon: '⌚' },
    { href: '/recommendations', label: 'Recommendations', icon: '✨' },
    { href: '/settings', label: 'Settings', icon: '⚙️' },
  ];
  const isActive = (href: string) => page.url.pathname === href || page.url.pathname.startsWith(`${href}/`);
  const initials = $derived(
    data.user.name
      .split(/\s+/)
      .map((p) => p[0])
      .slice(0, 2)
      .join('')
      .toUpperCase(),
  );

  // one live SSE connection for the whole signed-in session (dynamic dashboard updates)
  $effect(() => connectLiveUpdates(app));
  // close the mobile menu after navigating
  $effect(() => {
    void page.url.pathname;
    menuOpen = false;
  });
</script>

<div class="shell">
  <aside class="sidebar" class:open={menuOpen}>
    <a class="brand" href="/dashboard"><span class="logo" aria-hidden="true">∞</span> HabitLoop</a>
    <nav aria-label="Main">
      {#each nav as item (item.href)}
        <a href={item.href} aria-current={isActive(item.href) ? 'page' : undefined}><span aria-hidden="true">{item.icon}</span>{item.label}</a>
      {/each}
    </nav>
    <div class="tenant">
      <span class="label">Community</span>
      <strong>{data.user.tenantSlug}</strong>
      <span class="badge {data.user.role === 'ADMIN' ? 'badge-primary' : ''}">{data.user.role === 'ADMIN' ? 'Admin' : 'Member'}</span>
    </div>
  </aside>

  <div class="main">
    <header class="topbar">
      <button class="btn btn-ghost menu" type="button" aria-label="Toggle navigation" aria-expanded={menuOpen} onclick={() => (menuOpen = !menuOpen)}>☰</button>
      <div class="live" title="Live updates from analytics (Server-Sent Events)">
        <span class="dot dot-{app.liveStatus}" aria-hidden="true"></span>
        <span>{app.liveLabel}</span>
      </div>
      <div class="user">
        <span class="avatar" aria-hidden="true">{initials}</span>
        <div class="who">
          <strong>{data.user.name}</strong>
          <span class="muted small">{data.user.timezone}</span>
        </div>
        <form method="POST" action="/logout">
          <button class="btn btn-sm">Sign out</button>
        </form>
      </div>
    </header>
    <main class="content">
      {@render children()}
    </main>
  </div>
</div>

<style>
  .shell {
    display: grid;
    grid-template-columns: 240px minmax(0, 1fr);
    min-height: 100vh;
    /* keep the sidebar column dark for the full page height (the sidebar itself is sticky) */
    background: linear-gradient(90deg, #0f172a 0 240px, var(--app-bg) 240px);
  }
  .sidebar {
    background: #0f172a;
    color: #cbd5e1;
    padding: 1.25rem 0.9rem;
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
    position: sticky;
    top: 0;
    height: 100vh;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    color: #fff;
    font-weight: 800;
    font-size: 1.15rem;
    padding: 0 0.4rem;
    text-decoration: none;
  }
  .logo {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: 9px;
    background: var(--hl-color-primary);
    font-size: 1.25rem;
  }
  nav {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  nav a {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    padding: 0.55rem 0.7rem;
    border-radius: 10px;
    color: #cbd5e1;
    font-weight: 500;
    text-decoration: none;
  }
  nav a:hover {
    background: #1e293b;
    color: #fff;
  }
  nav a[aria-current='page'] {
    background: var(--hl-color-primary);
    color: #fff;
  }
  .tenant {
    margin-top: auto;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.8rem;
    border-radius: 12px;
    background: #1e293b;
    font-size: 0.85rem;
  }
  .tenant .label {
    color: #94a3b8;
    font-size: 0.72rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .tenant strong {
    color: #fff;
    word-break: break-all;
  }
  .tenant .badge {
    align-self: flex-start;
  }
  .main {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .topbar {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.75rem 1.5rem;
    background: #fff;
    border-bottom: 1px solid var(--hl-border);
    position: sticky;
    top: 0;
    z-index: 10;
  }
  .menu {
    display: none;
  }
  .live {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--hl-color-muted);
    padding: 0.25rem 0.65rem;
    border-radius: 999px;
    background: var(--hl-surface-2);
    border: 1px solid var(--hl-border);
  }
  .dot {
    width: 0.55rem;
    height: 0.55rem;
    border-radius: 999px;
    background: #94a3b8;
  }
  .dot-live {
    background: var(--hl-color-success);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--hl-color-success) 25%, transparent);
  }
  .dot-connecting,
  .dot-offline {
    background: var(--hl-color-warning);
  }
  .user {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 0.65rem;
  }
  .avatar {
    display: grid;
    place-items: center;
    width: 2.2rem;
    height: 2.2rem;
    border-radius: 999px;
    background: var(--hl-color-primary-soft);
    color: var(--hl-color-primary);
    font-weight: 800;
    font-size: 0.85rem;
  }
  .who {
    display: flex;
    flex-direction: column;
    line-height: 1.2;
  }
  .content {
    padding: 1.5rem;
    max-width: 1280px;
    width: 100%;
  }
  @media (max-width: 900px) {
    .shell {
      grid-template-columns: 1fr;
      background: var(--app-bg);
    }
    .sidebar {
      position: fixed;
      inset: 0 auto 0 0;
      width: 250px;
      z-index: 40;
      transform: translateX(-100%);
      transition: transform 0.2s;
    }
    .sidebar.open {
      transform: none;
    }
    .menu {
      display: inline-flex;
    }
    .who {
      display: none;
    }
    .topbar,
    .content {
      padding-inline: 1rem;
    }
  }
</style>
