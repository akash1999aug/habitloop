import type { MigrationInterface, QueryRunner } from 'typeorm';
import { OUTBOX_TABLES_SQL, runSql, tenantRlsSql } from '@habitloop/common/typeorm';

export class Init1764400100000 implements MigrationInterface {
  name = 'Init1764400100000';

  async up(q: QueryRunner): Promise<void> {
    await runSql(q, [
      `CREATE TYPE activity_category AS ENUM ('FITNESS', 'MINDFULNESS', 'LEARNING', 'HEALTH', 'PRODUCTIVITY', 'SOCIAL', 'OTHER')`,
      `CREATE TYPE activity_status AS ENUM ('ACTIVE', 'PAUSED', 'COMPLETED', 'ARCHIVED')`,
      `CREATE TYPE log_status AS ENUM ('DONE', 'MISSED')`,
      `CREATE TYPE log_source AS ENUM ('MANUAL', 'INTEGRATION')`,
      `CREATE TABLE activities (
         id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
         tenant_id uuid NOT NULL,
         user_id uuid NOT NULL,
         name varchar(80) NOT NULL,
         description varchar(500) NULL,
         category activity_category NOT NULL DEFAULT 'OTHER',
         schedule jsonb NOT NULL,
         target_value numeric(12,2) NULL,
         target_unit varchar(20) NULL,
         status activity_status NOT NULL DEFAULT 'ACTIVE',
         challenge_id uuid NULL,
         color varchar(9) NULL,
         created_at timestamptz NOT NULL DEFAULT now(),
         updated_at timestamptz NOT NULL DEFAULT now(),
         completed_at timestamptz NULL
       )`,
      `CREATE INDEX ix_activities_owner ON activities (tenant_id, user_id, status)`,
      `CREATE UNIQUE INDEX uq_activities_challenge ON activities (tenant_id, user_id, challenge_id)
         WHERE challenge_id IS NOT NULL AND status <> 'ARCHIVED'`,
      ...tenantRlsSql('activities'),
      `CREATE TABLE activity_logs (
         id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
         tenant_id uuid NOT NULL,
         user_id uuid NOT NULL,
         activity_id uuid NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
         status log_status NOT NULL,
         occurred_at timestamptz NOT NULL,
         local_date date NOT NULL,
         value numeric(12,2) NULL,
         unit varchar(20) NULL,
         note varchar(280) NULL,
         source log_source NOT NULL DEFAULT 'MANUAL',
         source_event_id varchar(120) NULL,
         created_at timestamptz NOT NULL DEFAULT now(),
         updated_at timestamptz NOT NULL DEFAULT now()
       )`,
      `CREATE UNIQUE INDEX uq_activity_logs_day ON activity_logs (activity_id, local_date)`,
      `CREATE UNIQUE INDEX uq_activity_logs_source_event ON activity_logs (tenant_id, source_event_id) WHERE source_event_id IS NOT NULL`,
      `CREATE INDEX ix_activity_logs_recent ON activity_logs (tenant_id, user_id, occurred_at DESC)`,
      ...tenantRlsSql('activity_logs'),
      ...OUTBOX_TABLES_SQL,
    ]);
  }

  async down(q: QueryRunner): Promise<void> {
    await runSql(q, [
      `DROP TABLE IF EXISTS processed_events`,
      `DROP TABLE IF EXISTS outbox_events`,
      `DROP TABLE IF EXISTS activity_logs`,
      `DROP TABLE IF EXISTS activities`,
      `DROP TYPE IF EXISTS log_source`,
      `DROP TYPE IF EXISTS log_status`,
      `DROP TYPE IF EXISTS activity_status`,
      `DROP TYPE IF EXISTS activity_category`,
    ]);
  }
}
