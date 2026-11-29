import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  registerDecorator,
  type ValidationOptions,
} from 'class-validator';
import { FREQUENCIES, type Frequency, isValidTimeZone } from '@habitloop/contracts';

/** Validates an IANA time zone name such as `Asia/Kolkata`. */
export function IsIanaTimeZone(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyName: string | symbol) => {
    registerDecorator({
      name: 'isIanaTimeZone',
      target: target.constructor,
      propertyName: propertyName as string,
      options: { message: `${String(propertyName)} must be a valid IANA time zone (e.g. Asia/Kolkata)`, ...options },
      validator: { validate: (value: unknown) => typeof value === 'string' && isValidTimeZone(value) },
    });
  };
}

export const TIME_HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export class ScheduleDto {
  @ApiProperty({ enum: FREQUENCIES, example: 'DAILY', description: 'DAILY = every day, WEEKLY = only on daysOfWeek' })
  @IsIn(FREQUENCIES)
  frequency!: Frequency;

  @ApiPropertyOptional({
    type: [Number],
    example: [1, 3, 5],
    description: '0 = Sunday .. 6 = Saturday. Required for WEEKLY, ignored for DAILY.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek?: number[];

  @ApiProperty({ example: '06:30', description: 'Preferred local time (24h HH:mm)' })
  @Matches(TIME_HHMM, { message: 'preferredTime must be HH:mm (24h)' })
  preferredTime!: string;

  @ApiPropertyOptional({ example: 'Asia/Kolkata', description: "IANA time zone; defaults to the user's profile time zone" })
  @IsOptional()
  @IsIanaTimeZone()
  timezone?: string;

  @ApiPropertyOptional({ example: 30, minimum: 1, maximum: 1440 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  durationMinutes?: number;
}
