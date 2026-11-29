import type { RecommendationStatus } from '@habitloop/contracts';
import type { StoredRecommendation } from '../recommendations/model.js';

export interface ListFilter {
  status?: RecommendationStatus;
  activityId?: string;
}

export interface SaveOptions {
  /** Only write when the stored item currently has this status (optimistic concurrency). */
  ifStatus?: RecommendationStatus;
}

/**
 * Persistence port of the recommendation service. DynamoDB in production
 * (`DynamoRecommendationRepository`), an in-memory implementation in tests.
 * Every method is scoped to one `(tenant, user)` pair - the partition key - so a user can never reach another user's data.
 */
export abstract class RecommendationRepository {
  abstract get(tenantId: string, userId: string, id: string): Promise<StoredRecommendation | null>;

  /** All recommendations of a user (unsorted), optionally filtered. */
  abstract list(tenantId: string, userId: string, filter?: ListFilter): Promise<StoredRecommendation[]>;

  /** Insert or replace. Returns false when `ifStatus` was given and did not match (nothing written). */
  abstract save(rec: StoredRecommendation, opts?: SaveOptions): Promise<boolean>;

  abstract isEventProcessed(consumer: string, eventId: string): Promise<boolean>;

  /** Remember a processed event until `ttlEpochSeconds` (DynamoDB TTL). */
  abstract markEventProcessed(consumer: string, eventId: string, ttlEpochSeconds: number): Promise<void>;

  /** Throws when the store is unreachable (readiness probe). */
  abstract ping(): Promise<void>;
}
