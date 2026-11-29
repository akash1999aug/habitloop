import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Query,
  Sse,
  type BeforeApplicationShutdown,
  type MessageEvent,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProduces, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Observable } from 'rxjs';
import { ApiStandardErrors, CurrentUser, InternalOnly, getLogger, type AuthUser } from '@habitloop/common';
import type {
  ActivityStatsDto,
  AnalyticsSummaryDto,
  CohortRowDto,
  LeaderboardEntryDto,
  TrendPointDto,
} from '@habitloop/contracts';
import { CLOCK, type Clock } from '../aggregation/clock.js';
import {
  ActivityStatsResponse,
  AnalyticsStreamEventResponse,
  AnalyticsSummaryResponse,
  CohortRowResponse,
  CohortsQuery,
  LeaderboardEntryResponse,
  TrendPointResponse,
  TrendsQuery,
} from './dto.js';
import { AnalyticsQueryService } from './query.service.js';
import { closeAllStreams, openAnalyticsStream, openStreamsFor, STREAM_SETTINGS, trackStream, type StreamSettings } from './stream.js';

/** A browser tab needs one stream; a few tabs are fine, hundreds per user are not. */
const MAX_STREAMS_PER_USER = Number(process.env.STREAM_MAX_PER_USER ?? 5);

@ApiTags('analytics')
@ApiBearerAuth('bearer')
@Controller('analytics')
export class AnalyticsController implements BeforeApplicationShutdown {
  private readonly logger = getLogger('AnalyticsController');

  constructor(
    private readonly queries: AnalyticsQueryService,
    @Inject(STREAM_SETTINGS) private readonly streamSettings: StreamSettings,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Ends open SSE connections so graceful shutdown is not held up by them. */
  beforeApplicationShutdown(): void {
    closeAllStreams();
  }

  @Get('me/summary')
  @ApiOperation({
    summary: "The caller's analytics summary",
    description:
      'Lifetime totals, today, overall streaks (consecutive local days with at least one DONE) and the stats of every non-archived activity (sorted by name). `version` increases on every change and is what `/stream` watches.',
  })
  @ApiOkResponse({ type: AnalyticsSummaryResponse })
  @ApiStandardErrors()
  summary(@CurrentUser() user: AuthUser): Promise<AnalyticsSummaryDto> {
    return this.queries.summary(user);
  }

  @Get('me/trends')
  @ApiOperation({
    summary: 'Daily done / missed counts for the last N local days',
    description: 'Ends today in the caller\'s time zone; days without logs are filled with zeros.',
  })
  @ApiOkResponse({ type: [TrendPointResponse] })
  @ApiStandardErrors()
  trends(@CurrentUser() user: AuthUser, @Query() query: TrendsQuery): Promise<TrendPointDto[]> {
    return this.queries.trends(user, query.days ?? 30);
  }

  @Get('activities/:activityId')
  @ApiOperation({
    summary: 'Statistics of one of the caller\'s activities',
    description: 'Counts, streaks, hour-of-day / weekday histograms and recent days. 404 when the caller has no such activity.',
  })
  @ApiOkResponse({ type: ActivityStatsResponse })
  @ApiStandardErrors()
  activity(@CurrentUser() user: AuthUser, @Param('activityId', new ParseUUIDPipe()) activityId: string): Promise<ActivityStatsDto> {
    return this.queries.activity(user.tenantId, user.userId, activityId);
  }

  @Get('challenges/:challengeId/leaderboard')
  @ApiOperation({
    summary: 'Challenge leaderboard',
    description:
      'Active participants first, ordered by completed check-ins (desc), current streak (desc) and display name; ranks are 1..n. Only check-ins inside the challenge window count. Private challenges are only visible to their owner and participants (404 otherwise).',
  })
  @ApiOkResponse({ type: [LeaderboardEntryResponse] })
  @ApiStandardErrors()
  leaderboard(@CurrentUser() user: AuthUser, @Param('challengeId', new ParseUUIDPipe()) challengeId: string): Promise<LeaderboardEntryDto[]> {
    return this.queries.leaderboard(user, challengeId);
  }

  @Get('cohorts')
  @ApiOperation({
    summary: 'Retention by signup week',
    description:
      'For each of the last N ISO weeks with signups in the caller\'s tenant (oldest first): cohort size, the share of users with at least one DONE in week 0, 1, 2, ... after signup (only weeks that have started), and the cohort\'s overall completion rate.',
  })
  @ApiOkResponse({ type: [CohortRowResponse] })
  @ApiStandardErrors()
  cohorts(@CurrentUser() user: AuthUser, @Query() query: CohortsQuery): Promise<CohortRowDto[]> {
    return this.queries.cohorts(user, query.weeks ?? 8);
  }

  @Sse('stream')
  @ApiOperation({
    summary: 'Live analytics updates (Server-Sent Events)',
    description:
      'Emits `connected` immediately, then `analytics.updated` (AnalyticsStreamEventDto) whenever the caller\'s summary version increases (polled every STREAM_POLL_MS, default 2 s, per connection - works across many service instances), plus a `heartbeat` event every 15 s. Authenticate with the bearer token.',
  })
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'text/event-stream; `data` of connected / analytics.updated events is an AnalyticsStreamEventDto', type: AnalyticsStreamEventResponse })
  @ApiStandardErrors()
  async stream(@CurrentUser() user: AuthUser): Promise<Observable<MessageEvent>> {
    const key = `${user.tenantId}:${user.userId}`;
    if (openStreamsFor(key) >= MAX_STREAMS_PER_USER) {
      throw new HttpException({ statusCode: 429, error: 'Too Many Requests', message: 'Too many open live-update streams' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    const source = await openAnalyticsStream({
      ...this.streamSettings,
      readHead: () => this.queries.streamHead(user),
      now: () => this.clock.now(),
      onPollError: (err) => this.logger.failure('Stream poll failed', err, { userId: user.userId }),
    });
    return trackStream(key, source);
  }
}

/** Service-to-service endpoints used by recommendation-service (`x-internal-token`, never routed publicly). */
@ApiTags('internal')
@ApiSecurity('internal')
@InternalOnly()
@Controller('internal/tenants/:tenantId/users/:userId/activities')
export class InternalAnalyticsController {
  constructor(private readonly queries: AnalyticsQueryService) {}

  @Get()
  @ApiOperation({ summary: '[internal] Stats of all of a user\'s activities (every lifecycle status, sorted by name)' })
  @ApiOkResponse({ type: [ActivityStatsResponse] })
  @ApiStandardErrors()
  list(
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ): Promise<ActivityStatsDto[]> {
    return this.queries.activities(tenantId, userId);
  }

  @Get(':activityId/stats')
  @ApiOperation({ summary: '[internal] Stats of one activity (404 when unknown)' })
  @ApiOkResponse({ type: ActivityStatsResponse })
  @ApiStandardErrors()
  stats(
    @Param('tenantId', new ParseUUIDPipe()) tenantId: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Param('activityId', new ParseUUIDPipe()) activityId: string,
  ): Promise<ActivityStatsDto> {
    return this.queries.activity(tenantId, userId, activityId);
  }
}
