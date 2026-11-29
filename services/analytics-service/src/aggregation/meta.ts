import type { ActivityCategory, ActivitySchedule, ActivityStatus } from '@habitloop/contracts';
import type { ActivityMeta } from '../domain/types.js';
import type { ActivityStatsItem } from '../store/items.js';

/** Activity metadata carried by an event (event-carried state transfer). */
export interface IncomingMeta {
  name: string;
  category?: ActivityCategory | null;
  schedule: ActivitySchedule;
  /** Absent / null = not linked to a challenge. */
  challengeId?: string | null;
  /** Absent for `ActivityLogged` (the event does not know the lifecycle status). */
  status?: ActivityStatus;
}

export interface MergedMeta {
  meta: ActivityMeta;
  /** Instant of the event that supplied `meta`. */
  metaAt: string;
}

export function metaOfItem(item: ActivityStatsItem): MergedMeta {
  return {
    meta: {
      name: item.name,
      category: item.category ?? null,
      status: item.status,
      schedule: item.schedule ?? null,
      challengeId: item.challengeId ?? null,
    },
    metaAt: item.metaAt ?? '',
  };
}

/**
 * Merges the metadata of an event into the stored one. Events may arrive out of order, so the newest event
 * wins: metadata from an event older than the stored `metaAt` is ignored. Returns `undefined` when there is
 * neither stored nor incoming metadata (nothing to compute stats for).
 */
export function mergeActivityMeta(existing: ActivityStatsItem | undefined, incoming: IncomingMeta | undefined, at: string): MergedMeta | undefined {
  const stored = existing ? metaOfItem(existing) : undefined;
  if (!incoming) return stored;
  if (stored && stored.metaAt > at) return stored;
  return {
    meta: {
      name: incoming.name,
      category: incoming.category ?? null,
      status: incoming.status ?? stored?.meta.status ?? 'ACTIVE',
      schedule: incoming.schedule,
      challengeId: incoming.challengeId ?? null,
    },
    metaAt: at,
  };
}
