import { randomUUID } from 'node:crypto';
import {
  ACKS_ALL,
  BASE_PRODUCER_CONFIG,
} from '../messaging/kafka/kafka.factory.js';
import { readArg } from './args.js';
import { cliTopics, createCliKafka } from './cli-env.js';

const baseVersion = Math.floor(Date.now() / 1000);

function buildEnvelope(
  type: string,
  programId: string,
  payload: unknown,
  version?: number,
) {
  return {
    messageId: randomUUID(),
    type,
    programId,
    ...(version === undefined ? {} : { version }),
    occurredAt: new Date().toISOString(),
    payload,
  };
}

const programCreated = buildEnvelope(
  'PROGRAM_UPSERTED',
  'prg-gbp-1',
  { limit: { amount: '2000000.00', currency: 'GBP' }, status: 'ACTIVE' },
  baseVersion,
);
const limitChanged = buildEnvelope(
  'PROGRAM_UPSERTED',
  'prg-gbp-1',
  { limit: { amount: '1500000.00', currency: 'GBP' }, status: 'ACTIVE' },
  baseVersion + 1,
);
const reconciliation = buildEnvelope(
  'PROGRAM_RECONCILIATION',
  'prg-usd-1',
  {
    asOf: new Date().toISOString(),
    limit: { amount: '10000000.00', currency: 'USD' },
    status: 'ACTIVE',
    reservations: [],
  },
  baseVersion,
);

interface SampleRecord {
  key: string;
  value: string;
  label: string;
}

const samples: SampleRecord[] = [
  {
    key: 'prg-gbp-1',
    value: JSON.stringify(programCreated),
    label: 'PROGRAM_UPSERTED v1 (new GBP program)',
  },
  {
    key: 'prg-gbp-1',
    value: JSON.stringify(limitChanged),
    label: 'PROGRAM_UPSERTED v2 (limit 1,500,000.00)',
  },
  {
    key: 'prg-gbp-1',
    value: JSON.stringify(limitChanged),
    label: 'same message again (duplicate, skipped)',
  },
  {
    key: 'prg-gbp-1',
    value: '{"broken": ',
    label: 'broken JSON (goes to the DLQ)',
  },
  {
    key: 'prg-usd-1',
    value: JSON.stringify(reconciliation),
    label: 'PROGRAM_RECONCILIATION prg-usd-1',
  },
];

function repayment(arg: string): SampleRecord {
  const [programId, invoiceId] = arg.split(':');
  if (!programId || !invoiceId) {
    throw new Error('--repay expects <programId>:<invoiceId>');
  }
  return {
    key: programId,
    value: JSON.stringify(
      buildEnvelope('INVOICE_REPAID', programId, {
        invoiceId,
        releaseId: `repay-${randomUUID()}`,
      }),
    ),
    label: `INVOICE_REPAID ${programId}/${invoiceId}`,
  };
}

// With --repay <programId>:<invoiceId> only that repayment is sent.
const repaidInvoice = readArg('repay');
const records =
  repaidInvoice === undefined ? samples : [repayment(repaidInvoice)];

const producer =
  createCliKafka('sample-producer').producer(BASE_PRODUCER_CONFIG);
await producer.connect();
for (const record of records) {
  await producer.send({
    topic: cliTopics.treasury,
    acks: ACKS_ALL,
    messages: [{ key: record.key, value: record.value }],
  });
  process.stdout.write(`sent: ${record.label}\n`);
}
await producer.disconnect();
