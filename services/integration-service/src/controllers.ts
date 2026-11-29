import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  type RawBodyRequest,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { ApiErrorDto, ApiStandardErrors, CurrentUser, Public, type AuthUser } from '@habitloop/common';
import {
  PARTNER_PROVIDERS,
  WEBHOOK_HEADERS,
  WEBHOOK_TOLERANCE_SECONDS,
  type ConnectionDto,
  type PartnerEventDto,
  type PartnerProvider,
} from '@habitloop/contracts';
import { ConnectionsService, type SimulationResult } from './connections/connections.service.js';
import {
  ConnectionResponse,
  CreateConnectionDto,
  PartnerEventResponse,
  ProviderResponse,
  SimulateEventDto,
  SimulateResponse,
  UpdateConnectionDto,
  WebhookAckResponse,
} from './dto/connections.dto.js';
import { DEFAULT_EVENTS_LIMIT, ListEventsQuery } from './dto/events.dto.js';
import { EventsService } from './events/events.service.js';
import { WebhooksService } from './webhooks/webhooks.service.js';

const PROVIDER_IDS = PARTNER_PROVIDERS.map((p) => p.id);

@ApiTags('providers')
@ApiBearerAuth('bearer')
@Controller('integrations/providers')
export class ProvidersController {
  @Get()
  @ApiOperation({ summary: 'Catalogue of supported partner apps / wearables and the metrics each can report' })
  @ApiOkResponse({ type: [ProviderResponse] })
  @ApiStandardErrors()
  list(): readonly PartnerProvider[] {
    return PARTNER_PROVIDERS;
  }
}

@ApiTags('connections')
@ApiBearerAuth('bearer')
@Controller('integrations/connections')
export class ConnectionsController {
  constructor(private readonly connections: ConnectionsService) {}

  @Get()
  @ApiOperation({ summary: 'My connected partner apps / wearables' })
  @ApiOkResponse({ type: [ConnectionResponse] })
  @ApiStandardErrors()
  list(@CurrentUser() user: AuthUser): Promise<ConnectionDto[]> {
    return this.connections.list(user);
  }

  @Post()
  @ApiOperation({
    summary: 'Connect a partner (simulated OAuth) and map its metrics to my activities',
    description:
      'Each mapped activity is verified through the activity-service with the caller’s token and must be ACTIVE. ' +
      'The response contains the webhook signing secret **once** - it cannot be retrieved again. Emits `IntegrationConnected`.',
  })
  @ApiCreatedResponse({ type: ConnectionResponse })
  @ApiStandardErrors(409)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateConnectionDto): Promise<ConnectionDto> {
    return this.connections.create(user, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Replace the metric → activity mappings of a connection' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: ConnectionResponse })
  @ApiStandardErrors(409)
  update(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateConnectionDto): Promise<ConnectionDto> {
    return this.connections.updateMappings(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Disconnect a partner (idempotent; later webhook calls answer 409). Emits IntegrationDisconnected.' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiNoContentResponse({ description: 'Disconnected' })
  @ApiStandardErrors()
  async disconnect(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.connections.disconnect(user, id);
  }

  @Post(':id/simulate')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Device simulator: send a signed, provider-native event through the real public webhook',
    description:
      'Builds the provider’s native payload for `metric`/`value`, signs it with the connection secret and POSTs it over HTTP to ' +
      '`/api/integrations/webhooks/{provider}/{connectionId}`, so the full verification path runs. ' +
      'Values outside the processor’s sanity rules (e.g. a future `occurredAt`) end up REJECTED, which is useful for demos.',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: SimulateResponse })
  @ApiStandardErrors(409, 502)
  simulate(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SimulateEventDto): Promise<SimulationResult> {
    return this.connections.simulate(user, id, dto);
  }
}

@ApiTags('webhooks')
@Controller('integrations/webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Public()
  @Post(':provider/:connectionId')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Partner webhook (public, authenticated by HMAC signature)',
    description:
      'The raw JSON body is signed with the connection secret: `x-habitloop-signature = sha256=<hex HMAC-SHA256(secret, "<timestamp>.<rawBody>")>`. ' +
      `\`x-habitloop-timestamp\` is the unix time in seconds and must be within ±${WEBHOOK_TOLERANCE_SECONDS} s of the server clock. ` +
      'A new event answers **202**; a replay of an event id already received for the connection answers **200** with `duplicate: true` and emits nothing. ' +
      'Accepted events are staged for the partner-event-processor (`PartnerEventReceived`).',
  })
  @ApiParam({ name: 'provider', enum: PROVIDER_IDS, description: 'Provider id of the connection' })
  @ApiParam({ name: 'connectionId', format: 'uuid' })
  @ApiHeader({ name: WEBHOOK_HEADERS.timestamp, required: true, description: 'Unix timestamp in seconds', example: '1795937400' })
  @ApiHeader({
    name: WEBHOOK_HEADERS.signature,
    required: true,
    description: 'sha256=<hex HMAC-SHA256(secret, "<timestamp>.<rawBody>")>',
    example: 'sha256=3f5c…e1',
  })
  @ApiBody({
    description: 'Provider-native JSON payload (max 64 KB)',
    schema: { type: 'object', additionalProperties: true, example: { id: 'evt-123', kind: 'activity.summary', metric: 'steps', value: 10432, unit: 'count', recorded_at: '2026-11-29T07:30:00Z' } },
  })
  @ApiAcceptedResponse({ type: WebhookAckResponse, description: 'Event accepted' })
  @ApiOkResponse({ type: WebhookAckResponse, description: 'Duplicate delivery (`duplicate: true`) - nothing new was emitted' })
  @ApiResponse({ status: 400, description: 'Body is not a JSON object', type: ApiErrorDto })
  @ApiResponse({ status: 401, description: 'Missing/invalid signature or timestamp outside the tolerance window', type: ApiErrorDto })
  @ApiResponse({ status: 404, description: 'Unknown provider or connection (or provider mismatch)', type: ApiErrorDto })
  @ApiResponse({ status: 409, description: 'Connection has been disconnected', type: ApiErrorDto })
  @ApiResponse({ status: 413, description: 'Body larger than 64 KB', type: ApiErrorDto })
  async receive(
    @Param('provider') provider: string,
    @Param('connectionId', new ParseUUIDPipe()) connectionId: string,
    @Headers(WEBHOOK_HEADERS.timestamp) timestampHeader: string | undefined,
    @Headers(WEBHOOK_HEADERS.signature) signatureHeader: string | undefined,
    @Req() req: RawBodyRequest<Request>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { ack, duplicate } = await this.webhooks.ingest({
      provider,
      connectionId,
      rawBody: req.rawBody,
      body: req.body,
      timestampHeader,
      signatureHeader,
      clientIp: req.ip,
    });
    if (duplicate) res.status(200);
    return ack;
  }
}

@ApiTags('events')
@ApiBearerAuth('bearer')
@Controller('integrations/events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  @ApiOperation({ summary: 'My recent partner events with their processing outcome (newest first)' })
  @ApiOkResponse({ type: [PartnerEventResponse] })
  @ApiStandardErrors()
  list(@CurrentUser() user: AuthUser, @Query() query: ListEventsQuery): Promise<PartnerEventDto[]> {
    return this.events.list(user, query.limit ?? DEFAULT_EVENTS_LIMIT, query.connectionId);
  }
}
