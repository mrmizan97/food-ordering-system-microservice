// Phase 17c — OpenTelemetry tracing. See notes in order-service/tracing.ts.
import { NodeSDK } from '@opentelemetry/sdk-node'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node'
import { Resource } from '@opentelemetry/resources'
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions'
import { diag, DiagConsoleLogger, DiagLogLevel } from '@opentelemetry/api'

if (process.env.OTEL_DEBUG === '1') {
  diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.INFO)
}

const SERVICE_NAME = process.env.SERVICE_NAME ?? 'notification-service'

const endpoint =
  process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ??
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT ??
  'http://tempo:4318/v1/traces'

const sdk = new NodeSDK({
  resource: new Resource({
    [ATTR_SERVICE_NAME]: SERVICE_NAME,
    [ATTR_SERVICE_VERSION]: process.env.SERVICE_VERSION ?? '0.1.0',
  }),
  traceExporter: new OTLPTraceExporter({ url: endpoint }),
  instrumentations: [
    getNodeAutoInstrumentations({
      '@opentelemetry/instrumentation-fs': { enabled: false },
      '@opentelemetry/instrumentation-express': { enabled: true },
    }),
  ],
})

if (process.env.OTEL_SDK_DISABLED !== '1') {
  sdk.start()
}

async function shutdownTracing(): Promise<void> {
  try {
    await sdk.shutdown()
  } catch {
    /* swallow — we're already exiting */
  }
}

process.on('SIGTERM', shutdownTracing)
process.on('SIGINT', shutdownTracing)
