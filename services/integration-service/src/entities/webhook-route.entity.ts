import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Resolves the tenant of an unauthenticated webhook call (the caller only knows the connection id).
 * Deliberately NOT protected by Row-Level Security: it holds no personal data, only routing ids.
 */
@Entity({ name: 'webhook_routes' })
export class WebhookRouteEntity {
  @PrimaryColumn({ name: 'connection_id', type: 'uuid' })
  connectionId!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ type: 'varchar', length: 30 })
  provider!: string;
}
