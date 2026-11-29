import { env, envInt, envOptional, loadBaseConfig, type BaseConfig } from '@habitloop/common';
import { resolveEncryptionKey } from './crypto/secret-cipher.js';

export const SERVICE_NAME = 'integration-service';

/** Webhook bodies larger than this are rejected with 413. */
export const MAX_WEBHOOK_BODY_BYTES = 64 * 1024;

export interface IntegrationServiceConfig extends BaseConfig {
  activityServiceUrl: string;
  /** AES-256-GCM key protecting webhook secrets at rest. */
  encryptionKey: Buffer;
  /** true when the key was derived because INTEGRATION_ENCRYPTION_KEY is not set (development only). */
  encryptionKeyDerived: boolean;
  /** Where this service reaches its own public webhook (used by the device simulator). */
  selfBaseUrl: string;
  /** Optional public origin prefixed to `ConnectionDto.webhookPath` (empty = path only). */
  publicBaseUrl: string;
}

const base = loadBaseConfig(SERVICE_NAME, 3004);
const encryption = resolveEncryptionKey(envOptional('INTEGRATION_ENCRYPTION_KEY'), base.nodeEnv);

export const config: IntegrationServiceConfig = {
  ...base,
  activityServiceUrl: env('ACTIVITY_SERVICE_URL', 'http://activity-service:3002'),
  encryptionKey: encryption.key,
  encryptionKeyDerived: encryption.derived,
  selfBaseUrl: env('SELF_BASE_URL', `http://127.0.0.1:${base.port}`).replace(/\/+$/, ''),
  publicBaseUrl: env('PUBLIC_BASE_URL', '').replace(/\/+$/, ''),
};
