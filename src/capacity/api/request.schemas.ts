import { z } from 'zod';
import {
  amountSchema,
  currencySchema,
  invoiceIdSchema,
  optionalMoneyFields,
  releaseIdSchema,
  withRequestedMoney,
} from '../../common/validation/schemas.js';

export const reserveBodySchema = z.strictObject({
  invoiceId: invoiceIdSchema.meta({ example: 'inv-1001' }),
  amount: amountSchema,
  currency: currencySchema,
});
export type ReserveBody = z.infer<typeof reserveBodySchema>;

export const releaseBodySchema = withRequestedMoney(
  z.strictObject({
    releaseId: releaseIdSchema.meta({ example: 'rel-2026-11-26-001' }),
    ...optionalMoneyFields,
  }),
);
export type ReleaseBody = z.output<typeof releaseBodySchema>;
