import { randomInt, randomUUID } from 'node:crypto';
import { BadGatewayException, BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { getLogger, randomToken, requestContext, type AuthUser } from '@habitloop/common';
import { OutboxService, TenantDb } from '@habitloop/common/typeorm';
import {
  ActivityStatus,
  ConnectionStatus,
  DetailTypes,
  EventSources,
  buildProviderPayload,
  getProvider,
  getProviderMetric,
  newEvent,
  type ConnectionDto,
  type IntegrationConnectedData,
  type IntegrationDisconnectedData,
  type MetricMapping,
  type WebhookAckDto,
} from '@habitloop/contracts';
import { ActivityClient } from '../clients/activity-client.js';
import { config, SERVICE_NAME } from '../config.js';
import { SecretCipher } from '../crypto/secret-cipher.js';
import type { CreateConnectionDto, SimulateEventDto, UpdateConnectionDto } from '../dto/connections.dto.js';
import { ConnectionEntity } from '../entities/connection.entity.js';
import { WebhookRouteEntity } from '../entities/webhook-route.entity.js';
import { toConnectionDto, webhookPathFor } from '../mappers.js';
import { signWebhook } from '../webhooks/signature.js';
import { normalizeMappings } from './mappings.js';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** `<provider>-<8 random chars>` - the (simulated) account id the partner knows the user by. */
export function newExternalAccountId(provider: string): string {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += ALPHABET[randomInt(ALPHABET.length)];
  return `${provider}-${suffix}`;
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; driverError?: { code?: string } } | null;
  return (e?.code ?? e?.driverError?.code) === '23505';
}

export interface SimulationResult {
  ack: WebhookAckDto;
  payload: Record<string, unknown>;
}

@Injectable()
export class ConnectionsService {
  private readonly logger = getLogger('ConnectionsService');

  constructor(
    private readonly db: TenantDb,
    private readonly outbox: OutboxService,
    private readonly activities: ActivityClient,
    private readonly cipher: SecretCipher,
  ) {}

  async list(user: AuthUser): Promise<ConnectionDto[]> {
    const rows = await this.db.run(user.tenantId, (m) =>
      m.getRepository(ConnectionEntity).find({
        where: { userId: user.userId, status: ConnectionStatus.CONNECTED },
        order: { createdAt: 'DESC' },
      }),
    );
    return rows.map((c) => toConnectionDto(c, config.publicBaseUrl));
  }

  /** Simulated OAuth: validates the mappings, creates the connection and returns the one-time webhook secret. */
  async create(user: AuthUser, dto: CreateConnectionDto): Promise<ConnectionDto> {
    const mappings = normalizeMappings(dto.provider, dto.mappings);

    const existing = await this.db.run(user.tenantId, (m) =>
      m.getRepository(ConnectionEntity).existsBy({ userId: user.userId, provider: dto.provider, status: ConnectionStatus.CONNECTED }),
    );
    if (existing) throw new ConflictException(`You already have a connected ${getProvider(dto.provider)?.name ?? dto.provider} account`);

    await this.verifyActivities(user, mappings);

    const id = randomUUID();
    const secret = randomToken(32);
    const entity = Object.assign(new ConnectionEntity(), {
      id,
      tenantId: user.tenantId,
      userId: user.userId,
      provider: dto.provider,
      status: ConnectionStatus.CONNECTED,
      externalAccountId: newExternalAccountId(dto.provider),
      webhookSecretEnc: this.cipher.encrypt(secret),
      mappings,
      timezone: user.timezone,
      lastEventAt: null,
      eventCount: 0,
      disconnectedAt: null,
    });

    let saved: ConnectionEntity;
    try {
      saved = await this.db.run(user.tenantId, async (m) => {
        const row = await m.getRepository(ConnectionEntity).save(entity);
        await m.getRepository(WebhookRouteEntity).insert({ connectionId: id, tenantId: user.tenantId, provider: dto.provider });
        const data: IntegrationConnectedData = { connectionId: id, provider: dto.provider, userId: user.userId, mappings };
        await this.outbox.add(m, [
          newEvent({
            source: EventSources.INTEGRATION,
            detailType: DetailTypes.IntegrationConnected,
            tenantId: user.tenantId,
            userId: user.userId,
            producer: SERVICE_NAME,
            correlationId: requestContext.get()?.requestId,
            data,
          }),
        ]);
        return row;
      });
    } catch (err) {
      // lost a race with a concurrent request: the partial unique index is the final guard
      if (isUniqueViolation(err)) throw new ConflictException(`You already have a connected ${getProvider(dto.provider)?.name ?? dto.provider} account`);
      throw err;
    }
    this.logger.event('integration.connected', { connectionId: id, provider: dto.provider, mappings: mappings.length });
    return toConnectionDto(saved, config.publicBaseUrl, secret);
  }

  async updateMappings(user: AuthUser, id: string, dto: UpdateConnectionDto): Promise<ConnectionDto> {
    const current = await this.getOwned(user, id);
    if (current.status !== ConnectionStatus.CONNECTED) throw new ConflictException('Connection is disconnected');
    const mappings = normalizeMappings(current.provider, dto.mappings);
    await this.verifyActivities(user, mappings);

    const updated = await this.db.run(user.tenantId, async (m) => {
      const repo = m.getRepository(ConnectionEntity);
      const entity = await repo.findOneBy({ id, userId: user.userId, status: ConnectionStatus.CONNECTED });
      if (!entity) throw new NotFoundException('Connection not found');
      entity.mappings = mappings;
      return repo.save(entity);
    });
    return toConnectionDto(updated, config.publicBaseUrl);
  }

