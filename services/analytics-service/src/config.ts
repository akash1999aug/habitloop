import { env, envBool, envInt, loadBaseConfig, type BaseConfig } from '@habitloop/common';

export const SERVICE_NAME = 'analytics-service';

export interface AnalyticsServiceConfig extends BaseConfig {
  dynamo: {
    /** Single table holding every analytics item (`DYNAMODB_TABLE`). */
    table: string;
    /** Create the table (and TTL) at startup when missing - local DynamoDB only (`DYNAMODB_CREATE_TABLES`). */
    createTables: boolean;
  };
  stream: {
    /** How often each SSE connection polls the caller's summary version. */
    pollMs: number;
    /** Heartbeat interval keeping idle SSE connections open through proxies / load balancers. */
    heartbeatMs: number;
    /** Open SSE streams allowed per caller on this instance (`STREAM_MAX_PER_USER`). */
    maxPerUser: number;
  };
}

export const config: AnalyticsServiceConfig = {
  ...loadBaseConfig(SERVICE_NAME, 3005),
  dynamo: {
    table: env('DYNAMODB_TABLE', 'habitloop-analytics'),
    createTables: envBool('DYNAMODB_CREATE_TABLES', false),
  },
  stream: {
    pollMs: Math.max(100, envInt('STREAM_POLL_MS', 2000)),
    heartbeatMs: Math.max(1000, envInt('STREAM_HEARTBEAT_MS', 15_000)),
    maxPerUser: Math.max(1, envInt('STREAM_MAX_PER_USER', 5)),
  },
};
