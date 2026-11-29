import { BadGatewayException, HttpException } from '@nestjs/common';
import type { ServiceClient } from '@habitloop/common';
import type { ActivityDto, ActivityTemplate } from '@habitloop/contracts';

/** The subset of ServiceClient used here (lets tests inject a plain fake). */
export type HttpClient = Pick<ServiceClient, 'get' | 'post' | 'delete'>;

/** What the join flow needs from the caller (a subset of AuthUser). */
export interface ActivityOwner {
  /** The user's JWT - forwarded so the Activity Service creates the activity for that user. */
  token: string;
  /** The user's profile time zone: the template's preferred time is interpreted in it. */
  timezone: string;
}

/** Synchronous calls to the Activity Service made on behalf of the participant. */
export class ActivityClient {
  constructor(private readonly http: HttpClient) {}

  /** Creates the participant's activity from the challenge template (`POST /api/activities`, forwarding the user's JWT). */
  async createForChallenge(owner: ActivityOwner, challenge: { id: string; activityTemplate: ActivityTemplate }): Promise<ActivityDto> {
    const t = challenge.activityTemplate;
    const body = {
      name: t.name,
      category: t.category,
      schedule: { frequency: t.frequency, daysOfWeek: t.daysOfWeek, preferredTime: t.preferredTime, timezone: owner.timezone },
      ...(t.targetValue != null ? { targetValue: t.targetValue } : {}),
      ...(t.targetUnit != null ? { targetUnit: t.targetUnit } : {}),
      challengeId: challenge.id,
    };
    const activity = await this.http.post<ActivityDto | undefined>('/api/activities', { bearer: owner.token, body });
    if (!activity || typeof activity.id !== 'string') throw new BadGatewayException('activity-service returned an unexpected response');
    return activity;
  }

  /** Archives an activity (`DELETE /api/activities/:id`). An already missing activity (404) counts as archived. */
  async archive(token: string, activityId: string): Promise<void> {
    try {
      await this.http.delete(`/api/activities/${activityId}`, { bearer: token });
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() === 404) return;
      throw err;
    }
  }
}
