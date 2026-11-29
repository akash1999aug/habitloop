import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiStandardErrors, CurrentUser, type AuthUser } from '@habitloop/common';
import type { RecommendationDto } from '@habitloop/contracts';
import {
  AcceptRecommendationResponse,
  DismissRecommendationDto,
  ListRecommendationsQuery,
  RecommendationResponse,
} from './dto/recommendation.dto.js';
import { RecommendationsService, type AcceptResult } from './recommendations/recommendations.service.js';

@ApiTags('recommendations')
@ApiBearerAuth('bearer')
@Controller('recommendations')
export class RecommendationsController {
  constructor(private readonly recommendations: RecommendationsService) {}

  @Get()
  @ApiOperation({
    summary: 'List my recommendations',
    description:
      'Defaults to PENDING (most confident first). `status=all` returns the full history: pending first, then accepted / dismissed / expired by last change.',
  })
  @ApiOkResponse({ type: [RecommendationResponse] })
  @ApiStandardErrors()
  list(@CurrentUser() user: AuthUser, @Query() query: ListRecommendationsQuery): Promise<RecommendationDto[]> {
    return this.recommendations.list(user.tenantId, user.userId, query);
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Regenerate recommendations for all my ACTIVE activities',
    description:
      'Runs the engine over the current analytics of every ACTIVE activity and reconciles the stored recommendations (new ones are created, ' +
      'unchanged ones refreshed, obsolete ones expired). Returns the PENDING recommendations.',
  })
  @ApiOkResponse({ type: [RecommendationResponse] })
  @ApiStandardErrors(502)
  refresh(@CurrentUser() user: AuthUser): Promise<RecommendationDto[]> {
    return this.recommendations.refreshAll(user.tenantId, user.userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one of my recommendations' })
  @ApiOkResponse({ type: RecommendationResponse })
  @ApiStandardErrors()
  get(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<RecommendationDto> {
    return this.recommendations.get(user.tenantId, user.userId, id);
  }

  @Post(':id/accept')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Accept a recommendation and apply it to the activity',
    description:
      'Calls `PUT /api/activities/:id/schedule` on the activity-service with the caller\'s own token (`reason: RECOMMENDATION`), then marks the ' +
      'recommendation ACCEPTED. If the activity-service refuses or is unavailable the recommendation stays PENDING and the upstream status is returned. ' +
      'Other pending recommendations of the activity that no longer fit the new schedule are expired.',
  })
  @ApiOkResponse({ type: AcceptRecommendationResponse })
  @ApiStandardErrors(409, 502)
  accept(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<AcceptResult> {
    return this.recommendations.accept({ tenantId: user.tenantId, userId: user.userId, token: user.token }, id);
  }

  @Post(':id/dismiss')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Dismiss a recommendation',
    description: 'The same suggestion is not proposed again for the cool-down period (default 7 days).',
  })
  @ApiOkResponse({ type: RecommendationResponse })
  @ApiStandardErrors(409)
  dismiss(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: DismissRecommendationDto,
  ): Promise<RecommendationDto> {
    return this.recommendations.dismiss(user.tenantId, user.userId, id, dto.reason);
  }
}
