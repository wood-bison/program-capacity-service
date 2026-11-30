import type { ApiBody } from '@nestjs/swagger';
import { z } from 'zod';

type ApiBodyOptions = Parameters<typeof ApiBody>[0];
type OpenApiSchema = NonNullable<
  Extract<ApiBodyOptions, { schema: unknown }>['schema']
>;

export function openApiSchema(schema: z.ZodType): OpenApiSchema {
  const { $schema: _ignored, ...json } = z.toJSONSchema(schema, {
    io: 'input',
  }) as Record<string, unknown>;
  return json as OpenApiSchema;
}
