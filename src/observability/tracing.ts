import { register } from 'node:module';
import type { NodeSDK } from '@opentelemetry/sdk-node';
import { SERVICE_NAME } from '../config/defaults.js';

const ESM_INSTRUMENTATION_HOOK = '@opentelemetry/instrumentation/hook.mjs';

let sdk: NodeSDK | undefined;

export async function shutdownTracing(): Promise<void> {
  await sdk?.shutdown();
}

function isTracingConfigured(env: NodeJS.ProcessEnv): boolean {
  const exporter = env.OTEL_TRACES_EXPORTER?.trim();
  if (exporter === 'none' || env.OTEL_SDK_DISABLED === 'true') return false;
  return [
    exporter,
    env.OTEL_EXPORTER_OTLP_ENDPOINT,
    env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
  ].some(isNotBlank);
}

function isNotBlank(value: string | undefined): boolean {
  return (value ?? '').trim() !== '';
}

async function startTracing(): Promise<NodeSDK> {
  register(ESM_INSTRUMENTATION_HOOK, import.meta.url);
  const [
    { NodeSDK },
    { HttpInstrumentation },
    { ExpressInstrumentation },
    { NestInstrumentation },
    { PgInstrumentation },
    { KafkaJsInstrumentation },
    { PinoInstrumentation },
  ] = await Promise.all([
    import('@opentelemetry/sdk-node'),
    import('@opentelemetry/instrumentation-http'),
    import('@opentelemetry/instrumentation-express'),
    import('@opentelemetry/instrumentation-nestjs-core'),
    import('@opentelemetry/instrumentation-pg'),
    import('@opentelemetry/instrumentation-kafkajs'),
    import('@opentelemetry/instrumentation-pino'),
  ]);
  const tracing = new NodeSDK({
    serviceName: process.env.OTEL_SERVICE_NAME ?? SERVICE_NAME,
    metricReaders: [],
    logRecordProcessors: [],
    instrumentations: [
      new HttpInstrumentation(),
      new ExpressInstrumentation(),
      new NestInstrumentation(),
      new PgInstrumentation(),
      new KafkaJsInstrumentation(),
      new PinoInstrumentation({ disableLogSending: true }),
    ],
  });
  tracing.start();
  return tracing;
}

if (isTracingConfigured(process.env)) sdk = await startTracing();
