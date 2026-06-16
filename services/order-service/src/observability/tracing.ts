// Phase 17c — OpenTelemetry tracing.
//
// This file MUST be `import`ed at the very top of server.ts, before any other
// module that we want auto-instrumented. The auto-instrumentations work by
// monkey-patching the target module's exports when it's `require`d; if express
// or amqplib loads before the SDK starts, the patches never apply and we get
// silent zero spans.
//
// We ship spans over OTLP/HTTP (port 4318) to Tempo, not gRPC, to avoid
// pulling in the grpc-js native binary in alpine. The 4318 protocol is what
// `infra/tempo/tempo.yml` listens on. The exporter batches by default.
//
// Auto-instrumentations cover:
//   - http   → outbound + inbound request spans (the saga's order→user/restaurant calls)
//   - express → one span per matched route (uses req.route.path so cardinality stays bounded)
//   - pg / @prisma/client → query spans
//   - amqplib → publish + consume spans, including `traceparent` header propagation
//
// The traceId we get here is also what the logger surfaces in every JSON line
// (see logger.ts) so Grafana's Loki ↔ Tempo deep-link works without manual glue.
import { NodeSDK } from '@opentelemetry/sdk-node'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node'
import { Resource } from '@opentelemetry/resources'
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions'
import { diag, DiagConsoleLogger, DiagLogLevel } from '@opentelemetry/api'

if (process.env.OTEL_DEBUG === '1') {
  diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.INFO)
}

const SERVICE_NAME = process.env.SERVICE_NAME ?? 'order-service'

// OTEL_EXPORTER_OTLP_ENDPOINT is the standard env var; honour it but default
// to the compose-network Tempo so `docker compose up` works hands-off.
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
      // we already log all incoming requests via Pino + correlation-id middleware;
      // file-system spans would drown the trace UI in noise
      '@opentelemetry/instrumentation-fs': { enabled: false },
      // express layer spans add one per middleware → flame graphs become illegible.
      // keep only the route-level span emitted by the http instrumentation.
      '@opentelemetry/instrumentation-express': { enabled: true },
    }),
  ],
})

// only start when explicitly disabled-off; tests opt out via OTEL_SDK_DISABLED=1
if (process.env.OTEL_SDK_DISABLED !== '1') {
  sdk.start()
}

// flush on shutdown so the last few spans aren't dropped on SIGTERM
async function shutdownTracing(): Promise<void> {
  try {
    await sdk.shutdown()
  } catch {
    /* swallow — we're already exiting */
  }
}

process.on('SIGTERM', shutdownTracing)
process.on('SIGINT', shutdownTracing)
