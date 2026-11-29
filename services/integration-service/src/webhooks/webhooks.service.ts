import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
} from '@nestjs/common';
import { getLogger, requestContext } from '@habitloop/common';
import { OutboxService, TenantDb } from '@habitloop/common/typeorm';
import {
  ConnectionStatus,
  DetailTypes,
  EventSources,
  PartnerEventStatus,
  getProvider,
  newEvent,
  type MetricMapping,
  type PartnerEventReceivedData,
  type WebhookAckDto,
} from '@habitloop/contracts';
import { MAX_WEBHOOK_BODY_BYTES, SERVICE_NAME } from '../config.js';
import { SecretCipher } from '../crypto/secret-cipher.js';
import { extractExternalEventId } from './external-event-id.js';
import { verifyWebhookSignature } from './signature.js';

export interface WebhookRequest {
  provider: string;
  connectionId: string;
  /** The exact bytes received - the signature is computed over these, never over re-serialised JSON. */
  rawBody: Buffer | undefined;
  /** The same body, parsed. */
  body: unknown;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  clientIp?: string;
}

export interface WebhookResult {
  ack: WebhookAckDto;
  /** true -> respond 200 (replay), false -> 202 (newly accepted). */
  duplicate: boolean;
}

interface RouteRow {
  tenant_id: string;
  provider: string;
}

interface ConnectionRow {
  id: string;
  user_id: string;
  provider: string;
  status: ConnectionStatus;
  webhook_secret_enc: string;
  mappings: MetricMapping[];
  timezone: string;
}

interface ExistingEventRow {
  id: string;
  status: PartnerEventStatus;
}

/**
 * Public, unauthenticated webhook ingestion. Trust is established solely by the HMAC signature
 * with the per-connection secret. Order of checks: body size -> route/provider -> signature & replay
 * window -> connection state -> dedupe -> persist + outbox (one transaction).
 */
@Injectable()
export class WebhooksService {
  private readonly logger = getLogger('WebhooksService');

  constructor(
    private readonly db: TenantDb,
    private readonly outbox: OutboxService,
    private readonly cipher: SecretCipher,
  ) {}

  async ingest(req: WebhookRequest): Promise<WebhookResult> {
    const { provider, connectionId, rawBody } = req;
    if (!rawBody) throw new BadRequestException('Request body must be a JSON object (content-type: application/json)');
    if (rawBody.length > MAX_WEBHOOK_BODY_BYTES) throw new PayloadTooLargeException(`Webhook body exceeds ${MAX_WEBHOOK_BODY_BYTES / 1024} KB`);
    if (!getProvider(provider)) throw new NotFoundException(`Unknown provider '${provider}'`);

    // the caller only knows the connection id: resolve its tenant (webhook_routes is not row-level secured)
    const route = await this.db.system(async (m) => {
      const rows: RouteRow[] = await m.query(`SELECT tenant_id, provider FROM webhook_routes WHERE connection_id = $1`, [connectionId]);
      return rows[0];
    });
    if (!route || route.provider !== provider) {
      this.logger.event('integration.webhook_unknown_connection', { provider, connectionId, ip: req.clientIp }, 'warn');
      throw new NotFoundException('Unknown connection');
    }
    const tenantId = route.tenant_id;
    requestContext.set({ tenantId });

    return this.db.run(tenantId, async (m) => {
      const conns: ConnectionRow[] = await m.query(
        `SELECT id, user_id, provider, status, webhook_secret_enc, mappings, timezone FROM integration_connections WHERE id = $1`,
        [connectionId],
      );
      const conn = conns[0];
      if (!conn) throw new NotFoundException('Unknown connection');

      const verification = verifyWebhookSignature({
        secret: this.cipher.decrypt(conn.webhook_secret_enc),
        rawBody,
        timestampHeader: req.timestampHeader,
        signatureHeader: req.signatureHeader,
      });
      if (!verification.ok) {
        // never log the signature, timestamp value or secret - only the reason
        this.logger.event('integration.webhook_signature_invalid', { provider, connectionId, reason: verification.reason, ip: req.clientIp }, 'warn');
        throw new UnauthorizedException('Invalid webhook signature');
      }
      if (conn.status !== ConnectionStatus.CONNECTED) throw new ConflictException('Connection is disconnected');

      const payload = this.parseObject(req.body);
      const externalEventId = extractExternalEventId(provider, payload, rawBody);
      const rawEventId = randomUUID();
      const receivedAt = new Date();

      const inserted: Array<{ id: string }> = await m.query(
        `INSERT INTO partner_events (id, tenant_id, user_id, connection_id, provider, external_event_id, payload, status, received_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'RECEIVED', $8)
         ON CONFLICT (connection_id, external_event_id) DO NOTHING
         RETURNING id`,
        [rawEventId, tenantId, conn.user_id, conn.id, provider, externalEventId, JSON.stringify(payload), receivedAt],
      );

      if (inserted.length === 0) {
        const existing: ExistingEventRow[] = await m.query(`SELECT id, status FROM partner_events WHERE connection_id = $1 AND external_event_id = $2`, [
          conn.id,
          externalEventId,
        ]);
        const row = existing[0];
        if (!row) throw new ConflictException('Event is being processed, retry shortly'); // vanished between the two statements (e.g. connection deleted)
        this.logger.event('integration.webhook_duplicate', { provider, connectionId, rawEventId: row.id, externalEventId });
        return { ack: { eventId: row.id, status: row.status, duplicate: true }, duplicate: true };
      }

      await m.query(`UPDATE integration_connections SET last_event_at = $2, event_count = event_count + 1 WHERE id = $1`, [conn.id, receivedAt]);

      const data: PartnerEventReceivedData = {
        rawEventId,
        connectionId: conn.id,
        provider,
        externalEventId,
        receivedAt: receivedAt.toISOString(),
        payload,
        context: { userId: conn.user_id, timezone: conn.timezone, mappings: conn.mappings },
      };
      await this.outbox.add(m, [
        newEvent({
          source: EventSources.INTEGRATION,
          detailType: DetailTypes.PartnerEventReceived,
          tenantId,
          userId: conn.user_id,
          producer: SERVICE_NAME,
          correlationId: requestContext.get()?.requestId,
          data,
        }),
      ]);
      this.logger.event('integration.webhook_received', { provider, connectionId, rawEventId, externalEventId });
      return { ack: { eventId: rawEventId, status: PartnerEventStatus.RECEIVED, duplicate: false }, duplicate: false };
    });
  }

  private parseObject(body: unknown): Record<string, unknown> {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Webhook body must be a JSON object');
    return body as Record<string, unknown>;
  }
}
