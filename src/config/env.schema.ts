import { z } from 'zod';
import { isKnownCurrency, KNOWN_CURRENCIES } from '../common/money/currency.js';
import {
  DEFAULT_JWT_AUDIENCE,
  DEFAULT_JWT_ISSUER,
  DEFAULT_PORT,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  SERVICE_NAME,
} from './defaults.js';

const commaSeparatedList = z.string().transform((value) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0),
);

const positiveInt = z.coerce.number().int().positive();
const nonNegativeInt = z.coerce.number().int().nonnegative();

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: positiveInt.max(65535).default(DEFAULT_PORT),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
      .default('info'),

    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    DB_POOL_MAX: positiveInt.max(100).default(10),
    RUN_MIGRATIONS: z.stringbool().default(true),
    SEED_DEMO_DATA: z.stringbool().default(false),

    KAFKA_ENABLED: z.stringbool().default(true),
    KAFKA_BROKERS: commaSeparatedList.pipe(z.array(z.string().min(1)).min(1)),
    KAFKA_CLIENT_ID: z.string().min(1).default(SERVICE_NAME),
    KAFKA_GROUP_ID: z.string().min(1).default(SERVICE_NAME),
    KAFKA_TOPIC_TREASURY: z.string().min(1).default('treasury.capacity'),
    KAFKA_TOPIC_EVENTS: z.string().min(1).default('capacity.events'),
    KAFKA_TOPIC_DLQ: z.string().min(1).default('capacity.dlq'),
    KAFKA_PARTITIONS_CONCURRENCY: positiveInt.max(64).default(3),

    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_ISSUER: z.string().min(1).default(DEFAULT_JWT_ISSUER),
    JWT_AUDIENCE: z.string().min(1).default(DEFAULT_JWT_AUDIENCE),

    SUPPORTED_CURRENCIES: commaSeparatedList.pipe(
      z
        .array(
          z.string().refine(isKnownCurrency, {
            message: `unknown currency; known: ${KNOWN_CURRENCIES.join(', ')}`,
          }),
        )
        .min(1),
    ),
    FX_MAX_AGE_SECONDS: positiveInt.default(86_400),
    RECONCILE_GRACE_SECONDS: nonNegativeInt.default(60),

    SHUTDOWN_TIMEOUT_MS: positiveInt.default(DEFAULT_SHUTDOWN_TIMEOUT_MS),
    SHUTDOWN_DRAIN_MS: nonNegativeInt.default(0),
    DB_TX_RETRIES: nonNegativeInt.max(10).default(3),
    OUTBOX_RETENTION_DAYS: positiveInt.default(7),
    PROCESSED_MESSAGES_RETENTION_DAYS: positiveInt.default(14),
  })
  .superRefine(
    (env, ctx) => {
      if (env.SHUTDOWN_DRAIN_MS >= env.SHUTDOWN_TIMEOUT_MS) {
        ctx.addIssue({
          code: 'custom',
          path: ['SHUTDOWN_DRAIN_MS'],
          message: 'must be less than SHUTDOWN_TIMEOUT_MS',
        });
      }
    },
    {
      when: ({ value }) => {
        const env = value as Partial<Record<string, unknown>> | undefined;
        return (
          Number.isInteger(env?.SHUTDOWN_DRAIN_MS) &&
          Number.isInteger(env?.SHUTDOWN_TIMEOUT_MS)
        );
      },
    },
  );

export type Env = z.infer<typeof envSchema>;

export class InvalidEnvironmentError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'InvalidEnvironmentError';
  }
}

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new InvalidEnvironmentError(
      result.error.issues.map(
        (issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
      ),
    );
  }
  return result.data;
}
