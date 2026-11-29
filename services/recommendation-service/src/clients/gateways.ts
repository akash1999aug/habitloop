import { HttpException } from '@nestjs/common';
import { ServiceClient } from '@habitloop/common';
import type { ActivityDto, ActivitySchedule, ActivityStatsDto } from '@habitloop/contracts';

/** Body of `PUT /api/activities/:id/schedule` when a recommendation is applied. */
export type ApplyScheduleRequest = Partial<Pick<ActivitySchedule, 'frequency' | 'daysOfWeek' | 'preferredTime' | 'timezone' | 'durationMinutes'>> & {
  reason: 'RECOMMENDATION';
  recommendationId: string;
};

/** What the recommendation service needs from the activity-service (port - faked in tests). */
export abstract class ActivityGateway {
  /** null when the activity does not exist (any more). */
  abstract getActivity(tenantId: string, activityId: string): Promise<ActivityDto | null>;
  abstract listActive(tenantId: string, userId: string): Promise<ActivityDto[]>;
  /** Applies a schedule change as the user (their JWT is forwarded; activity-service enforces ownership). */
  abstract applySchedule(userToken: string, activityId: string, body: ApplyScheduleRequest): Promise<ActivityDto>;
}

/** What the recommendation service needs from the analytics-service. */
export abstract class AnalyticsGateway {
  /** null while analytics has no statistics for the activity yet (404). */
  abstract getActivityStats(tenantId: string, userId: string, activityId: string): Promise<ActivityStatsDto | null>;
}

const seg = encodeURIComponent;

function isNotFound(err: unknown): boolean {
  return err instanceof HttpException && err.getStatus() === 404;
}

export class HttpActivityGateway extends ActivityGateway {
  constructor(private readonly http: ServiceClient) {
    super();
  }

  async getActivity(tenantId: string, activityId: string): Promise<ActivityDto | null> {
    try {
      return await this.http.get<ActivityDto>(`/internal/tenants/${seg(tenantId)}/activities/${seg(activityId)}`, { internal: true });
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  listActive(tenantId: string, userId: string): Promise<ActivityDto[]> {
    return this.http.get<ActivityDto[]>(`/internal/tenants/${seg(tenantId)}/users/${seg(userId)}/activities`, {
      internal: true,
      query: { status: 'ACTIVE' },
    });
  }

  applySchedule(userToken: string, activityId: string, body: ApplyScheduleRequest): Promise<ActivityDto> {
    return this.http.put<ActivityDto>(`/api/activities/${seg(activityId)}/schedule`, { bearer: userToken, body });
  }
}

export class HttpAnalyticsGateway extends AnalyticsGateway {
  constructor(private readonly http: ServiceClient) {
    super();
  }

  async getActivityStats(tenantId: string, userId: string, activityId: string): Promise<ActivityStatsDto | null> {
    try {
      return await this.http.get<ActivityStatsDto>(
        `/internal/tenants/${seg(tenantId)}/users/${seg(userId)}/activities/${seg(activityId)}/stats`,
        { internal: true },
      );
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }
}
