import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { TIME_HHMM } from '@habitloop/common';
import {
  ACTIVITY_CATEGORIES,
  CHALLENGE_VISIBILITIES,
  FREQUENCIES,
  INVITE_STATUSES,
  type ActivityCategory,
  type ActivityTemplate,
  type ChallengeDetailDto,
  type ChallengeDto,
  type ChallengeInviteDto,
  type ChallengeParticipantDto,
  type ChallengeStatus,
  type ChallengeVisibility,
  type FeedItemDto,
  type FeedItemType,
  type Frequency,
  type InviteStatus,
  type ParticipantStatus,
} from '@habitloop/contracts';
import { CHALLENGE_SCOPES, COVER_COLOR_RE, MAX_GOAL_COUNT, MAX_TARGET_UNIT, MAX_TARGET_VALUE, MAX_TEMPLATE_NAME, type ChallengeScope } from '../domain/rules.js';
import { FEED_ITEM_TYPES } from '../entities/feed-item.entity.js';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// ---- requests -------------------------------------------------------------------------------

export class ActivityTemplateDto {
  @ApiProperty({ example: '10K Steps', maxLength: MAX_TEMPLATE_NAME, description: 'Name of the activity every participant gets' })
  @IsString()
  @Length(1, MAX_TEMPLATE_NAME)
  name!: string;

  @ApiProperty({ enum: ACTIVITY_CATEGORIES, example: 'FITNESS' })
  @IsIn(ACTIVITY_CATEGORIES)
  category!: ActivityCategory;

  @ApiProperty({ enum: FREQUENCIES, example: 'DAILY' })
  @IsIn(FREQUENCIES)
  frequency!: Frequency;

  @ApiPropertyOptional({ type: [Number], example: [1, 3, 5], description: '0 = Sunday .. 6 = Saturday. Required for WEEKLY, ignored for DAILY.' })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek?: number[];

  @ApiProperty({ example: '07:00', description: 'Preferred local time (24h HH:mm), interpreted in each participant\'s time zone' })
  @Matches(TIME_HHMM, { message: 'preferredTime must be HH:mm (24h)' })
  preferredTime!: string;

