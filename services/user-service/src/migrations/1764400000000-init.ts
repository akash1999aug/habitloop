import type { MigrationInterface, QueryRunner } from 'typeorm';
import { OUTBOX_TABLES_SQL, runSql, tenantRlsSql } from '@habitloop/common/typeorm';

export class Init1764400000000 implements MigrationInterface {
  name = 'Init1764400000000';

  async up(q: QueryRunner): Promise<void> {
    await runSql(q, [
      `CREATE TYPE user_role AS ENUM ('ADMIN', 'MEMBER')`,
      `CREATE TABLE tenants (
         id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
         slug varchar(50) NOT NULL UNIQUE,
         name varchar(120) NOT NULL,
         join_code varchar(40) NOT NULL,
         created_at timestamptz NOT NULL DEFAULT now()
       )`,
      `CREATE TABLE users (
         id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
         tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
         email varchar(254) NOT NULL,
         password_hash varchar(300) NOT NULL,
         display_name varchar(80) NOT NULL,
         role user_role NOT NULL DEFAULT 'MEMBER',
         timezone varchar(64) NOT NULL DEFAULT 'UTC',
         created_at timestamptz NOT NULL DEFAULT now(),
         updated_at timestamptz NOT NULL DEFAULT now(),
         last_login_at timestamptz NULL
       )`,
      `CREATE UNIQUE INDEX uq_users_tenant_email ON users (tenant_id, lower(email))`,
      ...tenantRlsSql('users'),
      `CREATE TABLE refresh_tokens (
         id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
         tenant_id uuid NOT NULL,
         user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
         token_hash char(64) NOT NULL UNIQUE,
         family_id uuid NOT NULL,
         expires_at timestamptz NOT NULL,
         revoked_at timestamptz NULL,
         replaced_by uuid NULL,
         created_at timestamptz NOT NULL DEFAULT now()
       )`,
      `CREATE INDEX ix_refresh_tokens_family ON refresh_tokens (family_id)`,
      ...tenantRlsSql('refresh_tokens'),
      `CREATE TABLE signing_keys (
         kid varchar(64) PRIMARY KEY,
         private_pem text NOT NULL,
         public_jwk jsonb NOT NULL,
         active boolean NOT NULL DEFAULT true,
         created_at timestamptz NOT NULL DEFAULT now()
       )`,
      ...OUTBOX_TABLES_SQL,
    ]);
  }

  async down(q: QueryRunner): Promise<void> {
    await runSql(q, [
      `DROP TABLE IF EXISTS processed_events`,
      `DROP TABLE IF EXISTS outbox_events`,
      `DROP TABLE IF EXISTS signing_keys`,
      `DROP TABLE IF EXISTS refresh_tokens`,
      `DROP TABLE IF EXISTS users`,
      `DROP TABLE IF EXISTS tenants`,
      `DROP TYPE IF EXISTS user_role`,
    ]);
  }
}
