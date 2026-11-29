import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * Fallback key storage for LOCAL DEVELOPMENT ONLY. In AWS the private key is provided through
 * AWS Secrets Manager (JWT_PRIVATE_KEY) and this table stays empty.
 */
@Entity({ name: 'signing_keys' })
export class SigningKeyEntity {
  @PrimaryColumn({ type: 'varchar', length: 64 })
  kid!: string;

  @Column({ name: 'private_pem', type: 'text' })
  privatePem!: string;

  @Column({ name: 'public_jwk', type: 'jsonb' })
  publicJwk!: Record<string, unknown>;

  @Column({ type: 'boolean', default: true })
  active!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
