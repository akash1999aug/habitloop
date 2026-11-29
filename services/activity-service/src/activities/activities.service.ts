import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { In, type EntityManager } from 'typeorm';
import { getLogger, requestContext, type AuthUser } from '@habitloop/common';
import { markProcessed, OutboxService, TenantDb } from '@habitloop/common/typeorm';
import {
  DetailTypes,
  EventSources,
  getProvider,
  localParts,
  newEvent,
  sameSchedule,
  stripUndefined,
  todayIn,
  type ActivityDto,
  type ActivityLogDto,
  type ActivityLoggedData,
  type ActivitySchedule,
  type ActivityStatus,
  type ActivityTodayDto,
  type DetailType,
  type DomainEvent,
  type EventBridgeEnvelope,
  type LogSource,
  type LogStatus,
  type PartnerEventNormalizedData,
} from '@habitloop/contracts';
import { SERVICE_NAME } from '../config.js';
import {
  buildSchedule,
  mergeSchedule,
  OccurrenceRuleError,
  resolveOccurrence,
  todayFor,
  type ResolvedOccurrence,
} from '../domain/occurrence.js';
import type {
  BatchLogDto,
  CreateActivityDto,
  LogActivityDto,
  LogsRangeQuery,
  UpdateActivityDto,
  UpdateScheduleDto,
} from '../dto/activity.dto.js';
import type { ScheduleDto } from '@habitloop/common';
import { ActivityLogEntity } from '../entities/activity-log.entity.js';
import { ActivityEntity } from '../entities/activity.entity.js';
import { toActivityDto, toLogDto, toSnapshot } from '../mappers.js';

interface Owner {
  tenantId: string;
  userId: string;
}

interface LogWrite {
  status: LogStatus;
  value?: number | null;
  unit?: string | null;
  note?: string | null;
  source: LogSource;
  sourceEventId?: string | null;
}

const LOGGABLE: ActivityStatus[] = ['ACTIVE', 'PAUSED'];

/** Translates domain rule violations into HTTP 400s. */
function rule<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof OccurrenceRuleError) throw new BadRequestException(err.message);
    throw err;
  }
}

@Injectable()
export class ActivitiesService {
  private readonly logger = getLogger('ActivitiesService');

  constructor(
    private readonly db: TenantDb,
    private readonly outbox: OutboxService,
  ) {}

  // ---------------------------------------------------------------------------------------------
  // Activities
  // ---------------------------------------------------------------------------------------------

  async create(user: AuthUser, dto: CreateActivityDto): Promise<ActivityDto> {
    const schedule = this.scheduleFromDto(dto.schedule, user.timezone);
    return this.db.run(user.tenantId, async (m) => {
      const repo = m.getRepository(ActivityEntity);
      const entity = await repo.save(
        repo.create({
          tenantId: user.tenantId,
          userId: user.userId,
          name: dto.name.trim(),
          description: dto.description?.trim() || null,
          category: dto.category ?? 'OTHER',
          schedule,
          targetValue: dto.targetValue ?? null,
          targetUnit: dto.targetUnit?.trim() || null,
          status: 'ACTIVE',
          challengeId: dto.challengeId ?? null,
          color: dto.color ?? null,
          completedAt: null,
        }),
      );
      await this.outbox.add(m, [this.event(DetailTypes.ActivityCreated, user, { activity: toSnapshot(entity) })]);
      return toActivityDto(entity, todayFor(entity.schedule, undefined));
    });
  }

  async list(owner: Owner, status?: ActivityStatus | 'all'): Promise<ActivityDto[]> {
    return this.db.run(owner.tenantId, async (m) => {
      const qb = m.getRepository(ActivityEntity).createQueryBuilder('a').where('a.user_id = :userId', { userId: owner.userId });
      if (status && status !== 'all') qb.andWhere('a.status = :status', { status });
      else if (!status) qb.andWhere(`a.status <> 'ARCHIVED'`);
      const rows = await qb.orderBy('a.created_at', 'ASC').getMany();
      const today = await this.todayMap(m, rows);
      return rows.map((a) => toActivityDto(a, today.get(a.id)));
    });
  }

