import { Injectable, type OnModuleInit } from '@nestjs/common';
import { getLogger, isUuid, SqsConsumer } from '@habitloop/common';
import { markProcessed, TenantDb } from '@habitloop/common/typeorm';
import {
  DetailTypes,
  type EventBridgeEnvelope,
  type PartnerEventNormalizedData,
  type PartnerEventRejectedData,
} from '@habitloop/contracts';
import { SERVICE_NAME } from '../config.js';
import { buildNormalizedSummary, buildRejectedSummary, toLatin1Safe } from './summary.js';

/** Postgres `untranslatable_character`: the text cannot be represented in the database's (non-UTF-8) server encoding. */
const PG_UNTRANSLATABLE_CHARACTER = '22P05';

function isUntranslatableCharacter(err: unknown): boolean {
  const e = err as { code?: string; driverError?: { code?: string } } | null;
  return (e?.code ?? e?.driverError?.code) === PG_UNTRANSLATABLE_CHARACTER;
}

/** Instant from an ISO string, falling back to now when the processor sent something unparsable. */
function instantOr(value: string | undefined, fallback: Date): Date {
  const d = value ? new Date(value) : fallback;
  return Number.isNaN(d.getTime()) ? fallback : d;
}

/**
 * Consumes the partner-event-processor outcome (`integration-service-queue`) and records it on the stored
 * partner event: NORMALIZED + summary or REJECTED + reasons. Idempotent via `processed_events`; only a
 * RECEIVED event is updated, so the first outcome wins and redeliveries never regress a final state.
 */
@Injectable()
export class OutcomeConsumer implements OnModuleInit {
  private readonly logger = getLogger('OutcomeConsumer');

  constructor(
    private readonly sqs: SqsConsumer,
    private readonly db: TenantDb,
  ) {}

  onModuleInit(): void {
    this.sqs.on<PartnerEventNormalizedData>(DetailTypes.PartnerEventNormalized, (e) => this.onNormalized(e));
    this.sqs.on<PartnerEventRejectedData>(DetailTypes.PartnerEventRejected, (e) => this.onRejected(e));
  }

  async onNormalized(envelope: EventBridgeEnvelope<PartnerEventNormalizedData>): Promise<void> {
    const { detail } = envelope;
    const data = detail.data;
    await this.apply(detail.tenantId, detail.eventId, data.rawEventId, 'NORMALIZED', {
      summary: buildNormalizedSummary(data.metrics ?? []),
      reasons: null,
      processedAt: instantOr(data.normalizedAt, new Date()),
    });
  }

  async onRejected(envelope: EventBridgeEnvelope<PartnerEventRejectedData>): Promise<void> {
    const { detail } = envelope;
    const data = detail.data;
    const reasons = Array.isArray(data.reasons) ? data.reasons.map(String) : [];
    await this.apply(detail.tenantId, detail.eventId, data.rawEventId, 'REJECTED', {
      summary: buildRejectedSummary(reasons),
      reasons,
      processedAt: instantOr(data.rejectedAt, new Date()),
    });
  }

  private async apply(
    tenantId: string,
    eventId: string,
    rawEventId: string,
    status: 'NORMALIZED' | 'REJECTED',
    outcome: { summary: string; reasons: string[] | null; processedAt: Date },
  ): Promise<void> {
    if (!isUuid(tenantId) || !isUuid(rawEventId)) {
      // retrying can never fix a malformed event: acknowledge it and flag it
      this.logger.event('integration.outcome_malformed', { eventId, tenantId, rawEventId }, 'error');
      return;
    }
    const write = (o: typeof outcome) =>
      this.db.run(tenantId, async (m) => {
        if (!(await markProcessed(m, SERVICE_NAME, eventId))) return 'duplicate' as const;
        const result: [Array<{ id: string }>, number] = await m.query(
          `UPDATE partner_events
              SET status = $2::partner_event_status, summary = $3, reasons = $4::jsonb, processed_at = $5
            WHERE id = $1 AND status = 'RECEIVED'
            RETURNING id`,
          [rawEventId, status, o.summary, o.reasons === null ? null : JSON.stringify(o.reasons), o.processedAt],
        );
        return result[0].length > 0 ? ('updated' as const) : ('ignored' as const);
      });

    let updated: 'duplicate' | 'updated' | 'ignored';
    try {
      updated = await write(outcome);
    } catch (err) {
      if (!isUntranslatableCharacter(err)) throw err;
      // the whole transaction rolled back (incl. the processed marker): store a Latin-1-safe rendering instead of
      // poisoning the queue. A UTF-8 database (Docker / RDS) never takes this path.
      this.logger.event('integration.outcome_latin1_fallback', { eventId, rawEventId, hint: 'database server_encoding is not UTF8' }, 'warn');
      updated = await write({ ...outcome, summary: toLatin1Safe(outcome.summary), reasons: outcome.reasons?.map(toLatin1Safe) ?? null });
    }
    if (updated === 'ignored') {
      // unknown id (e.g. event of a deleted connection) or already final
      this.logger.event('integration.outcome_ignored', { eventId, rawEventId, status }, 'warn');
    } else if (updated === 'updated') {
      this.logger.event('integration.event_outcome', { rawEventId, status });
    }
  }
}