  /** Disconnects (idempotent): the row is kept so late webhooks answer 409 instead of 404, and history stays readable. */
  async disconnect(user: AuthUser, id: string): Promise<void> {
    await this.db.run(user.tenantId, async (m) => {
      const repo = m.getRepository(ConnectionEntity);
      const entity = await repo.findOneBy({ id, userId: user.userId });
      if (!entity) throw new NotFoundException('Connection not found');
      if (entity.status === ConnectionStatus.DISCONNECTED) return;
      entity.status = ConnectionStatus.DISCONNECTED;
      entity.disconnectedAt = new Date();
      await repo.save(entity);
      const data: IntegrationDisconnectedData = { connectionId: entity.id, provider: entity.provider, userId: user.userId };
      await this.outbox.add(m, [
        newEvent({
          source: EventSources.INTEGRATION,
          detailType: DetailTypes.IntegrationDisconnected,
          tenantId: user.tenantId,
          userId: user.userId,
          producer: SERVICE_NAME,
          correlationId: requestContext.get()?.requestId,
          data,
        }),
      ]);
    });
    this.logger.event('integration.disconnected', { connectionId: id });
  }

  /**
   * Device simulator: builds a provider-native payload, signs it with the connection secret and POSTs it to this
   * service's own public webhook over HTTP, so the complete verification path (signature, replay window, dedupe,
   * outbox) runs exactly as for a real partner.
   */
  async simulate(user: AuthUser, id: string, dto: SimulateEventDto): Promise<SimulationResult> {
    const connection = await this.getOwned(user, id);
    if (connection.status !== ConnectionStatus.CONNECTED) throw new ConflictException('Connection is disconnected');
    if (!getProviderMetric(connection.provider, dto.metric)) {
      const known = (getProvider(connection.provider)?.metrics ?? []).map((x) => x.key).join(', ');
      throw new BadRequestException(`Provider '${connection.provider}' has no metric '${dto.metric}' (available: ${known})`);
    }

    const payload = buildProviderPayload(connection.provider, {
      metric: dto.metric,
      value: dto.value,
      occurredAt: dto.occurredAt ? new Date(dto.occurredAt) : new Date(),
      eventId: randomUUID(),
    });
    const body = JSON.stringify(payload);
    const secret = this.cipher.decrypt(connection.webhookSecretEnc);
    const { timestamp, signature } = signWebhook(secret, body);

    const url = `${config.selfBaseUrl}${webhookPathFor('', connection.provider, connection.id)}`;
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-habitloop-timestamp': timestamp,
      'x-habitloop-signature': signature,
    };
    const requestId = requestContext.get()?.requestId;
    if (requestId) headers['x-request-id'] = requestId;

    let res: Response;
    try {
      res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(10_000) });
    } catch (err) {
      this.logger.failure('Simulated webhook delivery failed', err, { connectionId: id });
      throw new BadGatewayException('Could not reach the webhook endpoint');
    }
    const text = await res.text();
    if (!res.ok) {
      this.logger.event('integration.simulate_failed', { connectionId: id, status: res.status, response: text.slice(0, 300) }, 'warn');
      throw new BadGatewayException(`Webhook rejected the simulated event (HTTP ${res.status})`);
    }
    return { ack: JSON.parse(text) as WebhookAckDto, payload };
  }

  // ---- helpers ----

  /** The caller's own connection (any status) including its encrypted secret, or 404. */
  private async getOwned(user: AuthUser, id: string): Promise<ConnectionEntity> {
    const entity = await this.db.run(user.tenantId, (m) => this.findWithSecret(m, id, user.userId));
    if (!entity) throw new NotFoundException('Connection not found');
    return entity;
  }

  private findWithSecret(m: EntityManager, id: string, userId: string): Promise<ConnectionEntity | null> {
    return m
      .getRepository(ConnectionEntity)
      .createQueryBuilder('c')
      .addSelect('c.webhookSecretEnc')
      .where('c.id = :id AND c.userId = :userId', { id, userId })
      .getOne();
  }

  /** Every mapped activity must exist for the user (checked through the activity-service with their token) and be ACTIVE. */
  private async verifyActivities(user: AuthUser, mappings: readonly MetricMapping[]): Promise<void> {
    const ids = [...new Set(mappings.map((m) => m.activityId))];
    const found = await Promise.all(ids.map(async (activityId) => ({ activityId, activity: await this.activities.find(activityId, user.token) })));
    for (const { activityId, activity } of found) {
      // the upstream already enforces ownership; the userId check is defence in depth
      if (!activity || activity.userId !== user.userId) throw new BadRequestException(`Activity ${activityId} not found`);
      if (activity.status !== ActivityStatus.ACTIVE) {
        throw new BadRequestException(`Activity '${activity.name}' is ${activity.status} - only ACTIVE activities can be mapped`);
      }
    }
  }
}
