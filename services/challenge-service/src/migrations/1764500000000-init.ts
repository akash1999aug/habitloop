import type { MigrationInterface, QueryRunner } from 'typeorm';
import { OUTBOX_TABLES_SQL, runSql, tenantRlsSql } from '@habitloop/common/typeorm';

export class Init1764500000000 implements MigrationInterface {
  name = 'Init1764500000000';

  async up(q: QueryRunner): Promise<void> {
    await runSql(q, [
      `CREATE TYPE challenge_visibility AS ENUM ('PUBLIC', 'PRIVATE')`,
      `CREATE TYPE participant_status AS ENUM ('ACTIVE', 'LEFT')`,
      `CREATE TYPE invite_status AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED')`,
      `CREATE TYPE feed_item_type AS ENUM ('CHALLENGE_CREATED', 'JOINED', 'LEFT', 'CHECKED_IN', 'INVITED')`,

      `CREATE TABLE challenges (
         id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
         tenant_id uuid NOT NULL,
         owner_id uuid NOT NULL,
         owner_name varchar(80) NOT NULL,
         title varchar(100) NOT NULL,
         description varchar(1000) NULL,
         visibility challenge_visibility NOT NULL,
         category varchar(20) NOT NULL,
         start_date date NOT NULL,
         end_date date NOT NULL,
         goal_count int NOT NULL,
         activity_template jsonb NOT NULL,
         cover_color varchar(9) NULL,
         created_at timestamptz NOT NULL DEFAULT now(),
         updated_at timestamptz NOT NULL DEFAULT now(),
         CONSTRAINT ck_challenges_dates CHECK (end_date >= start_date),
         CONSTRAINT ck_challenges_goal CHECK (goal_count BETWEEN 1 AND 366)
       )`,
      `CREATE INDEX ix_challenges_tenant_created ON challenges (tenant_id, created_at DESC)`,
      ...tenantRlsSql('challenges'),

      `CREATE TABLE challenge_participants (
         challenge_id uuid NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
         user_id uuid NOT NULL,
         tenant_id uuid NOT NULL,
         display_name varchar(80) NOT NULL,
         activity_id uuid NOT NULL,
         status participant_status NOT NULL DEFAULT 'ACTIVE',
         joined_at timestamptz NOT NULL DEFAULT now(),
         left_at timestamptz NULL,
         PRIMARY KEY (challenge_id, user_id)
       )`,
      `CREATE INDEX ix_participants_user ON challenge_participants (tenant_id, user_id, status)`,
      ...tenantRlsSql('challenge_participants'),

      `CREATE TABLE challenge_invites (
         id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
         tenant_id uuid NOT NULL,
         challenge_id uuid NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
         inviter_id uuid NOT NULL,
         inviter_name varchar(80) NOT NULL,
         invitee_id uuid NOT NULL,
         invitee_name varchar(80) NOT NULL,
         status invite_status NOT NULL DEFAULT 'PENDING',
         message varchar(280) NULL,
         created_at timestamptz NOT NULL DEFAULT now(),
         responded_at timestamptz NULL
       )`,
      `CREATE UNIQUE INDEX uq_invites_pending ON challenge_invites (challenge_id, invitee_id) WHERE status = 'PENDING'`,
      `CREATE INDEX ix_invites_invitee ON challenge_invites (tenant_id, invitee_id, status)`,
      ...tenantRlsSql('challenge_invites'),

      `CREATE TABLE feed_items (
         id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
         tenant_id uuid NOT NULL,
         challenge_id uuid NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
         user_id uuid NOT NULL,
         display_name varchar(80) NOT NULL,
         type feed_item_type NOT NULL,
         message varchar(280) NOT NULL,
         created_at timestamptz NOT NULL DEFAULT now()
       )`,
      `CREATE INDEX ix_feed_tenant_created ON feed_items (tenant_id, created_at DESC)`,
      `CREATE INDEX ix_feed_challenge_created ON feed_items (challenge_id, created_at DESC)`,
      ...tenantRlsSql('feed_items'),

      ...OUTBOX_TABLES_SQL,
    ]);
  }

  async down(q: QueryRunner): Promise<void> {
    await runSql(q, [
      `DROP TABLE IF EXISTS processed_events`,
      `DROP TABLE IF EXISTS outbox_events`,
      `DROP TABLE IF EXISTS feed_items`,
      `DROP TABLE IF EXISTS challenge_invites`,
      `DROP TABLE IF EXISTS challenge_participants`,
      `DROP TABLE IF EXISTS challenges`,
      `DROP TYPE IF EXISTS feed_item_type`,
      `DROP TYPE IF EXISTS invite_status`,
      `DROP TYPE IF EXISTS participant_status`,
      `DROP TYPE IF EXISTS challenge_visibility`,
    ]);
  }
}
