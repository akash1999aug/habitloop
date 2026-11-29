import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { ApiStandardErrors, CurrentUser, InternalOnly, type AuthUser } from '@habitloop/common';
import type { ActivityDto, ActivityLogDto } from '@habitloop/contracts';
import { ActivitiesService } from './activities/activities.service.js';
import {
  ActivityLogResponse,
  ActivityResponse,
  BatchLogDto,
  BatchLogResponse,
  CreateActivityDto,
  ListActivitiesQuery,
  LogActivityDto,
  LogsRangeQuery,
  RecentLogsQuery,
  UpdateActivityDto,
  UpdateScheduleDto,
} from './dto/activity.dto.js';

const uuid = new ParseUUIDPipe();

@ApiTags('activities')
@ApiBearerAuth('bearer')
@Controller('activities')
export class ActivitiesController {
  constructor(private readonly activities: ActivitiesService) {}

  @Post()
  @ApiOperation({ summary: 'Create an activity (habit) with its schedule rule', description: 'Emits ActivityCreated.' })
  @ApiCreatedResponse({ type: ActivityResponse })
  @ApiStandardErrors(409)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateActivityDto): Promise<ActivityDto> {
    return this.activities.create(user, dto);
  }

  @Get()
  @ApiOperation({ summary: "List my activities with today's status" })
  @ApiOkResponse({ type: [ActivityResponse] })
  @ApiStandardErrors()
  list(@CurrentUser() user: AuthUser, @Query() query: ListActivitiesQuery): Promise<ActivityDto[]> {
    return this.activities.list(user, query.status);
  }

  @Get('today')
  @ApiOperation({ summary: "Today's agenda: ACTIVE activities scheduled today, ordered by preferred time" })
  @ApiOkResponse({ type: [ActivityResponse] })
  @ApiStandardErrors()
  today(@CurrentUser() user: AuthUser): Promise<ActivityDto[]> {
    return this.activities.today(user);
  }

  @Get('logs/recent')
  @ApiOperation({ summary: 'My most recently recorded occurrences across all activities' })
  @ApiOkResponse({ type: [ActivityLogResponse] })
  @ApiStandardErrors()
  recent(@CurrentUser() user: AuthUser, @Query() query: RecentLogsQuery): Promise<ActivityLogDto[]> {
    return this.activities.recentLogs(user, query.limit ?? 20);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one of my activities' })
  @ApiOkResponse({ type: ActivityResponse })
  @ApiStandardErrors()
  get(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string): Promise<ActivityDto> {
    return this.activities.get(user, id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update an activity (details, pause/resume, schedule)',
    description: 'Emits ActivityUpdated and, when the schedule changes, ActivityScheduleChanged (reason USER).',
  })
  @ApiOkResponse({ type: ActivityResponse })
  @ApiStandardErrors(409)
  update(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string, @Body() dto: UpdateActivityDto): Promise<ActivityDto> {
    return this.activities.update(user, id, dto);
  }

  @Put(':id/schedule')
  @ApiOperation({
    summary: 'Change the schedule rule (partial update)',
    description: 'Used by the Recommendation Service when a recommendation is accepted (reason RECOMMENDATION). Emits ActivityScheduleChanged.',
  })
  @ApiOkResponse({ type: ActivityResponse })
  @ApiStandardErrors(409)
  schedule(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string, @Body() dto: UpdateScheduleDto): Promise<ActivityDto> {
    return this.activities.updateSchedule(user, id, dto);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark the whole activity as COMPLETED (goal achieved)', description: 'Emits ActivityCompleted.' })
  @ApiOkResponse({ type: ActivityResponse })
  @ApiStandardErrors(409)
  complete(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string): Promise<ActivityDto> {
    return this.activities.complete(user, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Archive an activity', description: 'Emits ActivityArchived.' })
  @ApiNoContentResponse()
  @ApiStandardErrors()
  async archive(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string): Promise<void> {
    await this.activities.archive(user, id);
  }

  @Post(':id/logs')
  @ApiOperation({
    summary: 'Record an occurrence as DONE or MISSED (today or a past day)',
    description: 'One outcome per local day; re-logging the same day overwrites it. Emits ActivityLogged.',
  })
  @ApiCreatedResponse({ type: ActivityLogResponse })
  @ApiStandardErrors(409)
  log(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string, @Body() dto: LogActivityDto): Promise<ActivityLogDto> {
    return this.activities.log(user, id, dto);
  }

  @Post(':id/logs/batch')
  @ApiOperation({ summary: 'Import up to 100 occurrences at once (history import / demo backfill)', description: 'Emits one ActivityLogged per entry.' })
  @ApiCreatedResponse({ type: BatchLogResponse })
  @ApiStandardErrors(409)
  logBatch(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string, @Body() dto: BatchLogDto): Promise<{ imported: number; logs: ActivityLogDto[] }> {
    return this.activities.logBatch(user, id, dto);
  }

  @Get(':id/logs')
  @ApiOperation({ summary: 'Occurrence history of an activity (newest first)' })
  @ApiOkResponse({ type: [ActivityLogResponse] })
  @ApiStandardErrors()
  logs(@CurrentUser() user: AuthUser, @Param('id', uuid) id: string, @Query() query: LogsRangeQuery): Promise<ActivityLogDto[]> {
    return this.activities.listLogs(user, id, query);
  }
}

@ApiTags('internal')
@ApiSecurity('internal')
@InternalOnly()
@Controller('internal/tenants/:tenantId')
export class InternalActivitiesController {
  constructor(private readonly activities: ActivitiesService) {}

  @Get('activities/:id')
  @ApiOperation({ summary: '[internal] Get an activity (used by the Recommendation Service)' })
  @ApiOkResponse({ type: ActivityResponse })
  get(@Param('tenantId', uuid) tenantId: string, @Param('id', uuid) id: string): Promise<ActivityDto> {
    return this.activities.internalGet(tenantId, id);
  }

  @Get('users/:userId/activities')
  @ApiOperation({ summary: "[internal] List a user's activities" })
  @ApiOkResponse({ type: [ActivityResponse] })
  list(@Param('tenantId', uuid) tenantId: string, @Param('userId', uuid) userId: string, @Query() query: ListActivitiesQuery): Promise<ActivityDto[]> {
    return this.activities.internalListForUser(tenantId, userId, query.status);
  }
}
