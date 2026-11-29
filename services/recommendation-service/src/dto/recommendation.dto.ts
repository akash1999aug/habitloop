import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import {
  ACTIVITY_CATEGORIES,
  ACTIVITY_STATUSES,
  FREQUENCIES,
  RECOMMENDATION_STATUSES,
  RECOMMENDATION_TYPES,
  type ActivityCategory,
  type ActivityDto,
  type ActivitySchedule,
  type ActivityStatus,
  type ActivityTodayDto,
  type Frequency,
  type LogStatus,
  type RecommendationDto,
  type RecommendationEvidenceDto,
  type RecommendationStatus,
  type RecommendationType,
} from '@habitloop/contracts';

// ---- requests ------------------------------------------------------------------------------------

export const STATUS_FILTERS = [...RECOMMENDATION_STATUSES, 'all'] as const;

export class ListRecommendationsQuery {
  @ApiPropertyOptional({
    enum: STATUS_FILTERS,
    default: 'PENDING',
    description: 'Which recommendations to return: one status, or `all` for the full history (pending first).',
  })
  @IsOptional()
  @IsIn(STATUS_FILTERS)
  status?: RecommendationStatus | 'all';

  @ApiPropertyOptional({ format: 'uuid', description: 'Only recommendations for this activity' })
  @IsOptional()
  @IsUUID()
  activityId?: string;
}

export class DismissRecommendationDto {
  @ApiPropertyOptional({ example: 'I prefer running before work', maxLength: 280, description: 'Free-text reason (kept in the RecommendationDismissed event)' })
  @IsOptional()
  @IsString()
  @MaxLength(280)
  reason?: string;
}

// ---- responses -----------------------------------------------------------------------------------

/** The schedule fields a recommendation changes - only these are present. */
export class SchedulePatchResponse implements Partial<ActivitySchedule> {
  @ApiPropertyOptional({ enum: FREQUENCIES }) frequency?: Frequency;
  @ApiPropertyOptional({ type: [Number], example: [1, 3, 5], description: '0 = Sunday .. 6 = Saturday' }) daysOfWeek?: number[];
  @ApiPropertyOptional({ example: '07:30', description: 'Local time HH:mm' }) preferredTime?: string;
  @ApiPropertyOptional({ example: 'Asia/Kolkata' }) timezone?: string;
  @ApiPropertyOptional({ nullable: true, type: Number }) durationMinutes?: number | null;
}

export class RecommendationEvidenceResponse implements RecommendationEvidenceDto {
  @ApiProperty({ example: 16, description: 'DONE + MISSED logs the recommendation is based on' }) sampleSize!: number;
  @ApiProperty({ example: 12 }) doneCount!: number;
  @ApiProperty({ example: 4 }) missedCount!: number;
  @ApiProperty({ type: [Number], description: '24 buckets, local hour of day' }) hourDone!: number[];
  @ApiProperty({ type: [Number] }) hourMissed!: number[];
  @ApiProperty({ type: [Number], description: '7 buckets, 0 = Sunday' }) dowDone!: number[];
  @ApiProperty({ type: [Number] }) dowMissed!: number[];
  @ApiPropertyOptional({ example: '07:15', description: 'TIMING: first completion of the densest window' }) windowStart?: string;
  @ApiPropertyOptional({ example: '07:45', description: 'TIMING: last completion of the densest window' }) windowEnd?: string;
  @ApiPropertyOptional({ example: 10, description: 'TIMING: completions inside the window' }) doneInWindow?: number;
  @ApiPropertyOptional({ example: 4, description: 'TIMING: misses logged in the hour of the current preferred time' }) missedAtCurrent?: number;
  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'number', nullable: true },
    description: 'DAYS/FREQUENCY: completion rate per weekday (null = no data)',
  })
  dowRates?: (number | null)[];
}

export class RecommendationResponse implements RecommendationDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty({ example: 'Morning Run' }) activityName!: string;
  @ApiProperty({ enum: RECOMMENDATION_TYPES, example: 'TIMING' }) type!: RecommendationType;
  @ApiProperty({ enum: RECOMMENDATION_STATUSES, example: 'PENDING' }) status!: RecommendationStatus;
  @ApiProperty({ example: 'Move "Morning Run" to 07:30' }) title!: string;
  @ApiProperty({ example: '10 of your 12 recent completions of "Morning Run" happened between 07:15 and 07:45, but it is scheduled for 06:00 ...' }) message!: string;
  @ApiProperty({ type: SchedulePatchResponse, description: 'The schedule fields this recommendation would change, as they are now' }) current!: SchedulePatchResponse;
  @ApiProperty({ type: SchedulePatchResponse, description: 'The same fields as suggested - applied as-is when accepted' }) suggested!: SchedulePatchResponse;
  @ApiProperty({ example: 0.93, minimum: 0, maximum: 1 }) confidence!: number;
  @ApiProperty({ nullable: true, type: Number, example: 0.75, description: 'Completion rate (0..1) today' }) currentCompletionRate!: number | null;
  @ApiProperty({ nullable: true, type: Number, example: 0.85, description: 'Completion rate (0..1) the change is expected to reach; null when no uplift is promised' }) expectedCompletionRate!: number | null;
  @ApiProperty({ type: RecommendationEvidenceResponse }) evidence!: RecommendationEvidenceResponse;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
  @ApiProperty({ nullable: true, type: String, description: 'When the user accepted / dismissed it' }) respondedAt!: string | null;
}

export class ActivityScheduleResponse implements ActivitySchedule {
  @ApiProperty({ enum: FREQUENCIES }) frequency!: Frequency;
  @ApiProperty({ type: [Number], example: [1, 3, 5] }) daysOfWeek!: number[];
  @ApiProperty({ example: '07:30' }) preferredTime!: string;
  @ApiProperty({ example: 'Asia/Kolkata' }) timezone!: string;
  @ApiPropertyOptional({ nullable: true, type: Number }) durationMinutes?: number | null;
}

export class ActivityTodayResponse implements ActivityTodayDto {
  @ApiProperty({ example: '2026-11-29' }) localDate!: string;
  @ApiProperty() scheduled!: boolean;
  @ApiProperty({ enum: ['DONE', 'MISSED'], nullable: true, type: String }) status!: LogStatus | null;
  @ApiProperty({ nullable: true, type: String }) logId!: string | null;
}

/** The activity as returned by the activity-service after the schedule was changed. */
export class ActivityResponse implements ActivityDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) tenantId!: string;
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({ enum: ACTIVITY_CATEGORIES }) category!: ActivityCategory;
  @ApiProperty({ type: ActivityScheduleResponse }) schedule!: ActivityScheduleResponse;
  @ApiProperty({ nullable: true, type: Number }) targetValue!: number | null;
  @ApiProperty({ nullable: true, type: String }) targetUnit!: string | null;
  @ApiProperty({ enum: ACTIVITY_STATUSES }) status!: ActivityStatus;
  @ApiProperty({ nullable: true, type: String }) challengeId!: string | null;
  @ApiProperty({ nullable: true, type: String }) color!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
  @ApiProperty({ nullable: true, type: String }) completedAt!: string | null;
  @ApiPropertyOptional({ type: ActivityTodayResponse }) today?: ActivityTodayResponse;
}

export class AcceptRecommendationResponse {
  @ApiProperty({ type: RecommendationResponse, description: 'The accepted recommendation (status ACCEPTED)' }) recommendation!: RecommendationResponse;
  @ApiProperty({ type: ActivityResponse, description: 'The activity with its new schedule' }) activity!: ActivityResponse;
}
