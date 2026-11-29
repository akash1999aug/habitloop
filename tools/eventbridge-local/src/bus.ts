import type { Deliverer, DeliveryOutcome } from './delivery.js';
import { buildEnvelope, type EntryError, type EventBridgeEnvelope } from './envelope.js';
import type { Logger } from './log.js';
import { matchingRules, type LocalRule, type LocalRuleTarget } from './rules.js';
import { errorMessage } from './util.js';

export interface BusSettings {
  busName: string;
  accountId: string;
  region: string;
}

export interface DeliveryRecord {
  rule: string;
  target: string;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  error?: string;
}

/** One accepted event as shown by `GET /events`. */
export interface EventRecord {
  id: string;
  receivedAt: string;
  source: string;
  detailType: string;
  /** `detail.eventId` of HabitLoop events. */
  eventId?: string;
  matchedRules: string[];
  deliveries: DeliveryRecord[];
  envelope: EventBridgeEnvelope;
}

export type PutEventsEntryResult = { EventId: string } | EntryError;

export interface PutEventsResult {
  FailedEntryCount: number;
  Entries: PutEventsEntryResult[];
}

/** How many events `GET /events` can look back. */
export const HISTORY_SIZE = 200;

type TargetDeliverer = Pick<Deliverer, 'deliver'>;

/** Accepts events, matches them against the rules and delivers them to the targets asynchronously. */
export class EventBus {
  private readonly history: EventRecord[] = [];
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    private readonly settings: BusSettings,
    private readonly rules: readonly LocalRule[],
    private readonly deliverer: TargetDeliverer,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Handles one PutEvents request: validates every entry and starts delivery of the valid ones. */
  publish(entries: readonly unknown[]): PutEventsResult {
    const results = entries.map((entry): PutEventsEntryResult => {
      const built = buildEnvelope(entry, { ...this.settings, now: this.now() });
      if ('error' in built) return built.error;
      this.route(built.envelope);
      return { EventId: built.envelope.id };
    });
    return { FailedEntryCount: results.filter((r) => 'ErrorCode' in r).length, Entries: results };
  }

  /** Most recent events first. */
  recent(limit: number): EventRecord[] {
    return this.history.slice(-limit).reverse();
  }

  /** Resolves once every delivery started so far has finished (graceful shutdown, tests). */
  async idle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight]);
  }

  private route(envelope: EventBridgeEnvelope): void {
    const matched = matchingRules(this.rules, envelope);
    const pending = matched.flatMap((rule) =>
      rule.targets.map((target) => {
        const record: DeliveryRecord = { rule: rule.name, target: target.id, status: 'pending', attempts: 0 };
        return { target, record };
      }),
    );
    const matchedRules = matched.map((rule) => rule.name);
    const eventId = envelope.detail.eventId;

    this.remember({
      id: envelope.id,
      receivedAt: this.now().toISOString(),
      source: envelope.source,
      detailType: envelope['detail-type'],
      ...(typeof eventId === 'string' ? { eventId } : {}),
      matchedRules,
      deliveries: pending.map((p) => p.record),
      envelope,
    });
    this.logger.info('event', { detailType: envelope['detail-type'], source: envelope.source, eventId, matchedRules });

    for (const { target, record } of pending) {
      const delivery: Promise<void> = this.deliver(target, envelope, record).finally(() => this.inFlight.delete(delivery));
      this.inFlight.add(delivery);
    }
  }

  private async deliver(target: LocalRuleTarget, envelope: EventBridgeEnvelope, record: DeliveryRecord): Promise<void> {
    let outcome: DeliveryOutcome;
    try {
      outcome = await this.deliverer.deliver(target, envelope);
    } catch (err) {
      outcome = { ok: false, attempts: 0, error: errorMessage(err) };
    }
    record.status = outcome.ok ? 'delivered' : 'failed';
    record.attempts = outcome.attempts;
    if (outcome.error) record.error = outcome.error;

    const fields = { rule: record.rule, target: target.id, ok: outcome.ok, attempts: outcome.attempts, error: outcome.error };
    if (outcome.ok) this.logger.info('delivery', fields);
    else this.logger.error('delivery', fields);
  }

  private remember(record: EventRecord): void {
    this.history.push(record);
    if (this.history.length > HISTORY_SIZE) this.history.shift();
  }
}
