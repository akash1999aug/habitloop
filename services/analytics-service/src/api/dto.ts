import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import {
  ACTIVITY_CATEGORIES,
  ACTIVITY_STATUSES,
  FREQUENCIES,
  LOG_SOURCES,
  LOG_STATUSES,
  type ActivityCategory,
  type ActivitySchedule,
  type ActivityStatsDto,
  type ActivityStatus,
  type AnalyticsStreamEventDto,
  type AnalyticsSummaryDto,
  type CohortRowDto,
  type DayStatusDto,
  type Frequency,
  type LastAnalyticsEventDto,
  type LeaderboardEntryDto,
  type LogSource,
  type LogStatus,
  type TrendPointDto,
} from '@habitloop/contracts';

const REASONS = ['ACTIVITY_LOGGED', 'ACTIVITY_CHANGED', 'CHALLENGE_CHANGED'] as const;

// ---- query parameters ---------------------------------------------------------------------------

export class TrendsQuery {
  @ApiPropertyOptional({ minimum: 7, maximum: 180, default: 30, description: 'Number of local days to return, ending today' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(180)
  days?: number;
}

export class CohortsQuery {
  @ApiPropertyOptional({ minimum: 1, maximum: 26, default: 8, description: 'Number of ISO signup weeks to return, ending this week' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(26)
  weeks?: number;
}

// ---- responses ----------------------------------------------------------------------------------

export class ScheduleResponse implements ActivitySchedule {
  @ApiProperty({ enum: FREQUENCIES, example: 'WEEKLY' }) frequency!: Frequency;
  @ApiProperty({ type: [Number], example: [1, 3, 5], description: '0 = Sunday .. 6 = Saturday' }) daysOfWeek!: number[];
  @ApiProperty({ example: '06:30', description: 'Preferred local time (HH:mm)' }) preferredTime!: string;
  @ApiProperty({ example: 'Asia/Kolkata' }) timezone!: string;
  @ApiPropertyOptional({ type: Number, nullable: true, example: 30 }) durationMinutes?: number | null;
}

export class DayStatusResponse implements DayStatusDto {
  @ApiProperty({ example: '2026-11-28', description: 'Local date (YYYY-MM-DD)' }) date!: string;
  @ApiProperty({ enum: LOG_STATUSES }) status!: LogStatus;
}

export class ActivityStatsResponse implements ActivityStatsDto {
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty({ example: 'Morning run' }) name!: string;
  @ApiProperty({ enum: ACTIVITY_CATEGORIES, nullable: true }) category!: ActivityCategory | null;
  @ApiProperty({ enum: ACTIVITY_STATUSES, nullable: true }) status!: ActivityStatus | null;
  @ApiProperty({ type: () => ScheduleResponse, nullable: true }) schedule!: ActivitySchedule | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) challengeId!: string | null;
  @ApiProperty() doneCount!: number;
  @ApiProperty() missedCount!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'done / (done + missed), 0..1; null when nothing was logged' }) completionRate!: number | null;
  @ApiProperty({ description: 'Consecutive scheduled days with DONE (today without a log does not break it)' }) currentStreak!: number;
  @ApiProperty() longestStreak!: number;
  @ApiProperty({ type: String, nullable: true, example: '2026-11-28' }) lastDoneDate!: string | null;
  @ApiProperty({ type: [Number], description: '24 buckets (local hour of day)' }) hourDone!: number[];
  @ApiProperty({ type: [Number] }) hourMissed!: number[];
  @ApiProperty({ type: [Number], description: '7 buckets (0 = Sunday)' }) dowDone!: number[];
  @ApiProperty({ type: [Number] }) dowMissed!: number[];
  @ApiProperty({ type: [Number], description: 'Local minute-of-day of the most recent DONE occurrences (newest first, max 60)' }) recentDoneMinutes!: number[];
  @ApiProperty({ type: [DayStatusResponse], description: 'Last 30 local days with a log, newest first' }) recentDays!: DayStatusResponse[];
  @ApiProperty({ description: 'DONE logs in the last 14 local days' }) last14Done!: number;
  @ApiProperty({ description: 'MISSED logs in the last 14 local days' }) last14Missed!: number;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) updatedAt!: string | null;
}

