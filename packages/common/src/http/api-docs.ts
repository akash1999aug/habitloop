import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, ApiResponse } from '@nestjs/swagger';

/** Uniform error body (documented once, referenced by every endpoint). */
export class ApiErrorDto {
  @ApiProperty({ example: 400 }) statusCode!: number;
  @ApiProperty({ example: 'Bad Request' }) error!: string;
  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    example: ['name must be a string'],
  })
  message!: string | string[];
  @ApiPropertyOptional({ example: '5f0c1d9e-6c0a-4c4e-9a0b-0f6b9f3b2a11' }) requestId?: string;
  @ApiPropertyOptional({ example: '/api/activities' }) path?: string;
  @ApiProperty({ example: '2026-11-29T07:30:00.000Z' }) timestamp!: string;
}

/** Adds the standard 400/401/403/404 error responses to an endpoint's OpenAPI description. */
export function ApiStandardErrors(...extra: number[]): MethodDecorator & ClassDecorator {
  const codes = new Set([400, 401, 403, 404, ...extra]);
  const descriptions: Record<number, string> = {
    400: 'Validation failed',
    401: 'Missing or invalid credentials',
    403: 'Not allowed',
    404: 'Not found',
    409: 'Conflict',
    422: 'Unprocessable',
    429: 'Too many requests',
    502: 'Upstream service failed',
  };
  return applyDecorators(
    ...[...codes].map((status) => ApiResponse({ status, description: descriptions[status] ?? 'Error', type: ApiErrorDto })),
  );
}
