import { z } from 'zod';

export const MAX_PROGRAM_ID_LENGTH = 64;
export const MAX_INVOICE_ID_LENGTH = 128;
export const MAX_RELEASE_ID_LENGTH = 128;
export const MAX_AMOUNT_LENGTH = 32;

const AMOUNT_AND_CURRENCY_TOGETHER_MESSAGE =
  'amount and currency must be sent together (omit both for a full release)';

export const identifierSchema = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    .regex(
      /^[A-Za-z0-9._:-]+$/,
      'only letters, digits and . _ : - are allowed',
    );

export const programIdSchema = identifierSchema(MAX_PROGRAM_ID_LENGTH);
export const invoiceIdSchema = identifierSchema(MAX_INVOICE_ID_LENGTH);
export const releaseIdSchema = identifierSchema(MAX_RELEASE_ID_LENGTH);

export const amountSchema = z
  .string()
  .max(MAX_AMOUNT_LENGTH)
  .meta({ example: '1250.10' });

export const currencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/, 'ISO 4217 code expected')
  .meta({ example: 'EUR' });

export const moneySchema = z.strictObject({
  amount: amountSchema,
  currency: currencySchema,
});
export type MoneyInput = z.infer<typeof moneySchema>;

export const optionalMoneyFields = {
  amount: amountSchema.optional(),
  currency: currencySchema.optional(),
};

interface OptionalMoneyFields {
  amount?: string;
  currency?: string;
}

const isAmountPaired = (value: OptionalMoneyFields): boolean =>
  (value.amount === undefined) === (value.currency === undefined);

const AMOUNT_PAIRED_ISSUE = {
  message: AMOUNT_AND_CURRENCY_TOGETHER_MESSAGE,
  path: ['amount'],
};

function toRequestedMoney<Value extends OptionalMoneyFields>(
  value: Value,
): Omit<Value, 'amount' | 'currency'> & { requested?: MoneyInput } {
  const { amount, currency, ...rest } = value;
  return {
    ...rest,
    requested:
      amount === undefined || currency === undefined
        ? undefined
        : { amount, currency },
  };
}

export function withRequestedMoney<Value extends OptionalMoneyFields>(
  schema: z.ZodType<Value>,
) {
  return schema
    .refine(isAmountPaired, AMOUNT_PAIRED_ISSUE)
    .transform(toRequestedMoney);
}
