/**
 * Twelve-factor configuration helpers. All configuration comes from environment variables:
 *  - locally from docker-compose / .env
 *  - on AWS from the ECS task definition (plain values) and AWS Secrets Manager (secrets injected as env vars)
 */

export function envOptional(name: string): string | undefined {
  const v = process.env[name];
  return v === undefined || v.trim() === '' ? undefined : v.trim();
}

export function env(name: string, fallback?: string): string {
  const v = envOptional(name);
  if (v !== undefined) return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required environment variable: ${name}`);
}

export function envInt(name: string, fallback: number): number {
  const v = envOptional(name);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`Environment variable ${name} must be a number, got '${v}'`);
  return Math.trunc(n);
}

export function envBool(name: string, fallback: boolean): boolean {
  const v = envOptional(name);
  if (v === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export interface AwsConfig {
  region: string;
  /** Optional endpoint overrides used for local emulators (unset on AWS). */
  eventBridgeEndpoint?: string;
  sqsEndpoint?: string;
  dynamoDbEndpoint?: string;
}

export interface BaseConfig {
  serviceName: string;
  version: string;
  port: number;
  nodeEnv: string;
  logLevel: string;
  aws: AwsConfig;
  events: {
    enabled: boolean;
    busName: string;
  };
  sqs: {
    queueUrl?: string;
    waitTimeSeconds: number;
    maxMessages: number;
  };
  auth: {
    jwksUrl: string;
    issuer: string;
    audience: string;
    internalToken: string;
  };
}

export function loadBaseConfig(serviceName: string, defaultPort: number): BaseConfig {
  // make the service name available to loggers created during module construction
  process.env.SERVICE_NAME = serviceName;
  const awsEndpoint = envOptional('AWS_ENDPOINT_URL');
  if (env('NODE_ENV', 'development') === 'production' && !envOptional('INTERNAL_API_TOKEN')) {
    // never fall back to the well-known development token in production
    throw new Error('INTERNAL_API_TOKEN must be set when NODE_ENV=production');
  }
  return {
    serviceName,
    version: env('SERVICE_VERSION', 'dev'),
    port: envInt('PORT', defaultPort),
    nodeEnv: env('NODE_ENV', 'development'),
    logLevel: env('LOG_LEVEL', 'info'),
    aws: {
      region: env('AWS_REGION', env('AWS_DEFAULT_REGION', 'us-east-1')),
      eventBridgeEndpoint: envOptional('AWS_ENDPOINT_URL_EVENTBRIDGE') ?? awsEndpoint,
      sqsEndpoint: envOptional('AWS_ENDPOINT_URL_SQS') ?? awsEndpoint,
      dynamoDbEndpoint: envOptional('AWS_ENDPOINT_URL_DYNAMODB') ?? awsEndpoint,
    },
    events: {
      enabled: envBool('EVENTS_ENABLED', true),
      busName: env('EVENT_BUS_NAME', 'habitloop-events'),
    },
    sqs: {
      queueUrl: envOptional('SQS_QUEUE_URL'),
      waitTimeSeconds: envInt('SQS_WAIT_TIME_SECONDS', 20),
      maxMessages: envInt('SQS_MAX_MESSAGES', 10),
    },
    auth: {
      jwksUrl: env('JWKS_URL', 'http://user-service:3001/.well-known/jwks.json'),
      issuer: env('JWT_ISSUER', 'habitloop-user-service'),
      audience: env('JWT_AUDIENCE', 'habitloop'),
      internalToken: env('INTERNAL_API_TOKEN', 'local-dev-internal-token-change-me'),
    },
  };
}
