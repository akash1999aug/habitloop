import { createPublicKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import { Global, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { calculateJwkThumbprint, importJWK, importPKCS8, SignJWT, type JWK, type JWTVerifyGetKey } from 'jose';
import type { DataSource } from 'typeorm';
import { getLogger } from '@habitloop/common';
import { config } from '../config.js';

type PrivateKey = Awaited<ReturnType<typeof importPKCS8>>;
type PublicKey = Awaited<ReturnType<typeof importPKCS8>>;

interface LoadedKey {
  kid: string;
  privateKey: PrivateKey;
  publicKey: PublicKey;
  publicJwk: JWK;
}

/**
 * Owns the RS256 signing key. Only this service can mint tokens; every other service verifies
 * them with the public key published at /.well-known/jwks.json.
 */
@Injectable()
export class SigningKeyService implements OnModuleInit {
  private readonly logger = getLogger('SigningKeyService');
  private key?: LoadedKey;
  private ready?: Promise<LoadedKey>;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async onModuleInit(): Promise<void> {
    await this.load();
  }

  private load(): Promise<LoadedKey> {
    this.ready ??= (async () => {
      const fromSecret = Boolean(config.jwtPrivateKeyPem);
      const pem = config.jwtPrivateKeyPem ?? (await this.loadOrCreateLocalKey());
      const privateKey = await importPKCS8(pem, 'RS256');
      const jwk = createPublicKey(pem).export({ format: 'jwk' }) as JWK;
      const base: JWK = { kty: jwk.kty, n: jwk.n, e: jwk.e };
      const kid = await calculateJwkThumbprint(base);
      const publicJwk: JWK = { ...base, kid, alg: 'RS256', use: 'sig' };
      const publicKey = (await importJWK(publicJwk, 'RS256')) as PublicKey;
      this.key = { kid, privateKey, publicKey, publicJwk };
      this.logger.info('JWT signing key loaded', { kid, source: fromSecret ? 'secrets-manager/env' : 'local-database' });
      return this.key;
    })();
    return this.ready;
  }

  /** Local development fallback: generate once and persist so restarts keep issued tokens valid. */
  private async loadOrCreateLocalKey(): Promise<string> {
    const pick = async (): Promise<string | undefined> => {
      const rows: Array<{ private_pem: string }> = await this.dataSource.query(
        `SELECT private_pem FROM signing_keys WHERE active = true ORDER BY created_at ASC, kid ASC LIMIT 1`,
      );
      return rows[0]?.private_pem;
    };
    const existing = await pick();
    if (existing) return existing;
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const jwk = createPublicKey(pem).export({ format: 'jwk' }) as JWK;
    const kid = await calculateJwkThumbprint({ kty: jwk.kty, n: jwk.n, e: jwk.e });
    await this.dataSource.query(
      `INSERT INTO signing_keys (kid, private_pem, public_jwk, active) VALUES ($1, $2, $3::jsonb, true) ON CONFLICT (kid) DO NOTHING`,
      [kid, pem, JSON.stringify({ kty: jwk.kty, n: jwk.n, e: jwk.e, kid, alg: 'RS256', use: 'sig' })],
    );
    this.logger.warning('Generated a local JWT signing key (set JWT_PRIVATE_KEY in production)');
    // concurrent instances converge on the oldest key
    return (await pick()) ?? pem;
  }

  async jwks(): Promise<{ keys: JWK[] }> {
    const key = await this.load();
    return { keys: [key.publicJwk] };
  }

  async sign(claims: Record<string, unknown>, subject: string, ttlSeconds: number): Promise<string> {
    const key = await this.load();
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: key.kid, typ: 'JWT' })
      .setSubject(subject)
      .setIssuer(config.auth.issuer)
      .setAudience(config.auth.audience)
      .setIssuedAt()
      .setExpirationTime(`${ttlSeconds}s`)
      .setJti(randomUUID())
      .sign(key.privateKey);
  }

  /** Local key resolver for this service's own AuthGuard (no HTTP round-trip to itself). */
  resolver(): JWTVerifyGetKey {
    return async () => (await this.load()).publicKey;
  }
}

@Global()
@Module({ providers: [SigningKeyService], exports: [SigningKeyService] })
export class KeysModule {}
