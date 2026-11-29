import type { RecommendationDto } from '@habitloop/contracts';

/** A recommendation as persisted: the public DTO plus ownership, dedupe key and retention. */
export interface StoredRecommendation extends RecommendationDto {
  tenantId: string;
  userId: string;
  /** `${activityId}:${type}:${stable JSON of suggested}` - identity of the suggestion across engine runs. */
  fingerprint: string;
  /** Epoch seconds after which DynamoDB may delete the item (only set on closed recommendations). */
  ttl?: number;
}

/** Strips the storage-only attributes. */
export function toDto(stored: StoredRecommendation): RecommendationDto {
  return {
    id: stored.id,
    activityId: stored.activityId,
    activityName: stored.activityName,
    type: stored.type,
    status: stored.status,
    title: stored.title,
    message: stored.message,
    current: stored.current,
    suggested: stored.suggested,
    confidence: stored.confidence,
    currentCompletionRate: stored.currentCompletionRate,
    expectedCompletionRate: stored.expectedCompletionRate,
    evidence: stored.evidence,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
    respondedAt: stored.respondedAt,
  };
}

/** Pending recommendations: most confident first, then newest. */
export function comparePending(a: RecommendationDto, b: RecommendationDto): number {
  return b.confidence - a.confidence || b.createdAt.localeCompare(a.createdAt);
}

/** History (accepted / dismissed / expired): most recently changed first. */
export function compareHistory(a: RecommendationDto, b: RecommendationDto): number {
  return b.updatedAt.localeCompare(a.updatedAt);
}

/** Pending items first (by confidence), then the history (by update time). */
export function sortRecommendations<T extends RecommendationDto>(items: T[]): T[] {
  const pending = items.filter((r) => r.status === 'PENDING').sort(comparePending);
  const history = items.filter((r) => r.status !== 'PENDING').sort(compareHistory);
  return [...pending, ...history];
}