  /** ACTIVE activities scheduled for today (each in its own time zone), ordered by preferred time. */
  async today(user: AuthUser): Promise<ActivityDto[]> {
    const all = await this.list(user, 'ACTIVE');
    return all
      .filter((a) => a.today?.scheduled)
      .sort((x, y) => x.schedule.preferredTime.localeCompare(y.schedule.preferredTime) || x.name.localeCompare(y.name));
  }

  async get(user: AuthUser, id: string): Promise<ActivityDto> {
    return this.db.run(user.tenantId, async (m) => {
      const a = await this.findOwned(m, user, id);
      const today = await this.todayMap(m, [a]);
      return toActivityDto(a, today.get(a.id));
    });
  }

  async update(user: AuthUser, id: string, dto: UpdateActivityDto): Promise<ActivityDto> {
    return this.db.run(user.tenantId, async (m) => {
      const a = await this.findOwned(m, user, id);
      if (a.status === 'ARCHIVED' || a.status === 'COMPLETED') throw new ConflictException(`A ${a.status.toLowerCase()} activity cannot be changed`);
      const changed: string[] = [];
      const set = <K extends keyof ActivityEntity>(key: K, value: ActivityEntity[K]) => {
        if (a[key] !== value) {
          a[key] = value;
          changed.push(key);
        }
      };
      if (dto.name !== undefined) set('name', dto.name.trim());
      if (dto.description !== undefined) set('description', dto.description.trim() || null);
      if (dto.category !== undefined) set('category', dto.category);
      if (dto.targetValue !== undefined) set('targetValue', dto.targetValue);
      if (dto.targetUnit !== undefined) set('targetUnit', dto.targetUnit.trim() || null);
      if (dto.color !== undefined) set('color', dto.color);
      if (dto.status !== undefined) set('status', dto.status);
      let previous: ActivitySchedule | undefined;
      if (dto.schedule) {
        const next = this.scheduleFromDto(dto.schedule, a.schedule.timezone);
        if (!sameSchedule(next, a.schedule)) {
          previous = a.schedule;
          a.schedule = next;
          changed.push('schedule');
        }
      }
      if (changed.length > 0) {
        await m.getRepository(ActivityEntity).save(a);
        const events: DomainEvent[] = [this.event(DetailTypes.ActivityUpdated, user, { activity: toSnapshot(a), changedFields: changed })];
        if (previous) {
          events.push(
            this.event(DetailTypes.ActivityScheduleChanged, user, {
              activityId: a.id,
              previous,
              current: a.schedule,
              reason: 'USER',
              activity: toSnapshot(a),
            }),
          );
        }
        await this.outbox.add(m, events);
      }
      const today = await this.todayMap(m, [a]);
      return toActivityDto(a, today.get(a.id));
    });
  }

  /** Partial schedule change - the path used when a recommendation is accepted. */
  async updateSchedule(user: AuthUser, id: string, dto: UpdateScheduleDto): Promise<ActivityDto> {
    return this.db.run(user.tenantId, async (m) => {
      const a = await this.findOwned(m, user, id);
      if (!LOGGABLE.includes(a.status)) throw new ConflictException(`A ${a.status.toLowerCase()} activity cannot be rescheduled`);
      const next = rule(() =>
        mergeSchedule(a.schedule, {
          frequency: dto.frequency,
          daysOfWeek: dto.daysOfWeek,
          preferredTime: dto.preferredTime,
          timezone: dto.timezone,
          durationMinutes: dto.durationMinutes,
        }),
      );
      if (!sameSchedule(next, a.schedule)) {
        const previous = a.schedule;
        a.schedule = next;
        await m.getRepository(ActivityEntity).save(a);
        await this.outbox.add(m, [
          this.event(DetailTypes.ActivityScheduleChanged, user, {
            activityId: a.id,
            previous,
            current: next,
            reason: dto.reason ?? 'USER',
            recommendationId: dto.recommendationId,
            activity: toSnapshot(a),
          }),
        ]);
        this.logger.event('activity.rescheduled', { activityId: a.id, reason: dto.reason ?? 'USER', recommendationId: dto.recommendationId });
      }
      const today = await this.todayMap(m, [a]);
      return toActivityDto(a, today.get(a.id));
    });
  }

