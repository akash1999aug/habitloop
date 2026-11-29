import type { RequestHandler } from './$types';

/** Liveness probe for Docker / ALB target group / ECS. */
export const GET: RequestHandler = () => Response.json({ status: 'ok', service: 'web' });
