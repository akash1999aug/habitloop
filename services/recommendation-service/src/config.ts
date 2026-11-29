import { envBool, envInt, env, loadBaseConfig, type BaseConfig } from '@habitloop/common';

export const SERVICE_NAME = 'recommendation-service';

export interface RecommendationServiceConfig extends BaseConfig {
  dynamodb: {
    table: string;
    /** Create the table (and enable TTL) on start-up - local development only. */
    createTables: boolean;
  };
  upstream: {
    activityServiceUrl: string;
    analyticsServiceUrl: string;
    timeoutMs: number;
  };
  /** A dismissed suggestion is not proposed again (same fingerprint) for this many days. */
  dismissCooldownDays: number;
  /** Closed recommendations (accepted / dismissed / expired) are kept this long as history. */
  historyRetentionDays: number;
}

export const config: RecommendationServiceConfig = {
  ...loadBaseConfig(SERVICE_NAME, 3006),
  dynamodb: {
    table: env('DYNAMODB_TABLE', 'habitloop-recommendations'),
    createTables: envBool('DYNAMODB_CREATE_TABLES', false),
  },
  upstream: {
    activityServiceUrl: env('ACTIVITY_SERVICE_URL', 'http://activity-service:3002'),
    analyticsServiceUrl: env('ANALYTICS_SERVICE_URL', 'http://analytics-service:3005'),
    timeoutMs: envInt('UPSTREAM_TIMEOUT_MS', 5000),
  },
  dismissCooldownDays: envInt('RECOMMENDATION_DISMISS_COOLDOWN_DAYS', 7),
  historyRetentionDays: envInt('RECOMMENDATION_HISTORY_RETENTION_DAYS', 90),
};