  /** Marks the whole habit as COMPLETED (goal achieved). */
  async complete(user: AuthUser, id: string): Promise<ActivityDto> {
    return this.db.run(user.tenantId, async (m) => {
      const a = await this.findOwned(m, user, id);
      if (!LOGGABLE.includes(a.status)) throw new ConflictException(`A ${a.status.toLowerCase()} activity cannot be completed`);
      a.status = 'COMPLETED';
      a.completedAt = new Date();
      await m.getRepository(ActivityEntity).save(a);
      await this.outbox.add(m, [
        this.event(DetailTypes.ActivityCompleted, user, { activityId: a.id, completedAt: a.completedAt.toISOString(), activity: toSnapshot(a) }),
      ]);
      return toActivityDto(a);
    });
  }

  async archive(user: AuthUser, id: string): Promise<void> {
    await this.db.run(user.tenantId, async (m) => {
      const a = await this.findOwned(m, user, id);
      if (a.status === 'ARCHIVED') return;
      a.status = 'ARCHIVED';
      await m.getRepository(ActivityEntity).save(a);
      await this.outbox.add(m, [this.event(DetailTypes.ActivityArchived, user, { activityId: a.id, activity: toSnapshot(a) })]);
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Occurrence log
  // ---------------------------------------------------------------------------------------------

  async log(user: AuthUser, id: string, dto: LogActivityDto): Promise<ActivityLogDto> {
    return this.db.run(user.tenantId, async (m) => {
      const a = await this.findOwned(m, user, id);
      this.assertLoggable(a);
      const occurrence = rule(() => resolveOccurrence(dto, a.schedule));
      const { entity, event } = await this.upsertLog(m, a, occurrence, this.manualWrite(a, dto));
      await this.outbox.add(m, [event]);
      return toLogDto(entity, a.name);
    });
  }

  async logBatch(user: AuthUser, id: string, dto: BatchLogDto): Promise<{ imported: number; logs: ActivityLogDto[] }> {
    return this.db.run(user.tenantId, async (m) => {
      const a = await this.findOwned(m, user, id);
      this.assertLoggable(a);
      const now = new Date();
      const occurrences = dto.logs.map((l, i) =>
        rule(() => {
          try {
            return resolveOccurrence(l, a.schedule, now);
          } catch (err) {
            if (err instanceof OccurrenceRuleError) throw new OccurrenceRuleError(`logs[${i}]: ${err.message}`);
            throw err;
          }
        }),
      );
      const events: DomainEvent[] = [];
      const saved: ActivityLogDto[] = [];
      for (let i = 0; i < dto.logs.length; i++) {
        const { entity, event } = await this.upsertLog(m, a, occurrences[i], this.manualWrite(a, dto.logs[i]));
        events.push(event);
        saved.push(toLogDto(entity, a.name));
      }
      await this.outbox.add(m, events);
      return { imported: saved.length, logs: saved };
    });
  }

  async listLogs(user: AuthUser, id: string, query: LogsRangeQuery): Promise<ActivityLogDto[]> {
    return this.db.run(user.tenantId, async (m) => {
      const a = await this.findOwned(m, user, id);
      const qb = m.getRepository(ActivityLogEntity).createQueryBuilder('l').where('l.activity_id = :id', { id: a.id });
      if (query.from) qb.andWhere('l.local_date >= :from', { from: query.from });
      if (query.to) qb.andWhere('l.local_date <= :to', { to: query.to });
      const rows = await qb.orderBy('l.local_date', 'DESC').limit(query.limit ?? 60).getMany();
      return rows.map((l) => toLogDto(l, a.name));
    });
  }

  async recentLogs(user: AuthUser, limit = 20): Promise<ActivityLogDto[]> {
    return this.db.run(user.tenantId, async (m) => {
      const rows = await m
        .getRepository(ActivityLogEntity)
        .createQueryBuilder('l')
        .where('l.user_id = :userId', { userId: user.userId })
        .orderBy('l.updated_at', 'DESC')
        .limit(limit)
        .getMany();
      const ids = [...new Set(rows.map((r) => r.activityId))];
      const activities = ids.length ? await m.getRepository(ActivityEntity).findBy({ id: In(ids) }) : [];
      const names = new Map(activities.map((a) => [a.id, a.name]));
      return rows.map((l) => toLogDto(l, names.get(l.activityId)));
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Internal (service-to-service)
  // ---------------------------------------------------------------------------------------------

  async internalGet(tenantId: string, id: string): Promise<ActivityDto> {
    return this.db.run(tenantId, async (m) => {
      const a = await m.getRepository(ActivityEntity).findOneBy({ id });
      if (!a) throw new NotFoundException('Activity not found');
      const today = await this.todayMap(m, [a]);
      return toActivityDto(a, today.get(a.id));
    });
  }

  internalListForUser(tenantId: string, userId: string, status?: ActivityStatus | 'all'): Promise<ActivityDto[]> {
    return this.list({ tenantId, userId }, status);
  }

  // ---------------------------------------------------------------------------------------------
  // Event consumer: device / partner evidence (end-to-end flow step 5)
  // ---------------------------------------------------------------------------------------------

  /** Turns normalized partner metrics that meet their target into DONE occurrences. Returns logs written. */
  async applyPartnerEvent(envelope: EventBridgeEnvelope<PartnerEventNormalizedData>): Promise<number> {
    const { tenantId, eventId } = envelope.detail;
    const data = envelope.detail.data;
    const providerName = getProvider(data.provider)?.name ?? data.provider;
    return this.db.run(tenantId, async (m) => {
      if (!(await markProcessed(m, SERVICE_NAME, eventId))) {
        this.logger.debug(`duplicate PartnerEventNormalized ${eventId} ignored`);
        return 0;
      }
      const events: DomainEvent[] = [];
      for (const metric of data.metrics) {
        if (!metric.activityId || metric.meetsTarget !== true) continue;
        const a = await m.getRepository(ActivityEntity).findOneBy({ id: metric.activityId });
        if (!a || a.userId !== data.userId || a.status !== 'ACTIVE') {
          this.logger.event('partner_event.skipped', { rawEventId: data.rawEventId, activityId: metric.activityId, reason: 'activity not active/owned' }, 'warn');
          continue;
        }
        const occurredAt = new Date(metric.occurredAt);
        const parts = localParts(occurredAt, a.schedule.timezone);
        const existing = await m.getRepository(ActivityLogEntity).findOneBy({ activityId: a.id, localDate: parts.date });
        if (existing?.status === 'DONE') continue;
        const { event } = await this.upsertLog(
          m,
          a,
          { occurredAt, localDate: parts.date, localMinute: parts.minuteOfDay, dow: parts.dow },
          {
            status: 'DONE',
            value: metric.value,
            unit: metric.unit,
            note: `Synced from ${providerName}`,
            source: 'INTEGRATION',
            sourceEventId: `${data.rawEventId}:${metric.metric}`.slice(0, 120),
          },
        );
        events.push(event);
      }
      await this.outbox.add(m, events);
      if (events.length) this.logger.event('partner_event.applied', { rawEventId: data.rawEventId, logs: events.length });
      return events.length;
    });
  }

  // ---------------------------------------------------------------------------------------------
  // helpers
  // ---------------------------------------------------------------------------------------------

  private scheduleFromDto(dto: ScheduleDto, defaultTz: string): ActivitySchedule {
    return rule(() =>
      buildSchedule({
        frequency: dto.frequency,
        daysOfWeek: dto.daysOfWeek ?? [],
        preferredTime: dto.preferredTime,
        timezone: dto.timezone ?? defaultTz,
        durationMinutes: dto.durationMinutes ?? null,
      }),
    );
  }

  private manualWrite(a: ActivityEntity, dto: LogActivityDto): LogWrite {
    return {
      status: dto.status,
      value: dto.value ?? null,
      unit: dto.value !== undefined ? a.targetUnit : null,
      note: dto.note?.trim() || null,
      source: 'MANUAL',
      sourceEventId: null,
    };
  }

  private assertLoggable(a: ActivityEntity): void {
    if (!LOGGABLE.includes(a.status)) throw new ConflictException(`Cannot log occurrences for a ${a.status.toLowerCase()} activity`);
  }

  private async findOwned(m: EntityManager, owner: Owner, id: string): Promise<ActivityEntity> {
    const a = await m.getRepository(ActivityEntity).findOneBy({ id });
    // 404 (not 403) so the existence of other users' activities is not revealed
    if (!a || a.userId !== owner.userId) throw new NotFoundException('Activity not found');
    return a;
  }

  /** Upsert of the single occurrence of `activity` on `occurrence.localDate`. */
  private async upsertLog(
    m: EntityManager,
    activity: ActivityEntity,
    occurrence: ResolvedOccurrence,
    write: LogWrite,
  ): Promise<{ entity: ActivityLogEntity; event: DomainEvent<ActivityLoggedData> }> {
    const repo = m.getRepository(ActivityLogEntity);
    const existing = await repo.findOne({
      where: { activityId: activity.id, localDate: occurrence.localDate },
      lock: { mode: 'pessimistic_write' },
    });
    let previousStatus: LogStatus | undefined;
    let entity: ActivityLogEntity;
    const fields = {
      status: write.status,
      occurredAt: occurrence.occurredAt,
      value: write.value ?? null,
      unit: write.unit ?? null,
      note: write.note ?? null,
      source: write.source,
      sourceEventId: write.sourceEventId ?? null,
    };
    if (existing) {
      previousStatus = existing.status;
      Object.assign(existing, fields);
      entity = await repo.save(existing);
    } else {
      entity = await repo.save(
        repo.create({ ...fields, tenantId: activity.tenantId, userId: activity.userId, activityId: activity.id, localDate: occurrence.localDate }),
      );
    }
    const data: ActivityLoggedData = stripUndefined({
      logId: entity.id,
      activityId: activity.id,
      activityName: activity.name,
      category: activity.category,
      status: write.status,
      previousStatus,
      occurredAt: occurrence.occurredAt.toISOString(),
      localDate: occurrence.localDate,
      localMinute: occurrence.localMinute,
      dow: occurrence.dow,
      value: write.value ?? undefined,
      unit: write.unit ?? undefined,
      source: write.source,
      sourceEventId: write.sourceEventId ?? undefined,
      challengeId: activity.challengeId ?? undefined,
      schedule: activity.schedule,
    });
    return { entity, event: this.event(DetailTypes.ActivityLogged, activity, data) };
  }

  /** Today's log (in each activity's own time zone) for a set of activities. */
  private async todayMap(m: EntityManager, activities: ActivityEntity[], now: Date = new Date()): Promise<Map<string, ActivityTodayDto>> {
    const result = new Map<string, ActivityTodayDto>();
    if (activities.length === 0) return result;
    const todayOf = new Map(activities.map((a) => [a.id, todayIn(a.schedule.timezone, now)]));
    const logs = await m.getRepository(ActivityLogEntity).find({
      where: { activityId: In([...todayOf.keys()]), localDate: In([...new Set(todayOf.values())]) },
    });
    const byKey = new Map(logs.map((l) => [`${l.activityId}|${String(l.localDate).slice(0, 10)}`, l]));
    for (const a of activities) {
      const log = byKey.get(`${a.id}|${todayOf.get(a.id)}`);
      result.set(a.id, todayFor(a.schedule, log ? { id: log.id, status: log.status } : undefined, now));
    }
    return result;
  }

  private event<T>(detailType: DetailType, owner: Owner, data: T): DomainEvent<T> {
    return newEvent({
      source: EventSources.ACTIVITY,
      detailType,
      tenantId: owner.tenantId,
      userId: owner.userId,
      producer: SERVICE_NAME,
      correlationId: requestContext.get()?.requestId,
      data,
    });
  }
}
