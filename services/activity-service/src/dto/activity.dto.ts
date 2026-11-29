import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsIanaTimeZone, ScheduleDto, TIME_HHMM } from '@habitloop/common';
import {
  ACTIVITY_CATEGORIES,
  ACTIVITY_STATUSES,
  FREQUENCIES,
  LOG_SOURCES,
  LOG_STATUSES,
  type ActivityCategory,
  type ActivityDto,
  type ActivityLogDto,
  type ActivitySchedule,
  type ActivityStatus,
  type ActivityTodayDto,
  type Frequency,
  type LogSource,
  type LogStatus,
} from '@habitloop/contracts';

const DATE_YMD = /^\d{4}-\d{2}-\d{2}$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export class CreateActivityDto {
  @ApiProperty({ example: 'Morning Run', maxLength: 80 })
  @IsString()
  @Length(1, 80)
  name!: string;

  @ApiPropertyOptional({ example: '5 km easy pace around the park', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ enum: ACTIVITY_CATEGORIES, default: 'OTHER' })
  @IsOptional()
  @IsIn(ACTIVITY_CATEGORIES)
  category?: ActivityCategory;

  @ApiProperty({ type: ScheduleDto })
  @ValidateNested()
  @Type(() => ScheduleDto)
  schedule!: ScheduleDto;

  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000_000)
  targetValue?: number;

  @ApiPropertyOptional({ example: 'km', maxLength: 20 })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  targetUnit?: string;

  @ApiPropertyOptional({ example: '#4f46e5' })
  @IsOptional()
  @Matches(HEX_COLOR, { message: 'color must be #RRGGBB' })
  color?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Set by the Challenge Service when joining a challenge' })
  @IsOptional()
  @IsUUID()
  challengeId?: string;
}

export class UpdateActivityDto {
  @ApiPropertyOptional({ example: 'Morning Run', maxLength: 80 })
  @IsOptional()
  @IsString()
  @Length(1, 80)
  name?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ enum: ACTIVITY_CATEGORIES })
  @IsOptional()
  @IsIn(ACTIVITY_CATEGORIES)
  category?: ActivityCategory;

  @ApiPropertyOptional({ type: ScheduleDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ScheduleDto)
  schedule?: ScheduleDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000_000)
  targetValue?: number;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  targetUnit?: string;

  @ApiPropertyOptional({ example: '#16a34a' })
  @IsOptional()
  @Matches(HEX_COLOR, { message: 'color must be #RRGGBB' })
  color?: string;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'PAUSED'], description: 'Pause or resume the habit' })
  @IsOptional()
  @IsIn(['ACTIVE', 'PAUSED'])
  status?: 'ACTIVE' | 'PAUSED';
}

/** Partial schedule update (used by the UI and by accepted recommendations). */
export class UpdateScheduleDto {
  @ApiPropertyOptional({ enum: FREQUENCIES })
  @IsOptional()
  @IsIn(FREQUENCIES)
  frequency?: Frequency;

  @ApiPropertyOptional({ type: [Number], example: [1, 3, 5] })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek?: number[];

  @ApiPropertyOptional({ example: '07:30' })
  @IsOptional()
  @Matches(TIME_HHMM, { message: 'preferredTime must be HH:mm (24h)' })
  preferredTime?: string;

  @ApiPropertyOptional({ example: 'Asia/Kolkata' })
  @IsOptional()
  @IsIanaTimeZone()
  timezone?: string;