  @ApiPropertyOptional({ example: 10000, nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(MAX_TARGET_VALUE)
  targetValue?: number | null;

  @ApiPropertyOptional({ example: 'steps', maxLength: MAX_TARGET_UNIT, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_TARGET_UNIT)
  targetUnit?: string | null;
}

export class CreateChallengeDto {
  @ApiProperty({ example: '30 Day Steps', minLength: 2, maxLength: 100 })
  @IsString()
  @Length(2, 100)
  title!: string;

  @ApiPropertyOptional({ example: 'Walk 10K steps every day for a month.', maxLength: 1000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiProperty({ enum: CHALLENGE_VISIBILITIES, example: 'PUBLIC', description: 'PUBLIC = anyone in the tenant can join, PRIVATE = invite only' })
  @IsIn(CHALLENGE_VISIBILITIES)
  visibility!: ChallengeVisibility;

  @ApiProperty({ example: '2026-12-01', description: 'First day (UTC calendar date, YYYY-MM-DD)' })
  @Matches(DATE_PATTERN, { message: 'startDate must be a date (YYYY-MM-DD)' })
  startDate!: string;

  @ApiProperty({ example: '2026-12-30', description: 'Last day, inclusive. At most 366 days after startDate.' })
  @Matches(DATE_PATTERN, { message: 'endDate must be a date (YYYY-MM-DD)' })
  endDate!: string;

  @ApiProperty({ example: 25, minimum: 1, maximum: MAX_GOAL_COUNT, description: 'Number of check-ins that completes the challenge' })
  @IsInt()
  @Min(1)
  @Max(MAX_GOAL_COUNT)
  goalCount!: number;

  @ApiProperty({ type: ActivityTemplateDto, description: 'Blueprint of the activity created for every participant' })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => ActivityTemplateDto)
  activityTemplate!: ActivityTemplateDto;

  @ApiPropertyOptional({ example: '#3B82F6', nullable: true })
  @IsOptional()
  @Matches(COVER_COLOR_RE, { message: 'coverColor must be a #RRGGBB colour' })
  coverColor?: string | null;

  @ApiPropertyOptional({ default: true, description: 'Join the challenge as its creator (creates the creator\'s own activity)' })
  @IsOptional()
  @IsBoolean()
  autoJoin?: boolean;
}

export class InviteMembersDto {
  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: 20, description: 'Ids of tenant members to invite' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  inviteeIds!: string[];

  @ApiPropertyOptional({ example: 'Join me!', maxLength: 280, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(280)
  message?: string | null;
}

export class ListChallengesQuery {
  @ApiPropertyOptional({ enum: CHALLENGE_SCOPES, default: 'all', description: 'all = everything visible to me, discover = public challenges I can still join, joined, invited = pending invites' })
  @IsOptional()
  @IsIn(CHALLENGE_SCOPES)
  scope?: ChallengeScope;
}

export class FeedQuery {
  @ApiPropertyOptional({ default: 30, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class ListInvitesQuery {
  @ApiPropertyOptional({ enum: [...INVITE_STATUSES, 'all'], default: 'PENDING' })
  @IsOptional()
  @IsIn([...INVITE_STATUSES, 'all'])
  status?: InviteStatus | 'all';
}

// ---- responses ------------------------------------------------------------------------------

export class ActivityTemplateResponse implements ActivityTemplate {
  @ApiProperty({ example: '10K Steps' }) name!: string;
  @ApiProperty({ enum: ACTIVITY_CATEGORIES }) category!: ActivityCategory;
  @ApiProperty({ enum: FREQUENCIES }) frequency!: Frequency;
  @ApiProperty({ type: [Number], example: [0, 1, 2, 3, 4, 5, 6] }) daysOfWeek!: number[];
  @ApiProperty({ example: '07:00' }) preferredTime!: string;
  @ApiProperty({ type: Number, nullable: true, example: 10000 }) targetValue!: number | null;
  @ApiProperty({ type: String, nullable: true, example: 'steps' }) targetUnit!: string | null;
}

export class ChallengeResponse implements ChallengeDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) tenantId!: string;
  @ApiProperty({ format: 'uuid' }) ownerId!: string;
  @ApiProperty({ example: 'Mei Tanaka' }) ownerName!: string;
  @ApiProperty({ example: '30 Day Steps' }) title!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty({ enum: CHALLENGE_VISIBILITIES }) visibility!: ChallengeVisibility;
  @ApiProperty({ enum: ACTIVITY_CATEGORIES }) category!: ActivityCategory;
  @ApiProperty({ example: '2026-12-01' }) startDate!: string;
  @ApiProperty({ example: '2026-12-30' }) endDate!: string;
  @ApiProperty({ example: 25 }) goalCount!: number;
  @ApiProperty({ type: ActivityTemplateResponse }) activityTemplate!: ActivityTemplateResponse;
  @ApiProperty({ type: String, nullable: true, example: '#3B82F6' }) coverColor!: string | null;
  @ApiProperty({ enum: ['UPCOMING', 'ACTIVE', 'ENDED'], description: 'Derived from startDate / endDate (UTC)' }) status!: ChallengeStatus;
  @ApiProperty({ example: 12, description: 'Active participants' }) participantCount!: number;
  @ApiProperty({ description: 'The caller is an active participant' }) joined!: boolean;
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "The caller's own activity for this challenge" }) myActivityId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: "The caller's pending invite, if any" }) pendingInviteId!: string | null;
  @ApiProperty() createdAt!: string;
}

export class ChallengeParticipantResponse implements ChallengeParticipantDto {
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({ example: 'Mei Tanaka' }) displayName!: string;
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiProperty() joinedAt!: string;
  @ApiProperty({ enum: ['ACTIVE', 'LEFT'] }) status!: ParticipantStatus;
}

export class ChallengeDetailResponse extends ChallengeResponse implements ChallengeDetailDto {
  @ApiProperty({ type: [ChallengeParticipantResponse], description: 'Active participants, oldest first' })
  participants!: ChallengeParticipantResponse[];
}

export class ChallengeInviteResponse implements ChallengeInviteDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) challengeId!: string;
  @ApiProperty({ example: '30 Day Steps' }) challengeTitle!: string;
  @ApiProperty({ format: 'uuid' }) inviterId!: string;
  @ApiProperty({ example: 'Mei Tanaka' }) inviterName!: string;
  @ApiProperty({ format: 'uuid' }) inviteeId!: string;
  @ApiProperty({ example: 'Alex Rivera' }) inviteeName!: string;
  @ApiProperty({ enum: INVITE_STATUSES }) status!: InviteStatus;
  @ApiProperty({ type: String, nullable: true }) message!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: String, nullable: true }) respondedAt!: string | null;
}

export class FeedItemResponse implements FeedItemDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) challengeId!: string;
  @ApiProperty({ example: '30 Day Steps' }) challengeTitle!: string;
  @ApiProperty({ format: 'uuid' }) userId!: string;
  @ApiProperty({ example: 'Mei Tanaka' }) displayName!: string;
  @ApiProperty({ enum: FEED_ITEM_TYPES }) type!: FeedItemType;
  @ApiProperty({ example: 'Mei checked in: 10K Steps' }) message!: string;
  @ApiProperty() createdAt!: string;
}
