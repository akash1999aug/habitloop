import type { QueryRunner } from 'typeorm';

/** DDL for the outbox / processed-events tables (shared by every Postgres-backed service). */
export const OUTBOX_TABLES_SQL: string[] = [
  `CREATE TABLE IF NOT EXISTS outbox_events (
     event_id uuid PRIMARY KEY,
     source varchar(100) NOT NULL,
     detail_type varchar(100) NOT NULL,
     detail jsonb NOT NULL,
     tenant_id uuid NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now(),
     published_at timestamptz NULL,
     attempts int NOT NULL DEFAULT 0,
     last_error text NULL
   )`,
  `CREATE INDEX IF NOT EXISTS ix_outbox_events_unpublished ON outbox_events (created_at) WHERE published_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS processed_events (
     event_id varchar(100) NOT NULL,
     consumer varchar(100) NOT NULL,
     processed_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (event_id, consumer)
   )`,
];

const IDENT = /^[a-z_][a-z0-9_]*$/;

/**
 * Row-Level Security: rows are only visible/writable when `tenant_id` equals the transaction-local
 * setting `app.tenant_id` (set by TenantDb.run). FORCE applies the policy to the table owner too,
 * so a query that forgets its tenant filter returns nothing instead of another tenant's data.
 */
export function tenantRlsSql(table: string): string[] {
  if (!IDENT.test(table)) throw new Error(`Invalid table name: ${table}`);
  const expr = `tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`;
  return [
    `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`,
    `ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`,
    `CREATE POLICY ${table}_tenant_isolation ON ${table} USING (${expr}) WITH CHECK (${expr})`,
  ];
}

export async function runSql(queryRunner: QueryRunner, statements: string[]): Promise<void> {
  for (const sql of statements) await queryRunner.query(sql);
}
