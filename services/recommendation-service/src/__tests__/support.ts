import { HttpException } from '@nestjs/common';
import type { EventPublisher } from '@habitloop/common';
import {
  EventSources,
  type ActivityDto,
  type ActivitySchedule,
  type ActivityStatsDto,
  type DetailType,
  type DomainEvent,
  type EventBridgeEnvelope,
} from '@habitloop/contracts';
import { ActivityGateway, AnalyticsGateway, type ApplyScheduleRequest } from '../clients/gateways.js';
import { RecommendationEventHandlers } from '../recommendations/event-handlers.js';
import type { StoredRecommendation } from '../recommendations/model.js';
import { RecommendationsService, type RecommendationOptions } from '../recommendations/recommendations.service.js';
import { RecommendationRepository, type ListFilter, type SaveOptions } from '../store/recommendation.repository.js';
import { ACTIVITY, TENANT, USER } from './fixtures.js';

const key = (tenantId: string, userId: string): string => `${tenantId}#${userId}`;

export class InMemoryRecommendationRepository extends RecommendationRepository {
  readonly items = new Map<string, StoredRecommendation>();
  readonly events = new Map<string, number>();
  saves = 0;

  private id(tenantId: string, userId: string, recId: string): string {
    return `${key(tenantId, userId)}#${recId}`;
  }

  async get(tenantId: string, userId: string, id: string): Promise<StoredRecommendation | null> {
    const found = this.items.get(this.id(tenantId, userId, id));
    return found ? structuredClone(found) : null;
  }

  async list(tenantId: string, userId: string, filter: ListFilter = {}): Promise<StoredRecommendation[]> {
    return [...this.items.values()]
      .filter((r) => r.tenantId === tenantId && r.userId === userId)
      .filter((r) => !filter.status || r.status === filter.status)
      .filter((r) => !filter.activityId || r.activityId === filter.activityId)
      .map((r) => structuredClone(r));
  }

  async save(rec: StoredRecommendation, opts: SaveOptions = {}): Promise<boolean> {
    const id = this.id(rec.tenantId, rec.userId, rec.id);
    if (opts.ifStatus && this.items.get(id)?.status !== opts.ifStatus) return false;
    this.items.set(id, structuredClone(rec));
    this.saves++;
    return true;
  }

  async isEventProcessed(consumer: string, eventId: string): Promise<boolean> {
    return this.events.has(`${consumer}#${eventId}`);
  }

  async markEventProcessed(consumer: string, eventId: string, ttl: number): Promise<void> {
    this.events.set(`${consumer}#${eventId}`, ttl);
  }

  async ping(): Promise<void> {}

  /** All stored recommendations of the default test user. */
  all(): StoredRecommendation[] {
    return [...this.items.values()].filter((r) => r.tenantId === TENANT && r.userId === USER);
  }
}

export class FakeActivityGateway extends ActivityGateway {
  readonly activities = new Map<string, ActivityDto>();
  readonly applied: { token: string; activityId: string; body: ApplyScheduleRequest }[] = [];
  applyError?: Error;
  listError?: Error;

  put(activity: ActivityDto): void {
    this.activities.set(activity.id, structuredClone(activity));
  }

  async getActivity(_tenantId: string, activityId: string): Promise<ActivityDto | null> {
    const a = this.activities.get(activityId);
    return a ? structuredClone(a) : null;
  }

  async listActive(_tenantId: string, userId: string): Promise<ActivityDto[]> {
    if (this.listError) throw this.listError;
    return [...this.activities.values()].filter((a) => a.userId === userId && a.status === 'ACTIVE').map((a) => structuredClone(a));
  }

