import { env, loadBaseConfig, type BaseConfig } from '@habitloop/common';

export const SERVICE_NAME = 'challenge-service';

export interface ChallengeServiceConfig extends BaseConfig {
  /** Base URL of the Activity Service (participant activities are created / archived there). */
  activityServiceUrl: string;
  /** Base URL of the User Service (internal lookup of invitee display names). */
  userServiceUrl: string;
}

export const config: ChallengeServiceConfig = {
  ...loadBaseConfig(SERVICE_NAME, 3003),
  activityServiceUrl: env('ACTIVITY_SERVICE_URL', 'http://activity-service:3002'),
  userServiceUrl: env('USER_SERVICE_URL', 'http://user-service:3001'),
};
