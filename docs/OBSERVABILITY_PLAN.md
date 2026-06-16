# Observability + Code De-dup — Implementation Plan

> Status: **A + B + C all landed** as Phases 17a / 17b / 17c respectively. D and E remain — D (`packages/shared` de-dup) is the next natural cleanup pass; E (DLQ / reliability hardening) folds into the queued Phase 20.

This document plans the "production-grade logging" question raised after [docs/ARCHITECTURE.md §9 Phase 5](ARCHITECTURE.md#9-build-roadmap) — *"central logs = `docker compose logs -f`, promotable to Loki/ELK"*. It picks the **promotable** road and writes down concretely how.

It also addresses the parallel "remove code duplication" ask, because the de-dup makes the logging work much cheaper to implement (write the logger once, every service imports it).

---

## 1. What "production-grade" actually means here

Five operational concerns, in roughly decreasing order of "felt pain" when you don't have them:

| # | Concern | Today | Production answer |
|---|---|---|---|
| 1 | **Find one request across services** | `docker compose logs \| grep <id>` (works since the correlation-id commit) | Log search UI with full-text + label filters: `{service="order-service", requestId="..."}` |
| 2 | **Know latency and error rate** | nothing — read logs by hand | Time-series metrics + dashboards: p50/p95/p99 per endpoint, error % per service |
| 3 | **See the request *visually*** | nothing | Distributed tracing: flame graph showing `gateway → order → user / restaurant → publish → consume → CONFIRMED` with each span's duration |
| 4 | **Get paged when something breaks** | nothing | Alerting on metrics (error rate > 1%, p95 > 500ms, queue depth, etc.) |
| 5 | **Survive load (millions of users)** | single-instance services | Horizontal scaling, health probes, rate limits, DLQ, outbox |

Everything below is one or more of these.

---

## 2. The five scope branches

Same table from the conversation, kept here for reference.

| Scope | What you get | Effort |
|---|---|---|
| **A. Loki + Grafana + structured logs** | Real production-style log search UI, no more `grep`. Self-hosted, free. | Small — 1 docker-compose addition, 1 logger lib, ~60 lines per service |
| **B. + Prometheus metrics** | RED dashboard (Requests/Errors/Duration), latency over time | Medium |
| **C. + OpenTelemetry tracing** | Flame graphs across services, the gold standard | Large |
| **D. Code de-dup (`packages/shared`)** | Delete ~5× duplicated files, one source of truth | Medium — workspace refactor |
| **E. RabbitMQ DLQ + outbox** | "Millions of users" reliability hardening | Medium |

**Recommended first session: A + D together.**
Reasoning: A is the answer to "where do I see all the logs", and D makes A trivial because the logger lives in `packages/shared` instead of being copy-pasted into 5 services. They share the same plumbing — the workspace refactor *enables* the logging work to stay clean.

---

## 3. Scope A — Loki + Grafana + structured logs (the central log search UI)

### 3.1 Stack choice and why

The de-facto "lightweight self-hosted log stack" used by lots of real teams:

| Tool | Role | Footprint |
|---|---|---|
| **Pino** | Structured JSON logger inside each service. Replaces `console.log`. | ~30KB, one of the fastest Node loggers |
| **Promtail** | Sidecar that tails Docker container stdout/stderr and ships to Loki | ~30MB RAM |
| **Loki** | Log store — Prometheus-style label index over compressed log blobs | ~150MB RAM at idle |
| **Grafana** | UI for querying Loki (and later Prometheus + Tempo) | ~80MB RAM |

Total: ~300MB extra RAM, runs on a laptop. No paid SaaS. Why Loki and not ELK:

- ELK indexes every field of every log — fast search, but RAM and disk hungry.
- Loki only indexes a small set of **labels** (`service`, `level`, `requestId`); the log body is grep'd at query time. Much cheaper, scales to "I just want to find one request" perfectly. The trade-off is bad at "show me every log that mentions the word `pizza`" — fine for this project's needs.

### 3.2 Structured log format

Every service emits one JSON object per line:

```json
{
  "ts": "2026-06-14T08:25:18.135Z",
  "level": "info",
  "service": "order-service",
  "requestId": "saga-test-1781428538",
  "msg": "POST /orders",
  "method": "POST",
  "path": "/orders",
  "status": 201,
  "durationMs": 1172
}
```

The `service` field comes from `process.env.SERVICE_NAME` (already set per container). `requestId` comes from the existing AsyncLocalStorage that the new logger reads (see §3.5). The shape mirrors what Loki indexes (`service`, `level`, `requestId`) plus a human-readable `msg` and structured fields.

### 3.3 Docker compose additions

Three new services:

```yaml
loki:
  image: grafana/loki:3.0.0
  ports: ["3100:3100"]
  volumes:
    - ./infra/loki/loki-config.yml:/etc/loki/local-config.yaml
    - loki-data:/loki

promtail:
  image: grafana/promtail:3.0.0
  volumes:
    - /var/run/docker.sock:/var/run/docker.sock
    - ./infra/promtail/promtail-config.yml:/etc/promtail/config.yml
  command: -config.file=/etc/promtail/config.yml

grafana:
  image: grafana/grafana-oss:10.4.0
  ports: ["3000:3000"]
  environment:
    GF_AUTH_ANONYMOUS_ENABLED: "true"
    GF_AUTH_ANONYMOUS_ORG_ROLE: Admin
  volumes:
    - ./infra/grafana/provisioning:/etc/grafana/provisioning
    - grafana-data:/var/lib/grafana
  depends_on: [loki]
```

Three new config files under `infra/`:

- `infra/loki/loki-config.yml` — single-binary mode, filesystem storage (no S3).
- `infra/promtail/promtail-config.yml` — Docker service-discovery: scrapes every container whose name starts with `foodrush-`, attaches `service=<container-name>` as a label, parses the JSON body to extract `requestId` and `level` as additional labels, pushes to `http://loki:3100`.
- `infra/grafana/provisioning/datasources/loki.yml` — pre-configured Loki datasource so Grafana works out of the box (no clicks).

### 3.4 The query flow you get

Same grep recipe, but in a UI with retention and time filters:

```
{service="foodrush-order-service"} | json | requestId="saga-test-1781428538"
```

Or click a request in one panel, drill down to its logs across all services. Replaces the `docker compose logs | grep` recipe — same mental model, vastly better UX.

### 3.5 Code changes per service

The logger needs to know the current `requestId` without being passed it explicitly through every function. **Pattern: AsyncLocalStorage** (Node built-in).

```ts
// packages/shared/logger.ts
import pino from 'pino'
import { AsyncLocalStorage } from 'node:async_hooks'

const store = new AsyncLocalStorage<{ requestId: string }>()
const base = pino({ base: { service: process.env.SERVICE_NAME } })

export const logger = new Proxy(base, {
  get(target, prop) {
    const ctx = store.getStore()
    const child = ctx ? target.child({ requestId: ctx.requestId }) : target
    return Reflect.get(child, prop)
  },
})

export function runWithRequestId<T>(requestId: string, fn: () => T): T {
  return store.run({ requestId }, fn)
}
```

The correlation-id middleware wraps the rest of the request inside `runWithRequestId`. Now any `logger.info({...}, "msg")` call anywhere in the codebase auto-includes `requestId` — no plumbing needed. Same trick works inside RabbitMQ consumers: wrap the handler body in `runWithRequestId(headers['x-request-id'], () => handler(...))`.

### 3.6 What replaces console.log

The current 9 places that use `console.log/warn/error` with `[${req.id}]` (gateway, 5× middleware, 3× publisher, 3× consumer, 2× error-handler, plus orders.service / saga-handlers) all become `logger.info({ ... }, 'POST /orders')` etc. The brackets-prefix style goes away because the JSON line carries the field structured.

---

## 4. Scope D — `packages/shared` (kill the duplication)

### 4.1 What's actually duplicated

I measured this in the last session:

| File | Copies | Status |
|---|---|---|
| `middlewares/correlation-id.ts` | 6 (gateway + 5 services) | Identical (md5 verified) |
| `events/consumer.ts` | 3 (order, payment, notification) | Near-identical, just unified |
| `events/connection.ts` | 3 | Identical-by-eye, needs verification |
| `events/publisher.ts` | 2 (order, payment) | Identical shape |
| `events/contracts.ts` (event types) | 3 | Intentionally duplicated per [the comment at the top of payment-service/contracts.ts](../services/payment-service/src/events/contracts.ts), with an explicit note that *"A shared package is the natural Phase 5+ refactor."* |
| `utils/http-error.ts`, `utils/async-handler.ts`, `middlewares/validate.ts`, `middlewares/error-handler.ts` | 5 each (one per service) | Likely identical, needs verification |

Total: ~25 files that are 1-2 lines off from each other.

### 4.2 Layout

NPM workspaces, no Lerna/Nx needed:

```
food-ordering-microservices/
├─ package.json            <- NEW: { "workspaces": ["packages/*", "services/*", "gateway"] }
├─ packages/
│  └─ shared/
│     ├─ package.json      <- name: "@foodrush/shared"
│     ├─ tsconfig.json
│     └─ src/
│        ├─ logger.ts                  (Pino + AsyncLocalStorage)
│        ├─ middlewares/
│        │  ├─ correlation-id.ts
│        │  ├─ error-handler.ts
│        │  └─ validate.ts
│        ├─ events/
│        │  ├─ connection.ts           (AMQP connect + getChannel)
│        │  ├─ publisher.ts            (generic publish<E>(event, requestId?))
│        │  ├─ consumer.ts             (generic startConsumer)
│        │  └─ contracts.ts            (OrderCreated | PaymentSucceeded | PaymentFailed | OrderConfirmed — the union, single source of truth)
│        └─ utils/
│           ├─ http-error.ts
│           ├─ async-handler.ts
│           └─ parse-id.ts
├─ services/
│  ├─ user-service/         <- imports from @foodrush/shared
│  └─ ...
└─ gateway/                 <- imports from @foodrush/shared
```

Each service's `package.json` adds `"@foodrush/shared": "workspace:*"`. Each service deletes its local copies and replaces them with one-line imports.

### 4.3 What stays per-service (intentional)

- Domain services (`orders.service.ts`, `payments.service.ts`, …) — business logic that *belongs* to one service by design (Architecture §1: "one service = one business capability").
- DB clients (`config/db.ts`) — each service owns its own DB per Architecture §1; one Prisma client per database.
- Routes and controllers — service-specific URL surface.
- Tests — per-service.

### 4.4 Migration order (safe steps)

1. Init root `package.json` with workspaces, create empty `packages/shared`.
2. Move + dedupe `utils/`, `middlewares/validate.ts`, `middlewares/error-handler.ts` (lowest risk, no behavior change).
3. Move + dedupe `correlation-id.ts` and add the new Pino logger to `@foodrush/shared`.
4. Move + dedupe `events/connection.ts`, `events/publisher.ts`, `events/consumer.ts`. Keep `contracts.ts` per-service for one more step.
5. Replace per-service event contracts with a single shared `events/contracts.ts` — this is the most invasive change, do it last and run all 173 tests after.
6. Verify Docker builds still work (the build context for each service needs to include `packages/shared`; usually solved by moving the build context to the repo root and using `--target` in Dockerfiles, or by `npm pack`-ing `@foodrush/shared` in a builder stage).

### 4.5 Risks to flag now

- **Docker build context.** Today each service's Dockerfile uses its own folder as the build context. With workspaces, services need the shared package at build time. Cleanest fix: move build context to repo root, copy only the relevant service subtree + `packages/shared` into the image. Bigger Dockerfile change than the source change.
- **Hot-reload in dev (`tsx --watch`).** Should "just work" with `workspace:*` symlinks, but worth a sanity check.
- **Existing tests mock per-service paths** (e.g. `jest.mock('../src/events/publisher')`). Those paths change. ~15 mock paths to update.

---

## 5. Out-of-scope (saved for later sessions)

### Scope B — Prometheus metrics
- `prom-client` in each service.
- `/metrics` endpoint per service.
- Prometheus container + scrape config under `infra/prometheus/`.
- Grafana dashboard JSON checked in under `infra/grafana/provisioning/dashboards/`.
- Standard RED metrics for HTTP, plus message-throughput / queue-depth for the broker.

### Scope C — OpenTelemetry distributed tracing ✅ (landed as Phase 17c)
- `@opentelemetry/sdk-node` + auto-instrumentations for express, http, prisma, amqplib in each service + gateway. Bootstrap lives in `src/observability/tracing.ts` per service and is `import`-ed at the top of `server.ts` BEFORE anything else, so the require-time monkey-patches actually apply.
- `foodrush-tempo` container alongside Loki, accepting OTLP/HTTP on `:4318` and OTLP/gRPC on `:4317`. Single-binary mode, 24h retention on a local volume — see `infra/tempo/tempo.yml`.
- Tracing context propagated via W3C `traceparent` (gateway still mints `x-request-id` for the human-readable log filter; the two coexist on every record). The amqplib auto-instrumentation puts `traceparent` on the AMQP message headers on publish and pulls it back into the active context on consume — that's what makes the saga (`order → broker → payment`) show up as one continuous trace and not two.
- Flame graph in Grafana via the Tempo datasource ([infra/grafana/.../tempo.yml](../infra/grafana/provisioning/datasources/tempo.yml)). Pre-provisioned dashboard `Foodrush — Distributed Traces` ([infra/grafana/.../traces.json](../infra/grafana/provisioning/dashboards/traces.json)) lists recent traces with a "slow (>200ms)" filter. Log lines deep-link to Tempo via a Loki `derivedField` regex that matches the `traceId` Pino emits; Tempo spans deep-link back to Loki via the `tracesToLogsV2` config keyed on the `traceId` label that Promtail already lifts (Phase 17a + 17c finally talk to each other).
- Pino logger augmented in `observability/logger.ts` of every service: every `log()` call peeks at the live OpenTelemetry span via `trace.getSpan(context.active())` and stamps `traceId`/`spanId` onto the JSON record — no caller plumbing needed, and it works inside the AMQP consumer because amqplib instrumentation re-seeds the active context from the `traceparent` header.

### Scope E — Reliability hardening ("millions of users")
- **Dead-letter queue** in RabbitMQ. Today consumers nack-no-requeue on failure, which silently drops poison messages. ([consumer.ts line](../services/order-service/src/events/consumer.ts) already calls this out.)
- **Outbox pattern** in order-service. Today there's a window where the order is persisted but the `order.created` publish fails silently. ([orders.service.ts line 80-82 comment](../services/order-service/src/services/orders.service.ts) calls this out.)
- **Liveness vs readiness probes.** Today `/health` does both; Kubernetes needs them split.
- **Rate limiting** at the gateway (token bucket per IP and/or per user).
- **Horizontal scaling.** Today each service is a single container — wire `deploy.replicas` in compose (or move to Kubernetes for real autoscaling). Stateless services can scale freely; the order-service consumer needs `prefetch(1)` + per-service queue (already in place) to avoid duplicate processing.

---

## 6. Validation criteria for A + D

When the next session is done, this should be true:

1. `docker compose up` brings up Grafana at `localhost:3000` with anonymous admin access and Loki pre-wired as a datasource.
2. Hitting `POST /orders` with `x-request-id: demo-1` and then running `{requestId="demo-1"}` in Grafana's Explore tab returns the same 8-12 log lines we got from `docker compose logs | grep demo-1` today — but JSON-structured, filterable, and with retention.
3. `git grep "console.log"` in `services/` and `gateway/` returns zero hits (everything routes through `logger`).
4. `git diff --stat` shows files **deleted** in services (correlation-id, publisher, consumer, utils), files **added** in `packages/shared`.
5. All 173 unit tests still pass.
6. Docker images still build and the saga still flips `PENDING → AWAITING_PAYMENT → CONFIRMED`.
7. Architecture.md §9 Phase 5 row updated: *"central logs = Loki + Grafana ([infra/](../infra/grafana/))"*. Maybe a new Phase 8 row for the observability stack — to be discussed.

---

## 7. Open questions for you

1. **Confirm scope.** A + D as one session, or just A first, or just D first? My recommendation stays A + D together.
2. **`packages/shared` vs `libs/shared` naming?** No strong opinion, just want one chosen up front.
3. **Anonymous Grafana access** — fine for local-only learning, but if you ever expose this beyond localhost we'd need real auth. Confirm anonymous is OK for now.
4. **Keep `console.log` as a fallback or rip it out entirely?** I'd rip it out — one logger, one format.
5. **Do you want the per-service event contracts deduplicated** (the [intentionally-duplicated note](../services/payment-service/src/events/contracts.ts) said "Phase 5+"), or keep them duplicated and only dedupe the *machinery*? Recommendation: dedupe them — five copies of a 30-line type union is too much risk of drift, and consumers + publishers in `@foodrush/shared` will need the union anyway.
