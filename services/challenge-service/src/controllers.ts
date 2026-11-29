import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiStandardErrors, CurrentUser, type AuthUser } from '@habitloop/common';
import type { ChallengeDetailDto, ChallengeDto, ChallengeInviteDto, FeedItemDto } from '@habitloop/contracts';
import { ChallengesService } from './challenges/challenges.service.js';
import { InvitesService } from './challenges/invites.service.js';
import { ParticipationService } from './challenges/participation.service.js';
import {
  ChallengeDetailResponse,
  ChallengeInviteResponse,
  ChallengeResponse,
  CreateChallengeDto,
  FeedItemResponse,
  FeedQuery,
  InviteMembersDto,
  ListChallengesQuery,
  ListInvitesQuery,
} from './dto/challenges.dto.js';

const DEFAULT_FEED_LIMIT = 30;

/**
 * Invites addressed to the caller.
 * NOTE: registered BEFORE ChallengesController in the module - `/challenges/invites` must win over `/challenges/:id`.
 */
@ApiTags('invites')
@ApiBearerAuth('bearer')
@Controller('challenges/invites')
export class InvitesController {
  constructor(
    private readonly invites: InvitesService,
    private readonly participation: ParticipationService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Invites addressed to me (default: PENDING)' })
  @ApiOkResponse({ type: [ChallengeInviteResponse] })
  @ApiStandardErrors()
  list(@CurrentUser() user: AuthUser, @Query() query: ListInvitesQuery): Promise<ChallengeInviteDto[]> {
    return this.invites.list(user, query.status);
  }

  @Post(':inviteId/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept an invite: creates my activity from the challenge template and joins the challenge' })
  @ApiOkResponse({ type: ChallengeDetailResponse })
  @ApiStandardErrors(409, 502)
  accept(@CurrentUser() user: AuthUser, @Param('inviteId', new ParseUUIDPipe()) inviteId: string): Promise<ChallengeDetailDto> {
    return this.participation.acceptInvite(user, inviteId);
  }

  @Post(':inviteId/decline')
  @HttpCode(200)
  @ApiOperation({ summary: 'Decline an invite' })
  @ApiOkResponse({ type: ChallengeInviteResponse })
  @ApiStandardErrors(409)
  decline(@CurrentUser() user: AuthUser, @Param('inviteId', new ParseUUIDPipe()) inviteId: string): Promise<ChallengeInviteDto> {
    return this.invites.decline(user, inviteId);
  }
}

@ApiTags('challenges')
@ApiBearerAuth('bearer')
@Controller('challenges')
export class ChallengesController {
  constructor(
    private readonly challenges: ChallengesService,
    private readonly participation: ParticipationService,
    private readonly invites: InvitesService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create a challenge (and, unless autoJoin=false, join it as its creator)' })
  @ApiCreatedResponse({ type: ChallengeDetailResponse })
  @ApiStandardErrors(409, 502)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateChallengeDto): Promise<ChallengeDetailDto> {
    return this.challenges.create(user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List challenges visible to me, filtered by scope' })
  @ApiOkResponse({ type: [ChallengeResponse] })
  @ApiStandardErrors()
  list(@CurrentUser() user: AuthUser, @Query() query: ListChallengesQuery): Promise<ChallengeDto[]> {
    return this.challenges.list(user, query.scope);
  }

  @Get('feed')
  @ApiTags('feed')
  @ApiOperation({ summary: 'Community feed: latest events of every challenge visible to me' })
  @ApiOkResponse({ type: [FeedItemResponse] })
  @ApiStandardErrors()
  feed(@CurrentUser() user: AuthUser, @Query() query: FeedQuery): Promise<FeedItemDto[]> {
    return this.challenges.feed(user, query.limit ?? DEFAULT_FEED_LIMIT);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Challenge details with its active participants (PRIVATE challenges are hidden from non-members: 404)' })
  @ApiOkResponse({ type: ChallengeDetailResponse })
  @ApiStandardErrors()
  get(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<ChallengeDetailDto> {
    return this.challenges.get(user, id);
  }

  @Get(':id/feed')
  @ApiTags('feed')
  @ApiOperation({ summary: 'Feed of one challenge' })
  @ApiOkResponse({ type: [FeedItemResponse] })
  @ApiStandardErrors()
  challengeFeed(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: FeedQuery,
  ): Promise<FeedItemDto[]> {
    return this.challenges.challengeFeed(user, id, query.limit ?? DEFAULT_FEED_LIMIT);
  }

  @Post(':id/join')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Join a challenge: creates my activity from the challenge template (PUBLIC, or PRIVATE with a pending invite which is accepted)',
  })
  @ApiOkResponse({ type: ChallengeDetailResponse })
  @ApiStandardErrors(409, 502)
  join(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<ChallengeDetailDto> {
    return this.participation.join(user, id);
  }

  @Post(':id/leave')
  @HttpCode(204)
  @ApiOperation({ summary: 'Leave a challenge: archives my activity and marks me as LEFT' })
  @ApiNoContentResponse({ description: 'Left the challenge' })
  @ApiStandardErrors(409, 502)
  leave(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.participation.leave(user, id);
  }

  @Post(':id/invites')
  @ApiTags('invites')
  @ApiOperation({ summary: 'Invite tenant members (owner or active participant). Already joined / already invited members are skipped.' })
  @ApiCreatedResponse({ type: [ChallengeInviteResponse], description: 'The newly created invites' })
  @ApiStandardErrors(409)
  invite(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: InviteMembersDto,
  ): Promise<ChallengeInviteDto[]> {
    return this.invites.send(user, id, dto);
  }
}
