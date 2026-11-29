import { RequestMethod, ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { envBool, envInt, type BaseConfig } from '../config.js';
import { AllExceptionsFilter } from '../errors/all-exceptions.filter.js';
import { initLogger } from '../logging/logger.js';
import { requestContextMiddleware } from '../logging/request-context.js';

export interface BootstrapOptions {
  /** Root Nest module of the service. */
  module: unknown;
  config: BaseConfig;
  /** First path segment the service owns behind the gateway, e.g. `activities` -> `/api/activities/*`. */
  routePrefix: string;
  swagger: { title: string; description: string; tags?: string[] };
  /** Keep the raw request body (needed to verify webhook signatures). */
  rawBody?: boolean;
}

/** Minimal hardening headers (the ALB/CloudFront adds TLS/HSTS in AWS). */
function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  next();
}

/** Paths that are NOT under the `/api` prefix. */
export const PREFIX_EXCLUSIONS = [
  { path: 'health', method: RequestMethod.GET },
  { path: '.well-known/jwks.json', method: RequestMethod.GET },
  { path: 'internal/{*path}', method: RequestMethod.ALL },
];

export function buildOpenApiDocument(app: INestApplication, opts: BootstrapOptions): OpenAPIObject {
  const builder = new DocumentBuilder()
    .setTitle(opts.swagger.title)
    .setDescription(opts.swagger.description)
    .setVersion(opts.config.version)
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Access token from POST /api/auth/login' }, 'bearer')
    .addApiKey({ type: 'apiKey', in: 'header', name: 'x-internal-token', description: 'Service-to-service token (internal routes only)' }, 'internal')
    .addServer('http://localhost:8080', 'Local gateway (docker compose)')
    .addServer('/', 'Same origin');
  for (const tag of opts.swagger.tags ?? []) builder.addTag(tag);
  return SwaggerModule.createDocument(app, builder.build());
}

/**
 * Creates and starts a HabitLoop NestJS service with the shared conventions:
 * JSON logging, request ids, global validation, uniform errors, `/api` prefix,
 * Swagger UI at `/api/<prefix>/docs` (JSON at `/api/<prefix>/docs-json`), graceful shutdown.
 */
export async function bootstrapService(opts: BootstrapOptions): Promise<NestExpressApplication> {
  const logger = initLogger(opts.config.serviceName, opts.config.logLevel);
  const app = await NestFactory.create<NestExpressApplication>(opts.module as never, {
    logger,
    rawBody: opts.rawBody ?? false,
  });
  app.disable('x-powered-by');
  // Trust exactly the proxy hops in front of the service (nginx = 1; CloudFront + ALB = 2) so `req.ip` is the
  // real client address. `true` would trust the left-most X-Forwarded-For entry, which clients can spoof.
  app.set('trust proxy', envInt('TRUST_PROXY_HOPS', 1));
  app.use(requestContextMiddleware);
  app.use(securityHeaders);
  app.setGlobalPrefix('api', { exclude: PREFIX_EXCLUSIONS });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter(logger));
  app.enableShutdownHooks();

  // Swagger UI / OpenAPI JSON (deliverable API docs); set SWAGGER_ENABLED=false to hide them in production.
  const swagger = envBool('SWAGGER_ENABLED', true);
  if (swagger) {
    const document = buildOpenApiDocument(app, opts);
    SwaggerModule.setup(`api/${opts.routePrefix}/docs`, app, document, {
      jsonDocumentUrl: `api/${opts.routePrefix}/docs-json`,
      customSiteTitle: opts.swagger.title,
      swaggerOptions: { persistAuthorization: true, displayRequestDuration: true },
    });
  }

  await app.listen(opts.config.port, '0.0.0.0');
  logger.info(`${opts.config.serviceName} listening`, { port: opts.config.port, ...(swagger ? { docs: `/api/${opts.routePrefix}/docs` } : {}) });
  return app;
}
