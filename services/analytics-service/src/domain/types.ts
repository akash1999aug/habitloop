import type { ActivityCategory, ActivitySchedule, ActivityStatus, LogStatus } from '@habitloop/contracts';

/** Descriptive attributes of an activity that the analytics service mirrors from activity events. */
export interface ActivityMeta {
  name: string;
  category: ActivityCategory | null;
  status: ActivityStatus;
  schedule: ActivitySchedule | null;
  challengeId: string | null;
}

/** One logged local day of one activity (the `D#<yyyy-mm-dd>` item). */
export interface DayRecord {
  /** Local calendar date in the activity's time zone. */
  date: string;
  status: LogStatus;
  /** Minutes since local midnight when the occurrence was logged. */
  minute: number;
  /** 0 = Sunday .. 6 = Saturday. */
  dow: number;
}

/** Per-day totals across all of a user's activities (derived from the `DAY#<yyyy-mm-dd>` item). */
export interface DayCounts {
  date: string;
  done: number;
  missed: number;
}
