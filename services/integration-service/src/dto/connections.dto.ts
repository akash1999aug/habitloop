import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ConnectionStatus,
  PARTNER_PROVIDERS,
  PartnerEventStatus,
  type ConnectionDto,
  type MetricMapping,
  type PartnerEventDto,
  type PartnerMetric,
  type PartnerProvider,
  type ProviderId,
  type WebhookAckDto,
} from '@habitloop/contracts';

const PROVIDER_IDS: ProviderId[] = PARTNER_PROVIDERS.map((p) => p.id);
const CONNECTION_STATUS_VALUES = Object.values(ConnectionStatus);
const PARTNER_EVENT_STATUS_VALUES = Object.values(PartnerEventStatus);

export const MAX_MAPPINGS = 5;
export const MAX_METRIC_VALUE = 1_000_000;

// ---- requests ----------------------------------------------------------------------------

export class MetricMappingDto implements MetricMapping {
  @ApiProperty({ example: 'steps', description: 'Provider metric key (see GET /providers)' })
  @IsString()
  @Length(1, 40)
  metric!: string;

  @ApiProperty({ format: 'uuid', description: 'One of your ACTIVE activities that this metric should complete' })
  @IsUUID('all')
  activityId!: string;

  @ApiPropertyOptional({ example: 8000, minimum: 0, description: 'Minimum value that counts as DONE (defaults to the provider metric default)' })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(MAX_METRIC_VALUE)
  threshold?: number;
}

export class CreateConnectionDto {
  @ApiProperty({ enum: PROVIDER_IDS, example: 'fitpulse' })
  @IsIn(PROVIDER_IDS)
  provider!: ProviderId;

  @ApiProperty({ type: [MetricMappingDto], minItems: 1, maxItems: MAX_MAPPINGS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_MAPPINGS)
  @ValidateNested({ each: true })
  @Type(() => MetricMappingDto)
  mappings!: MetricMappingDto[];
}

export class UpdateConnectionDto {
  @ApiProperty({ type: [MetricMappingDto], minItems: 1, maxItems: MAX_MAPPINGS, description: 'Replaces the existing mappings' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_MAPPINGS)
  @ValidateNested({ each: true })
  @Type(() => MetricMappingDto)
  mappings!: MetricMappingDto[];
}

export class SimulateEventDto {
  @ApiProperty({ example: 'steps', description: 'A metric of the connection’s provider' })
  @IsString()
  @Length(1, 40)
  metric!: string;

  @ApiProperty({ example: 10432, minimum: 0, maximum: MAX_METRIC_VALUE })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(MAX_METRIC_VALUE)
  value!: number;

  @ApiPropertyOptional({ example: '2026-11-29T07:30:00.000Z', description: 'ISO-8601 instant the measurement happened (default: now)' })
  @IsOptional()
  @IsDateString()
  occurredAt?: string;
}

// ---- responses ---------------------------------------------------------------------------

export class PartnerMetricResponse implements PartnerMetric {
  @ApiProperty({ example: 'steps' }) key!: string;
  @ApiProperty({ example: 'Steps' }) label!: string;
  @ApiProperty({ example: 'count' }) unit!: string;
  @ApiProperty({ example: 8000 }) defaultThreshold!: number;
}

export class ProviderResponse implements PartnerProvider {
  @ApiProperty({ enum: PROVIDER_IDS }) id!: ProviderId;
  @ApiProperty({ example: 'FitPulse Band' }) name!: string;
  @ApiProperty({ enum: ['WEARABLE', 'PARTNER_APP'] }) kind!: 'WEARABLE' | 'PARTNER_APP';
  @ApiProperty() description!: string;
  @ApiProperty({ example: '#ef4444' }) color!: string;
  @ApiProperty({ type: [PartnerMetricResponse] }) metrics!: PartnerMetricResponse[];
}

export class MetricMappingResponse implements MetricMapping {
  @ApiProperty({ example: 'steps' }) metric!: string;
  @ApiProperty({ format: 'uuid' }) activityId!: string;
  @ApiPropertyOptional({ example: 8000 }) threshold?: number;
}

export class ConnectionResponse implements ConnectionDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: PROVIDER_IDS }) provider!: string;
  @ApiProperty({ example: 'FitPulse Band' }) providerName!: string;
  @ApiProperty({ enum: CONNECTION_STATUS_VALUES }) status!: ConnectionDto['status'];
  @ApiProperty({ example: 'fitpulse-k3j9x2ab' }) externalAccountId!: string;
  @ApiProperty({ type: [MetricMappingResponse] }) mappings!: MetricMappingResponse[];
  @ApiProperty({ example: 'Asia/Kolkata', description: 'Time zone used to assign events to local days (your profile time zone)' }) timezone!: string;
  @ApiProperty({
    example: '/api/integrations/webhooks/fitpulse/5f0c1d9e-6c0a-4c4e-9a0b-0f6b9f3b2a11',
    description: 'Public webhook the partner must call, signed with the connection secret',
  })
  webhookPath!: string;
  @ApiProperty({ nullable: true, type: String }) lastEventAt!: string | null;
  @ApiProperty({ example: 12 }) eventCount!: number;
  @ApiProperty() createdAt!: string;
  @ApiPropertyOptional({ description: 'HMAC signing secret. Returned exactly once, when the connection is created - store it now.' })
  webhookSecret?: string;
}

export class PartnerEventResponse implements PartnerEventDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) connectionId!: string;
  @ApiProperty({ enum: PROVIDER_IDS }) provider!: string;
  @ApiProperty({ example: '3b1e5f2c-0a7d-4f55-8c9b-2d1e6a7f9c10', description: 'The partner’s own event id' }) externalEventId!: string;
  @ApiProperty({ enum: PARTNER_EVENT_STATUS_VALUES }) status!: PartnerEventDto['status'];
  @ApiProperty({ type: [String], nullable: true, description: 'Why the event was REJECTED' }) reasons!: string[] | null;
  @ApiProperty({ nullable: true, type: String, example: 'steps 10432 ≥ 8000 ✓ (mapped)' }) summary!: string | null;
  @ApiProperty() receivedAt!: string;
  @ApiProperty({ nullable: true, type: String }) processedAt!: string | null;
}

export class WebhookAckResponse implements WebhookAckDto {
  @ApiProperty({ format: 'uuid', description: 'Id of the stored partner event' }) eventId!: string;
  @ApiProperty({ enum: PARTNER_EVENT_STATUS_VALUES }) status!: WebhookAckDto['status'];
  @ApiProperty({ description: 'true when this event id was already received for the connection (nothing new was emitted)' }) duplicate!: boolean;
}

export class SimulateResponse {
  @ApiProperty({ type: WebhookAckResponse, description: 'What the public webhook answered' }) ack!: WebhookAckResponse;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    example: { id: 'a3f1…', kind: 'activity.summary', metric: 'steps', value: 10432, unit: 'count', recorded_at: '2026-11-29T07:30:00.000Z' },
    description: 'The provider-native payload that was signed and delivered',
  })
  payload!: Record<string, unknown>;
}
