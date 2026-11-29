import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const VERSION = 'v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface ResolvedEncryptionKey {
  key: Buffer;
  /** true when no key was configured and a fixed development key was derived (never allowed in production). */
  derived: boolean;
}

/**
 * Resolves the AES-256 key from `INTEGRATION_ENCRYPTION_KEY` (base64 of exactly 32 random bytes).
 * Outside production a missing key falls back to a key derived from a fixed string so the service
 * starts without configuration; production fails fast instead of silently using a public key.
 */
export function resolveEncryptionKey(raw: string | undefined, nodeEnv: string): ResolvedEncryptionKey {
  if (raw === undefined) {
    if (nodeEnv === 'production') {
      throw new Error('INTEGRATION_ENCRYPTION_KEY is required in production (base64 of 32 random bytes)');
    }
    return { key: createHash('sha256').update('habitloop-integration-dev-encryption-key').digest(), derived: true };
  }
  const key = Buffer.from(raw, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new Error(`INTEGRATION_ENCRYPTION_KEY must be base64 of exactly ${KEY_BYTES} bytes (got ${key.length})`);
  }
  return { key, derived: false };
}

/**
 * AES-256-GCM encryption for secrets stored at rest (webhook signing secrets).
 * Format: `v1:<iv b64>:<auth tag b64>:<ciphertext b64>` - a fresh random 96-bit IV per message and
 * an authentication tag, so any tampering with the stored value is detected on decrypt.
 */
export class SecretCipher {
  constructor(private readonly key: Buffer) {
    if (key.length !== KEY_BYTES) throw new Error(`SecretCipher requires a ${KEY_BYTES}-byte key`);
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv, { authTagLength: TAG_BYTES });
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return [VERSION, iv.toString('base64'), cipher.getAuthTag().toString('base64'), ciphertext.toString('base64')].join(':');
  }

  /** Throws when the value is malformed, was encrypted with another key or has been modified. */
  decrypt(token: string): string {
    const parts = token.split(':');
    if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('Unsupported encrypted secret format');
    const iv = Buffer.from(parts[1]!, 'base64');
    const tag = Buffer.from(parts[2]!, 'base64');
    const ciphertext = Buffer.from(parts[3]!, 'base64');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('Malformed encrypted secret');
    const decipher = createDecipheriv(ALGORITHM, this.key, iv, { authTagLength: TAG_BYTES });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  }
}
