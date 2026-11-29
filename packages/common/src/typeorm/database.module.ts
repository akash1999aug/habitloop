import { readFileSync } from 'node:fs';
import { type DynamicModule, Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { DataSourceOptions, MixedList } from 'typeorm';
import { env, envBool, envInt, envOptional } from '../config.js';
import { OutboxEventEntity, ProcessedEventEntity } from './entities.js';
import { OutboxRelay, OutboxService } from './outbox.js';
import { TenantDb } from './tenant-db.js';

export interface DatabaseModuleOptions {
  serviceName: string;
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  entities: MixedList<Function>;
  // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
  migrations: MixedList<Function>;
}

/**
 * Postgres connection settings from the environment.
 * Either DATABASE_URL or DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD (the latter is what ECS injects
 * from the Secrets Manager secret of the service's database user). DB_SSL=true for Amazon RDS.
 */
export function postgresOptionsFromEnv(serviceName: string): DataSourceOptions {
  const url = envOptional('DATABASE_URL');
  const sslEnabled = envBool('DB_SSL', false);
  const caPath = envOptional('DB_SSL_CA_PATH');
  const ssl = sslEnabled ? (caPath ? { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true } : { rejectUnauthorized: false }) : false;
  const connection = url
    ? { url }
    : {
        host: env('DB_HOST', 'localhost'),
        port: envInt('DB_PORT', 5432),
        database: env('DB_NAME'),
        username: env('DB_USER'),
        password: env('DB_PASSWORD'),
      };
  return {
    type: 'postgres',
    ...connection,
    ssl,
    applicationName: serviceName,
    extra: { max: envInt('DB_POOL_MAX', 10), connectionTimeoutMillis: 5_000 },
  } as DataSourceOptions;
}

@Global()
@Module({})
export class DatabaseModule {
  static forRoot(options: DatabaseModuleOptions): DynamicModule {
    const entities = [...(Array.isArray(options.entities) ? options.entities : Object.values(options.entities)), OutboxEventEntity, ProcessedEventEntity];
    return {
      module: DatabaseModule,
      imports: [
        TypeOrmModule.forRootAsync({
          useFactory: () => ({
            ...postgresOptionsFromEnv(options.serviceName),
            entities,
            migrations: options.migrations,
            migrationsRun: envBool('DB_MIGRATIONS_RUN', true),
            migrationsTableName: 'typeorm_migrations',
            synchronize: false,
            logging: envBool('DB_LOGGING', false) ? 'all' : ['error', 'warn', 'migration'],
            retryAttempts: envInt('DB_RETRY_ATTEMPTS', 10),
            retryDelay: 3_000,
          }),
        }),
      ],
      providers: [OutboxRelay, OutboxService, TenantDb],
      exports: [TypeOrmModule, OutboxService, OutboxRelay, TenantDb],
    };
  }
}
