import { getContext, setContext } from 'svelte';
import type { AnalyticsStreamEventDto } from '@habitloop/contracts';

export type ToastKind = 'success' | 'error' | 'info' | 'device';

export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  message?: string;
}

export type LiveStatus = 'idle' | 'connecting' | 'live' | 'offline';

/**
 * Rune-based application state shared by every page of the signed-in app.
 * One instance per browser tab, created in the root layout and provided through Svelte context
 * (never a module singleton, so SSR requests can't leak state between users).
 */
export class AppState {
  toasts = $state<Toast[]>([]);
  liveStatus = $state<LiveStatus>('idle');
  /** Last analytics update pushed over SSE (manual log or device event). */
  lastUpdate = $state<AnalyticsStreamEventDto | null>(null);
  /** Increments on every pushed update - pages can react to it. */
  updateCount = $state(0);

  readonly liveLabel = $derived(
    this.liveStatus === 'live' ? 'Live' : this.liveStatus === 'connecting' ? 'Connecting…' : this.liveStatus === 'offline' ? 'Reconnecting…' : 'Offline',
  );

  private seq = 0;

  toast(kind: ToastKind, title: string, message?: string, ttlMs = 5000): void {
    const id = ++this.seq;
    this.toasts.push({ id, kind, title, message });
    if (ttlMs > 0) setTimeout(() => this.dismiss(id), ttlMs);
  }

  dismiss(id: number): void {
    this.toasts = this.toasts.filter((t) => t.id !== id);
  }

  recordUpdate(event: AnalyticsStreamEventDto): void {
    this.lastUpdate = event;
    this.updateCount += 1;
  }
}

const KEY = Symbol('habitloop-app-state');

export function provideAppState(): AppState {
  return setContext(KEY, new AppState());
}

export function useAppState(): AppState {
  const state = getContext<AppState | undefined>(KEY);
  if (!state) throw new Error('AppState not provided - call provideAppState() in the root layout');
  return state;
}
