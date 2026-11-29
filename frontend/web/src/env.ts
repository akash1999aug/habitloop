import { defineEnvVars } from '@sveltejs/kit/env';

/** Runtime configuration (twelve-factor). Values come from docker-compose locally and the ECS task definition on AWS. */
const url = (fallback: string) => (value: string | undefined) => (value && value.trim() ? value.trim().replace(/\/$/, '') : fallback);
const text = (fallback: string) => (value: string | undefined) => (value && value.trim() ? value.trim() : fallback);
const flag = (fallback: boolean) => (value: string | undefined) => (value === undefined || value === '' ? fallback : ['1', 'true', 'yes', 'on'].includes(value.toLowerCase()));

export const variables = defineEnvVars({
  USER_SERVICE_URL: { description: 'User Service base URL', schema: url('http://localhost:3001') },
  ACTIVITY_SERVICE_URL: { description: 'Activity Service base URL', schema: url('http://localhost:3002') },
  CHALLENGE_SERVICE_URL: { description: 'Challenge Service base URL', schema: url('http://localhost:3003') },
  INTEGRATION_SERVICE_URL: { description: 'Integration Service base URL', schema: url('http://localhost:3004') },
  ANALYTICS_SERVICE_URL: { description: 'Analytics Service base URL', schema: url('http://localhost:3005') },
  RECOMMENDATION_SERVICE_URL: { description: 'Recommendation Service base URL', schema: url('http://localhost:3006') },
  JWT_ISSUER: { description: 'Expected access-token issuer', schema: text('habitloop-user-service') },
  JWT_AUDIENCE: { description: 'Expected access-token audience', schema: text('habitloop') },
  COOKIE_SECURE: { description: 'Send session cookies only over HTTPS', schema: flag(true) },
  DEMO_TOOLS: { description: 'Show demo helpers (history backfill)', schema: flag(false) },
});
