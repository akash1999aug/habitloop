import type { ActivityDto, ActivityLogDto, ActivitySnapshot, ActivityTodayDto } from '@habitloop/contracts';
import type { ActivityLogEntity } from './entities/activity-log.entity.js';
import type { ActivityEntity } from './entities/activity.entity.js';

const iso = (d: Date | string): string => new Date(d).toISOString();

export function toActivityDto(a: ActivityEntity, today?: ActivityTodayDto): ActivityDto {
  const dto: ActivityDto = {
    id: a.id,
    tenantId: a.tenantId,
    userId: a.userId,
    name: a.name,
    description: a.description,
    category: a.category,
    schedule: a.schedule,
    targetValue: a.targetValue,
    targetUnit: a.targetUnit,
    status: a.status,
    challengeId: a.challengeId,
    color: a.color,
    createdAt: iso(a.createdAt),
    updatedAt: iso(a.updatedAt),
    completedAt: a.completedAt ? iso(a.completedAt) : null,
  };
  if (today) dto.today = today;
  return dto;
}

export function toLogDto(l: ActivityLogEntity, activityName?: string): ActivityLogDto {
  const dto: ActivityLogDto = {
    id: l.id,
    activityId: l.activityId,
    userId: l.userId,
    status: l.status,
    occurredAt: iso(l.occurredAt),
    localDate: typeof l.localDate === 'string' ? l.localDate.slice(0, 10) : iso(l.localDate).slice(0, 10),
    value: l.value,
    unit: l.unit,
    note: l.note,
    source: l.source,
    sourceEventId: l.sourceEventId,
    createdAt: iso(l.createdAt),
  };
  if (activityName) dto.activityName = activityName;
  return dto;
}

/** Event-carried state of an activity (challengeId omitted when absent so EventBridge `exists` patterns work). */
export function toSnapshot(a: ActivityEntity): ActivitySnapshot {
  const snap: ActivitySnapshot = {
    activityId: a.id,
    userId: a.userId,
    name: a.name,
    category: a.category,
    schedule: a.schedule,
    targetValue: a.targetValue,
    targetUnit: a.targetUnit,
    status: a.status,
  };
  if (a.challengeId) snap.challengeId = a.challengeId;
  return snap;
}
