import { getProvider, type ConnectionDto, type PartnerEventDto } from '@habitloop/contracts';
import type { ConnectionEntity } from './entities/connection.entity.js';
import type { PartnerEventEntity } from './entities/partner-event.entity.js';

/** Path (optionally prefixed with the public origin) a partner must call for this connection. */
export function webhookPathFor(publicBaseUrl: string, provider: string, connectionId: string): string {
  return `${publicBaseUrl}/api/integrations/webhooks/${provider}/${connectionId}`;
}

/** `webhookSecret` is only passed when the connection has just been created (shown exactly once). */
export function toConnectionDto(c: ConnectionEntity, publicBaseUrl: string, webhookSecret?: string): ConnectionDto {
  const dto: ConnectionDto = {
    id: c.id,
    provider: c.provider,
    providerName: getProvider(c.provider)?.name ?? c.provider,
    status: c.status,
    externalAccountId: c.externalAccountId,
    mappings: c.mappings,
    timezone: c.timezone,
    webhookPath: webhookPathFor(publicBaseUrl, c.provider, c.id),
    lastEventAt: c.lastEventAt ? new Date(c.lastEventAt).toISOString() : null,
    eventCount: c.eventCount,
    createdAt: new Date(c.createdAt).toISOString(),
  };
  if (webhookSecret !== undefined) dto.webhookSecret = webhookSecret;
  return dto;
}

export function toPartnerEventDto(e: PartnerEventEntity): PartnerEventDto {
  return {
    id: e.id,
    connectionId: e.connectionId,
    provider: e.provider,
    externalEventId: e.externalEventId,
    status: e.status,
    reasons: e.reasons,
    summary: e.summary,
    receivedAt: new Date(e.receivedAt).toISOString(),
    processedAt: e.processedAt ? new Date(e.processedAt).toISOString() : null,
  };
}
