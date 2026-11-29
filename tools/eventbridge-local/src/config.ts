import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { upperSnake } from './util.js';

/** How the emulator reaches (and dead-letters for) one Lambda function. */
export interface LambdaEndpoint {
  /** Invocation URL (Lambda Runtime Interface Emulator); undefined when not configured. */
  url?: string;
  /** SQS queue receiving the invocation record once all attempts failed. */
  dlqQueue: string;
  /** Environment variable that configures `url` (for error messages). */
  urlVariable: string;
}

export interface Config {
  port: number;
  rulesFile: string;
  sqsEndpoint: string;
  accountId: string;
  region: string;
  /** Overrides the bus name from rules.json when EVENT_BUS_NAME is set. */
  busName?: string;
  lambdaEndpoint(functionName: string): LambdaEndpoint;
}

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));

/**
 * Reads the emulator configuration from the environment:
 *   PORT (4010), RULES_FILE (../../infra/events/rules.json), SQS_ENDPOINT (http://localhost:9324),
 *   SQS_ACCOUNT_ID (000000000000), AWS_REGION (us-east-1), EVENT_BUS_NAME,
 *   LAMBDA_<FUNCTION>_URL and LAMBDA_DLQ_<FUNCTION> (default `<function>-dlq`).
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 4010);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Invalid PORT: ${env.PORT}`);
  return {
    port,
    rulesFile: env.RULES_FILE ?? resolve(PACKAGE_DIR, '../../infra/events/rules.json'),
    sqsEndpoint: (env.SQS_ENDPOINT ?? 'http://localhost:9324').replace(/\/+$/, ''),
    accountId: env.SQS_ACCOUNT_ID ?? '000000000000',
    region: env.AWS_REGION ?? 'us-east-1',
    ...(env.EVENT_BUS_NAME ? { busName: env.EVENT_BUS_NAME } : {}),
    lambdaEndpoint: (functionName) => {
      const key = upperSnake(functionName);
      const urlVariable = `LAMBDA_${key}_URL`;
      return {
        url: env[urlVariable] || undefined,
        dlqQueue: env[`LAMBDA_DLQ_${key}`] || `${functionName}-dlq`,
        urlVariable,
      };
    },
  };
}