  async applySchedule(token: string, activityId: string, body: ApplyScheduleRequest): Promise<ActivityDto> {
    this.applied.push({ token, activityId, body: structuredClone(body) });
    if (this.applyError) throw this.applyError;
    const activity = this.activities.get(activityId);
    if (!activity) throw new HttpException({ statusCode: 404, message: 'Activity not found' }, 404);
    const { reason: _r, recommendationId: _id, ...patch } = body;
    const schedule: ActivitySchedule = { ...activity.schedule, ...patch };
    if (schedule.frequency === 'DAILY') schedule.daysOfWeek = [0, 1, 2, 3, 4, 5, 6];
    activity.schedule = schedule;
    return structuredClone(activity);
  }
}

export class FakeAnalyticsGateway extends AnalyticsGateway {
  readonly stats = new Map<string, ActivityStatsDto>();
  calls = 0;
  failWith?: Error;
  failFor = new Set<string>();

  put(stats: ActivityStatsDto): void {
    this.stats.set(stats.activityId, structuredClone(stats));
  }

  async getActivityStats(_tenantId: string, _userId: string, activityId: string): Promise<ActivityStatsDto | null> {
    this.calls++;
    if (this.failWith || this.failFor.has(activityId)) throw this.failWith ?? new HttpException('analytics-service failed (500)', 502);
    const s = this.stats.get(activityId);
    return s ? structuredClone(s) : null;
  }
}

export class FakePublisher {
  readonly published: DomainEvent[] = [];
  fail = false;

  async publish(events: DomainEvent[]): Promise<void> {
    if (this.fail) throw new Error('EventBridge unavailable');
    this.published.push(...events);
  }

  types(): string[] {
    return this.published.map((e) => e.detailType);
  }
}

export interface Harness {
  repo: InMemoryRecommendationRepository;
  activities: FakeActivityGateway;
  analytics: FakeAnalyticsGateway;
  publisher: FakePublisher;
  service: RecommendationsService;
  handlers: RecommendationEventHandlers;
  clock: { now: Date; advanceDays(days: number): void };
}

export function buildHarness(overrides: Partial<RecommendationOptions> = {}): Harness {
  const repo = new InMemoryRecommendationRepository();
  const activities = new FakeActivityGateway();
  const analytics = new FakeAnalyticsGateway();
  const publisher = new FakePublisher();
  const clock = {
    now: new Date('2026-11-29T10:00:00.000Z'),
    advanceDays(days: number): void {
      clock.now = new Date(clock.now.getTime() + days * 86_400_000);
    },
  };
  const options: RecommendationOptions = {
    dismissCooldownDays: 7,
    historyRetentionDays: 90,
    producer: 'recommendation-service',
    now: () => new Date(clock.now),
    ...overrides,
  };
  const service = new RecommendationsService(repo, activities, analytics, publisher as unknown as EventPublisher, options);
  const handlers = new RecommendationEventHandlers(
    { on: () => undefined } as never, // SqsConsumer is only needed by onModuleInit
    service,
    repo,
    options,
  );
  return { repo, activities, analytics, publisher, service, handlers, clock };
}

let sequence = 0;

/** An EventBridge envelope as delivered to the SQS queue. */
export function envelope<T>(
  detailType: DetailType,
  source: string,
  data: T,
  overrides: { eventId?: string; tenantId?: string; userId?: string | null } = {},
): EventBridgeEnvelope<T> {
  sequence++;
  const eventId = overrides.eventId ?? `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
  return {
    version: '0',
    id: eventId,
    'detail-type': detailType,
    source,
    account: '000000000000',
    time: '2026-11-29T10:00:00Z',
    region: 'us-east-1',
    resources: [],
    detail: {
      eventId,
      eventVersion: 1,
      occurredAt: '2026-11-29T10:00:00.000Z',
      tenantId: overrides.tenantId ?? TENANT,
      ...(overrides.userId === null ? {} : { userId: overrides.userId ?? USER }),
      producer: 'test',
      data,
    },
  };
}

export const ANALYTICS_SOURCE = EventSources.ANALYTICS;
export const ACTIVITY_SOURCE = EventSources.ACTIVITY;
export const DEFAULT_ACTIVITY_ID = ACTIVITY;
