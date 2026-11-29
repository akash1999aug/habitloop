import { invalidate } from '$app/navigation';
import type { AnalyticsStreamEventDto } from '@habitloop/contracts';
import type { AppState } from './app-state.svelte.ts';

/** Dependency key used by every load function whose data changes when analytics updates. */
export const LIVE_DEPENDENCY = 'app:live';

/**
 * Subscribes to the BFF's `/stream` endpoint (Server-Sent Events proxied from the Analytics Service).
 * Each `analytics.updated` event - after a manual log or a processed wearable event - refreshes the
 * data of the current page (dynamic dashboard updates) and raises a toast for device syncs.
 * Returns a cleanup function (use inside `$effect`).
 */
export function connectLiveUpdates(state: AppState): () => void {
  state.liveStatus = 'connecting';
  const source = new EventSource('/stream');
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;

  source.addEventListener('open', () => {
    state.liveStatus = 'live';
  });
  source.addEventListener('error', () => {
    state.liveStatus = source.readyState === EventSource.CLOSED ? 'offline' : 'connecting';
  });
  source.addEventListener('connected', () => {
    state.liveStatus = 'live';
  });
  source.addEventListener('analytics.updated', (message) => {
    let event: AnalyticsStreamEventDto;
    try {
      event = JSON.parse((message as MessageEvent<string>).data) as AnalyticsStreamEventDto;
    } catch {
      return;
    }
    state.liveStatus = 'live';
    state.recordUpdate(event);
    if (event.source === 'INTEGRATION' && event.activityName) {
      state.toast('device', 'Wearable sync', `${event.activityName} marked ${event.status === 'MISSED' ? 'missed' : 'done'} from a device event`);
    }
    // coalesce bursts (e.g. a history import emits many events)
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void invalidate(LIVE_DEPENDENCY), 400);
  });

  return () => {
    clearTimeout(refreshTimer);
    source.close();
    state.liveStatus = 'idle';
  };
}
