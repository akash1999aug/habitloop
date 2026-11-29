import { envInt, envOptional, loadBaseConfig, type BaseConfig } from '@habitloop/common';

export const SERVICE_NAME = 'user-service';

export interface UserServiceConfig extends BaseConfig {
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  /** PKCS#8 PEM private key (from AWS Secrets Manager). When absent a key is generated and persisted (local dev). */
  jwtPrivateKeyPem?: string;
  loginMaxAttempts: number;
  loginWindowSeconds: number;
}

export const config: UserServiceConfig = {
  ...loadBaseConfig(SERVICE_NAME, 3001),
  accessTokenTtlSeconds: envInt('ACCESS_TOKEN_TTL_SECONDS', 900),
  refreshTokenTtlSeconds: envInt('REFRESH_TOKEN_TTL_SECONDS', 7 * 24 * 3600),
  jwtPrivateKeyPem: envOptional('JWT_PRIVATE_KEY')?.replace(/\\n/g, '\n'),
  loginMaxAttempts: envInt('LOGIN_MAX_ATTEMPTS', 10),
  loginWindowSeconds: envInt('LOGIN_WINDOW_SECONDS', 300),
};