  @ApiPropertyOptional({ example: 30 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  durationMinutes?: number;

  @ApiPropertyOptional({ enum: ['USER', 'RECOMMENDATION'], default: 'USER' })
  @IsOptional()
  @IsIn(['USER', 'RECOMMENDATION'])
  reason?: 'USER' | 'RECOMMENDATION';

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  recommendationId?: string;
}

export class LogActivityDto {
  @ApiProperty({ enum: LOG_STATUSES, example: 'DONE' })
  @IsIn(LOG_STATUSES)
  status!: LogStatus;

  @ApiPropertyOptional({ example: '2026-11-29T02:05:00.000Z', description: 'Exact instant (mutually exclusive with localDate)' })
  @IsOptional()
  @IsISO8601({ strict: true })
  occurredAt?: string;

  @ApiPropertyOptional({ example: '2026-11-28', description: "Local day in the activity's time zone (backfill)" })
  @IsOptional()
  @Matches(DATE_YMD, { message: 'localDate must be YYYY-MM-DD' })
  localDate?: string;

  @ApiPropertyOptional({ example: '07:30', description: 'Local time, combined with localDate (or today)' })
  @IsOptional()
  @Matches(TIME_HHMM, { message: 'time must be HH:mm (24h)' })
  time?: string;

  @ApiPropertyOptional({ example: 5.2 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000_000)
  value?: number;

  @ApiPropertyOptional({ example: 'Felt great', maxLength: 280 })
  @IsOptional()
  @IsString()
  @MaxLength(280)
  note?: string;
}

export class BatchLogDto {
  @ApiProperty({ type: [LogActivityDto], maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => LogActivityDto)
  logs!: LogActivityDto[];
}

export class ListActivitiesQuery {
  @ApiPropertyOptional({ enum: [...ACTIVITY_STATUSES, 'all'], description: 'Default: everything except ARCHIVED' })
  @IsOptional()
  @IsIn([...ACTIVITY_STATUSES, 'all'])
  status?: ActivityStatus | 'all';
}

export class RecentLogsQuery {
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class LogsRangeQuery extends RecentLogsQuery {
  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @Matches(DATE_YMD, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @Matches(DATE_YMD, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}

// ---- responses ------------------------------------------------------------------------------

export class ScheduleResponse implements ActivitySchedule {
  @ApiProperty({ enum: FREQUENCIES }) frequency!: Frequency;
  @ApiProperty({ type: [Number], example: [0, 1, 2, 3, 4, 5, 6] }) daysOfWeek!: number[];
  @ApiProperty({ example: '06:30' }) preferredTime!: string;
  @ApiProperty({ example: 'Asia/Kolkata' }) timezone!: string;
  @ApiPropertyOptional({ nullable: true, type: Number }) durationMinutes?: number | null;
}

export class ActivityTodayResponse implements ActivityTodayDto {
  @ApiProperty({ example: '2026-11-29' }) localDate!: string;
  @ApiProperty() scheduled!: boolean;
  @ApiProperty({ enum: LOG_STATUSES, nullable: true }) status!: LogStatus | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) logId!: string | null;
}

export class ActivityResponse implements ActivityDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) tenantId!: string;
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({ example: 'Morning Run' }) name!: string;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({ enum: ACTIVITY_CATEGORIES }) category!: ActivityCategory;
  @ApiProperty({ type: ScheduleResponse }) schedule!: ScheduleResponse;
  @ApiProperty({ nullable: true, type: Number }) targetValue!: number | null;
  @ApiProperty({ nullable: true, type: String }) targetUnit!: string | null;
  @ApiProperty({ enum: ACTIVITY_STATUSES }) status!: ActivityStatus;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) challengeId!: string | null;
  @ApiProperty({ nullable: true, type: String }) color!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty() updatedAt!: string;
  @ApiProperty({ nullable: true, type: String }) completedAt!: string | null;
  @ApiPropertyOptional({ type: ActivityTodayResponse }) today?: ActivityTodayResponse;
}

export class ActivityLogResponse implements ActivityLogDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiPropertyOptional({ example: 'Morning Run' }) activityName?: string;
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({ enum: LOG_STATUSES }) status!: LogStatus;
  @ApiProperty() occurredAt!: string;
  @ApiProperty({ example: '2026-11-29' }) localDate!: string;
  @ApiProperty({ nullable: true, type: Number }) value!: number | null;
  @ApiProperty({ nullable: true, type: String }) unit!: string | null;
  @ApiProperty({ nullable: true, type: String }) note!: string | null;
  @ApiProperty({ enum: LOG_SOURCES }) source!: LogSource;
  @ApiProperty({ nullable: true, type: String }) sourceEventId!: string | null;
  @ApiProperty() createdAt!: string;
}

export class BatchLogResponse {
  @ApiProperty({ example: 14 }) imported!: number;
  @ApiProperty({ type: [ActivityLogResponse] }) logs!: ActivityLogResponse[];
}