export class LastAnalyticsEventResponse implements LastAnalyticsEventDto {
  @ApiProperty({ enum: REASONS }) reason!: LastAnalyticsEventDto['reason'];
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) activityId!: string | null;
  @ApiProperty({ type: String, nullable: true }) activityName!: string | null;
  @ApiProperty({ enum: LOG_STATUSES, nullable: true }) status!: LogStatus | null;
  @ApiProperty({ enum: LOG_SOURCES, nullable: true }) source!: LogSource | null;
  @ApiProperty({ format: 'date-time' }) at!: string;
}

export class AnalyticsSummaryResponse implements AnalyticsSummaryDto {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty() totalDone!: number;
  @ApiProperty() totalMissed!: number;
  @ApiProperty({ type: Number, nullable: true }) completionRate!: number | null;
  @ApiProperty() activeActivities!: number;
  @ApiProperty({ description: 'Consecutive local days (up to today) with at least one DONE occurrence' }) currentStreak!: number;
  @ApiProperty() bestStreak!: number;
  @ApiProperty() doneToday!: number;
  @ApiProperty() missedToday!: number;
  @ApiProperty({ description: 'Atomic counter incremented on every change; drives the live stream' }) version!: number;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) updatedAt!: string | null;
  @ApiProperty({ type: () => LastAnalyticsEventResponse, nullable: true }) lastEvent!: LastAnalyticsEventDto | null;
  @ApiProperty({ type: [ActivityStatsResponse], description: 'Non-archived activities, sorted by name' }) activities!: ActivityStatsResponse[];
}

export class TrendPointResponse implements TrendPointDto {
  @ApiProperty({ example: '2026-11-28' }) date!: string;
  @ApiProperty() done!: number;
  @ApiProperty() missed!: number;
  @ApiProperty({ type: Number, nullable: true }) completionRate!: number | null;
}

export class LeaderboardEntryResponse implements LeaderboardEntryDto {
  @ApiProperty({ minimum: 1 }) rank!: number;
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) activityId!: string | null;
  @ApiProperty({ description: 'DONE check-ins inside the challenge window' }) doneCount!: number;
  @ApiProperty() missedCount!: number;
  @ApiProperty() currentStreak!: number;
  @ApiProperty({ type: Number, nullable: true }) completionRate!: number | null;
  @ApiProperty({ type: String, nullable: true, example: '2026-11-28', description: 'Local date (YYYY-MM-DD) of the latest DONE check-in' }) lastCheckIn!: string | null;
}

export class CohortRowResponse implements CohortRowDto {
  @ApiProperty({ example: '2026-W46', description: 'ISO week the users registered in' }) cohort!: string;
  @ApiProperty() users!: number;
  @ApiProperty({
    type: [Number],
    description: 'Share (0..1) of cohort users with at least one DONE in week N after signup; index 0 is the signup week itself',
  })
  retention!: number[];
  @ApiProperty({ type: Number, nullable: true }) completionRate!: number | null;
}

export class AnalyticsStreamEventResponse implements AnalyticsStreamEventDto {
  @ApiProperty({ enum: ['analytics.updated', 'connected'] }) type!: AnalyticsStreamEventDto['type'];
  @ApiProperty() version!: number;
  @ApiPropertyOptional({ enum: REASONS }) reason?: AnalyticsStreamEventDto['reason'];
  @ApiPropertyOptional({ type: String, nullable: true }) activityId?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) activityName?: string | null;
  @ApiPropertyOptional({ enum: LOG_STATUSES, nullable: true }) status?: LogStatus | null;
  @ApiPropertyOptional({ enum: LOG_SOURCES, nullable: true }) source?: LogSource | null;
  @ApiProperty({ format: 'date-time' }) at!: string;
}
