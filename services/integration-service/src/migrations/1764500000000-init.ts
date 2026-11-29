import type { MigrationInterface, QueryRunner } from 'typeorm';
import { OUTBOX_TABLES_SQL, runSql, tenantRlsSql } from '@habitloop/common/typeorm';

export class Init1764500000000 implements MigrationInterface {
  name = 'Init1764500000000';

  async up(q: QueryRunner): Promise<void> {
    await runSql(q, [
      `CREATE TYPE connection_status AS ENUM ('CONNECTED', 'DISCONNECTED')`,
      `CREATE TYPE partner_event_status AS ENUM ('RECEIVED', 'NORMALIZED', 'REJECTED')`,
      `CREATE TABLE integration_connections (
         id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
         tenant_id uuid NOT NULL,
         user_id uuid NOT NULL,
         provider varchar(30) NOT NULL,
         status connection_status NOT NULL DEFAULT 'CONNECTED',
         external_account_id varchar(80) NOT NULL,
         webhook_secret_enc text NOT NULL,
         mappings jsonb NOT NULL DEFAULT '[]'::jsonb,
         timezone varchar(64) NOT NULL,
         last_event_at timestamptz NULL,
         event_count int NOT NULL DEFAULT 0,
         created_at timestamptz NOT NULL DEFAULT now(),
         updated_at timestamptz NOT NULL DEFAULT now(),
         disconnected_at timestamptz NULL
       )`,
      // one live connection per provider per user; history of disconnected ones is kept
      `CREATE UNIQUE INDEX uq_connections_active ON integration_connections (tenant_id, user_id, provider) WHERE status = 'CONNECTED'`,
      `CREATE INDEX ix_connections_user ON integration_connections (tenant_id, user_id, created_at DESC)`,
      ...tenantRlsSql('integration_connections'),
      // NOT row-level secured: resolves the tenant of an unauthenticated webhook call
      `CREATE TABLE webhook_routes (
         connection_id uuid PRIMARY KEY REFERENCES integration_connections(id) ON DELETE CASCADE,
         tenant_id uuid NOT NULL,
         provider varchar(30) NOT NULL
       )`,
      `CREATE TABLE partner_events (
         id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
         tenant_id uuid NOT NULL,
         user_id uuid NOT NULL,
         connection_id uuid NOT NULL REFERENCES integration_connections(id) ON DELETE CASCADE,
         provider varchar(30) NOT NULL,
         external_event_id varchar(120) NOT NULL,
         payload jsonb NOT NULL,
         status partner_event_status NOT NULL DEFAULT 'RECEIVED',
         reasons jsonb NULL,
         summary varchar(280) NULL,
         received_at timestamptz NOT NULL DEFAULT now(),
         processed_at timestamptz NULL,
         CONSTRAINT uq_partner_events_connection_external UNIQUE (connection_id, external_event_id)
       )`,
      `CREATE INDEX ix_partner_events_user ON partner_events (tenant_id, user_id, received_at DESC)`,
      `CREATE INDEX ix_partner_events_connection ON partner_events (tenant_id, connection_id, received_at DESC)`,
      ...tenantRlsSql('partner_events'),
      ...OUTBOX_TABLES_SQL,
    ]);
  }

  async down(q: QueryRunner): Promise<void> {
    await runSql(q, [
      `DROP TABLE IF EXISTS processed_events`,
      `DROP TABLE IF EXISTS outbox_events`,
      `DROP TABLE IF EXISTS partner_events`,
      `DROP TABLE IF EXISTS webhook_routes`,
      `DROP TABLE IF EXISTS integration_connections`,
      `DROP TYPE IF EXISTS partner_event_status`,
      `DROP TYPE IF EXISTS connection_status`,
    ]);
  }
}
