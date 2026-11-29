import { loadBaseConfig, type BaseConfig } from '@habitloop/common';

export const SERVICE_NAME = 'activity-service';

export type ActivityServiceConfig = BaseConfig;

export const config: ActivityServiceConfig = loadBaseConfig(SERVICE_NAME, 3002);
