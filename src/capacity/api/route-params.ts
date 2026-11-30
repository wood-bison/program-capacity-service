import { Param } from '@nestjs/common';
import {
  invoiceIdSchema,
  programIdSchema,
} from '../../common/validation/schemas.js';

export const ProgramIdParam = (): ParameterDecorator =>
  Param('programId', { schema: programIdSchema });

export const InvoiceIdParam = (): ParameterDecorator =>
  Param('invoiceId', { schema: invoiceIdSchema });
