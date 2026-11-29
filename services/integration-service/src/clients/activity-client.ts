import { HttpException, Injectable } from '@nestjs/common';
import { ServiceClient } from '@habitloop/common';
import type { ActivityDto } from '@habitloop/contracts';
import { config } from '../config.js';

/** Calls the activity-service on behalf of the user (their JWT is forwarded, so ownership is enforced upstream). */
@Injectable()
export class ActivityClient {
  private readonly client = new ServiceClient({
    name: 'activity-service',
    baseUrl: config.activityServiceUrl,
    internalToken: config.auth.internalToken,
    timeoutMs: 5_000,
  });

  /** The user's activity, or `null` when it does not exist / is not visible to them (upstream 404 or 403). */
  async find(activityId: string, bearer: string): Promise<ActivityDto | null> {
    try {
      return await this.client.get<ActivityDto>(`/api/activities/${encodeURIComponent(activityId)}`, { bearer });
    } catch (err) {
      if (err instanceof HttpException && (err.getStatus() === 404 || err.getStatus() === 403)) return null;
      throw err;
    }
  }
}
