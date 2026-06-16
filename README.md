# food-ordering-microservices

A production-shaped food-ordering platform (Foodpanda-style spine), built from the ground up to practice the **engineering patterns** a senior backend role actually requires: service decomposition, network failure handling, async messaging, distributed transactions, edge security, idempotency, and full observability.

Not a tutorial clone. Every pattern was added because the previous design *hurt* — and the commit history walks through each problem before the tool that solves it.

**Stack:** TypeScript + Express + PostgreSQL (Prisma) + RabbitMQ + Docker Compose, behind a hand-rolled API gateway with JWT edge auth. Observability is Loki + Prometheus + Tempo + Grafana — wired so logs, metrics, and traces share the same `traceId` and you can pivot between all three.

---

## Architecture at a glance

```
                                        ┌────────────────────┐
       CLIENT  ───────►  :4000  ───►    │   api-gateway      │   the ONLY public door
       (web/mobile)                     │   JWT verify       │   forwards x-user-id /
                                        │   rate limit       │   x-user-role downstream
                                        │   reverse proxy    │
                                        └─────────┬──────────┘
                                                  │  (internal docker network only)
              ┌───────────────────────────────────┼───────────────────────────────────┐
              │                                   │                                   │
              ▼                                   ▼                                   ▼
     ┌───────────────┐                ┌────────────────────┐                ┌─────────────────┐
     │ user-service  │                │ restaurant-service │                │  order-service  │
     │   :4001       │                │     :4002          │                │   :4003         │
     │ accounts, JWT │                │ menus, items,      │                │ orders + items  │
     │ bcrypt        │                │ prices, availability│               │ SAGA ORCHESTRATOR│
     └───────┬───────┘                └─────────┬──────────┘                └────────┬────────┘
             │                                  │                                    │
             │  ── HTTP (sync, retried,         │                                    │
             │     circuit-broken) ──           │                                    │
             └──────────────────────────────────┘                                    │
                                                                                     │
                                                                       publish: order.created
                                                                                     │
                                                                              ┌──────▼──────┐
                                                                              │  RabbitMQ   │
                                                                              │ foodrush.*  │
                                                                              │  events     │
                                                                              └──────┬──────┘
                                                              ┌──────────────────────┼──────────────────────┐
                                                              │                                             │
                                                              ▼                                             ▼
                                                  ┌──────────────────────┐                  ┌─────────────────────────┐
                                                  │   payment-service    │                  │  notification-service   │
                                                  │     :4004            │                  │      :4005              │
                                                  │ charges, refunds     │                  │ consumes EVERY event    │
                                                  │ random failures      │                  │ → Notification rows     │
                                                  │ → payment.succeeded  │                  │   (no real email yet)   │
                                                  │ → payment.failed     │                  └─────────────────────────┘
                                                  └──────────┬───────────┘
                                                             │
                                            payment.failed ──┴── payment.succeeded
                                                  │                  │
                                                  ▼                  ▼
                                            order: CANCELLED    order: CONFIRMED  ← saga compensation lives here
                                                                  (publishes order.confirmed → notification)
```

### The 6 services

| Service | Port | Owns | Why it exists |
|---|---|---|---|
| **api-gateway** | 4000 | — | The **only** public ingress. Verifies the JWT once at the edge, mints `x-user-id` / `x-user-role` for downstream, strips any spoofed identity headers, rate-limits abuse |
| **user-service** | 4001 | `foodrush_users` | Accounts, bcrypt-hashed passwords, JWT signing. `/auth/register`, `/auth/login`, `/users/me` |
| **restaurant-service** | 4002 | `foodrush_restaurants` | Restaurants, menus, items, prices, availability. The order-service prices items from here at order-time (never trust prices from the client) |
| **order-service** | 4003 | `foodrush_orders` | Orders, order items, status lifecycle. **The saga orchestrator.** |
| **payment-service** | 4004 | `foodrush_payments` | Fake charges with random failures — the failure path is what drives saga compensation |
| **notification-service** | 4005 | `foodrush_notifications` | Pure consumer: every domain event becomes a Notification row. Exposes `/notifications/me` so the customer can read their feed (Block I) |
| **delivery-service** | 4006 | `foodrush_delivery` | Drivers + assignments. Consumes `order.confirmed` → picks the nearest ONLINE driver via Haversine; publishes `delivery.assigned`/`picked_up`/`delivered`/`unassigned`. 3-try decline cascade. (Block E) |

**Hard rules** (enforced, not aspirational):

1. **One service = one database.** Services never share tables.
2. **Cross-service data only by ID + an HTTP/event hop.** No direct DB reads into another service's data.
3. **Money is always integer cents** — never floats.
4. **The gateway is the only public ingress.** The other 5 services have no host ports.

---

## Engineering patterns demonstrated

Every phase below corresponds to a real-world problem first, a clean solution second. Full design rationale in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

| Phase | Pattern | Why it's there |
|---|---|---|
| **0–1** | Service decomposition, per-service Postgres, Prisma migrations | The baseline — every service is its own deployable, schema-owning unit |
| **2** | Hand-rolled timeouts, exponential-backoff-with-jitter retries, per-host **circuit breaker** (3-state) | Network failures are normal; without resilience, one slow downstream takes the whole platform down |
| **3** | **RabbitMQ topic exchange + per-service queues** for `order.created` etc. | Decoupling — payment doesn't need to be up when an order is placed |
| **4** | **Saga** — `payment.failed` triggers `order → CANCELLED` (compensating action) | Distributed transactions without 2PC. Event-driven consistency |
| **5** | Hand-rolled **API gateway** — streaming reverse proxy + longest-prefix route table + `x-request-id` propagation | Cross-cutting concerns belong at the edge, not in every service |
| **6** | Dockerfile per service + `docker-compose` with health checks + dependency ordering | Reproducible local stack; same compose graph would work on ECS / Kubernetes |
| **7** | **JWT edge authentication** — user-service signs (HS256), gateway verifies *once*, mints `x-user-id`/`x-user-role`, strips client-sent copies | Downstream services trust headers because the gateway is the only ingress |
| **8** | **RBAC + ownership checks** per route + **sliding-window rate limit** at the gateway | Auth alone isn't enough — a valid `CUSTOMER` token must not be able to DELETE another user |
| **9** | **Transactional outbox** (business write + OutboxEvent in one tx, background relay drains to RabbitMQ), **idempotent consumers** (ProcessedEvent dedup), **Idempotency-Key** middleware on `POST /orders` | At-least-once delivery means double-charge is the default; these patterns turn that off |
| **17a** | **Central logging** — Pino JSON per service, `AsyncLocalStorage` threads `requestId` through sync AND async hops, Promtail → Loki, Grafana queries | A single request can hit 4 services + 2 broker queues — `grep` doesn't scale |
| **17b** | **Metrics** — `prom-client` `/metrics` per service, **Prometheus** scrape, **RED dashboard** (Rate, Errors, Duration), bounded-cardinality labels (route templates not URLs) | "Is the platform healthy *right now*?" answered at a glance |
| **17c** | **Distributed traces** — OpenTelemetry auto-instrumentations (http / express / prisma / amqplib) → **Tempo**, `traceparent` flows over both HTTP and AMQP headers | Saga spans across service boundaries — flame graph shows which span was the bottleneck |
| **Block E** | New **delivery-service** with nearest-driver assignment via **Haversine** on `order.confirmed`; driver lifecycle state machine (`OFFLINE → ONLINE → ASSIGNED → PICKING_UP → DELIVERING`); **3-try decline cascade** that emits `delivery.unassigned` on exhaustion; order-service consumes `delivery.picked_up/.delivered/.unassigned` to drive the order through `OUT_FOR_DELIVERY → DELIVERED` (or `CANCELLED`) | The saga loop closes — an order placed at the gateway now reaches DELIVERED through 5 services and 8 events without manual intervention |
| **Block F** | **WebSocket** `/orders/:id/live` on order-service via `ws` (noServer mode); gateway proxies the HTTP upgrade with its own JWT verification and identity-header minting; in-process `liveBus` (Node EventEmitter) fans status changes to every connected client; saga writers emit AFTER the DB tx commits | Customers see "your order is preparing" without polling. The Redis-pub/sub multi-replica swap path is documented in `events/live-bus.ts` |

**Test coverage:** 380+ unit tests across all services (prisma + amqplib + ws + http mocked). `npm test` in each directory.

---

## Observability stack — what to look at when something breaks

Three signals, one Grafana, **linked by a shared `traceId`**. Open `http://localhost:3000` after `docker compose up`.

```
                       ┌───────────────────────────────────────────────────┐
                       │                  GRAFANA :3000                    │
                       │       anonymous admin, pre-provisioned            │
                       │   Loki + Prometheus + Tempo as datasources        │
                       └────┬────────────────┬───────────────────┬─────────┘
                            │                │                   │
                  ┌─────────▼──────┐ ┌───────▼────────┐ ┌────────▼────────┐
                  │  Loki :3100    │ │ Prometheus     │ │   Tempo :3200   │
                  │  (logs)        │ │ :9090 (metrics)│ │   (traces)      │
                  └─────────▲──────┘ └───────▲────────┘ └────────▲────────┘
                            │                │                   │
                  ships log lines     scrapes /metrics    ships OTLP spans
                  via container          every 5s           via OTLP/HTTP :4318
                  stdout                                   from every service
                            │                │                   │
                  ┌─────────┴────┐           │                   │
                  │  Promtail    │           │                   │
                  │ (docker SD)  │           │                   │
                  └──────────────┘           │                   │
                                             │                   │
                       ┌─────────────────────┴───────────────────┴────────┐
                       │   gateway + 5 services emit all 3 signals        │
                       │   pino JSON + prom-client + @opentelemetry/sdk   │
                       └──────────────────────────────────────────────────┘
```

| Question | Tool | How to use it |
|---|---|---|
| **"What did the service *say* when it broke?"** | **Loki** (Phase 17a) | Grafana → Explore → Loki → `{service="foodrush-order-service", level="error"}` or `{requestId="<id>"}` to follow one request across all services |
| **"Is the platform healthy right now?"** | **Prometheus RED dashboard** (Phase 17b) | Grafana → Dashboards → *Foodrush — RED* → per-service request rate, error %, p50/p95 latency, event-processing p95 |
| **"Why was this one request slow?"** | **Tempo** (Phase 17c) | Grafana → Dashboards → *Foodrush — Distributed Traces* → click a row → flame graph across gateway → order → user/restaurant → broker → payment → notification |

**The pivot trick (Phase 17c's payoff):** the same `traceId` is stamped on every log line, every span, and (where relevant) every metric exemplar. Click a `traceId` in a Loki log line → jumps to its Tempo flame graph. Click a span in Tempo → jumps to all the log lines from that request. No copy-pasting IDs between tabs.

---

## How to run it

### Prerequisites
- **Docker Desktop** (or Docker Engine + Compose v2)
- **Node.js 20+** + **npm** (only for the one-time Prisma migration step)
- Free host ports: `4000` (gateway), `3000` (Grafana), `3100` (Loki), `3200` (Tempo), `4317`/`4318` (Tempo OTLP), `5433` (Postgres, shifted from 5432 to avoid colliding with a local install), `5672`/`15672` (RabbitMQ), `9090` (Prometheus)

### Step 1 — one-time only: create the initial Prisma migration

The compose stack runs `prisma migrate deploy` on each container, which only *replays* committed migrations. A fresh clone has none, so generate them once on the host:

```bash
# user-service
cd services/user-service && npm install && npx prisma migrate dev --name init && cd ../..

# restaurant-service
cd services/restaurant-service && npm install && npx prisma migrate dev --name init && cd ../..

# order-service
cd services/order-service && npm install && npx prisma migrate dev --name init && cd ../..

# payment-service
cd services/payment-service && npm install && npx prisma migrate dev --name init && cd ../..

# notification-service
cd services/notification-service && npm install && npx prisma migrate dev --name init && cd ../..
```

Each step writes `prisma/migrations/<timestamp>_init/` — commit those folders. After that, every `docker compose up` is hands-off.

> If `npx prisma migrate dev` complains about a `DATABASE_URL`, copy `.env.example` to `.env` in that service and set the password to match your local Postgres (or temporarily point it at a throwaway DB just to generate the migration files).

### Step 2 — bring everything up

```bash
docker compose up --build          # foreground, watch the logs scroll
# or
docker compose up -d --build       # detached
```

This boots **13 containers**:

| Container | Host port | Role |
|---|---|---|
| `foodrush-api-gateway` | **4000** | The only public door |
| `foodrush-postgres` | 5433 | One Postgres, one database per service |
| `foodrush-rabbitmq` | 5672 / 15672 | Broker + management UI (guest/guest) |
| `foodrush-user-service` | — | Compose-network only since Phase 7 |
| `foodrush-restaurant-service` | — | Compose-network only |
| `foodrush-order-service` | — | Saga orchestrator |
| `foodrush-payment-service` | — | Event consumer + publisher |
| `foodrush-notification-service` | — | Event consumer only |
| `foodrush-loki` | 3100 | Log store |
| `foodrush-promtail` | — | Docker stdout → Loki |
| `foodrush-prometheus` | 9090 | Metrics scraper (5s, 15d retention) |
| `foodrush-tempo` | 3200 / 4317 / 4318 | Trace store (OTLP HTTP + gRPC ingest, HTTP API) |
| `foodrush-grafana` | **3000** | The dashboard for all three signals |

### Step 3 — smoke test the API

Everything goes through the gateway on `:4000`. Register (or log in) to get a JWT, then send it as a `Bearer` header for every subsequent call:

```bash
# 1) register — public
curl -X POST http://localhost:4000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"name":"Mizan","email":"mizan@test.com","password":"super-secret-1"}'

# 2) capture the token from the response
TOKEN="<paste-it-here>"

# 3) authenticated calls
curl http://localhost:4000/users/me -H "Authorization: Bearer $TOKEN"
curl http://localhost:4000/restaurants -H "Authorization: Bearer $TOKEN"

# 4) place an order — this exercises the full saga
curl -X POST http://localhost:4000/orders \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: demo-$(date +%s)" \
  -d '{"restaurantId": 1, "items": [{"menuItemId": 1, "quantity": 2}]}'

# 5) gateway's own health stays public
curl http://localhost:4000/health
```

A more complete walkthrough (auth, full saga, edge cases) is in [postman/food-ordering.postman_collection.json](postman/food-ordering.postman_collection.json) — import it into Postman or Insomnia.

### Step 4 — explore the observability stack

```bash
open http://localhost:3000              # Grafana (no login needed)
```

Three things to try:

1. **Logs** — Explore → Loki → `{service="foodrush-order-service"}` → live tail while you place an order.
2. **Metrics** — Dashboards → *Foodrush — RED* → request rate climbs as you `curl` it.
3. **Traces** — Dashboards → *Foodrush — Distributed Traces* → click a `POST /orders` trace → flame graph shows gateway → order → user + restaurant (parallel) → broker → payment → notification, each Prisma query as its own span.

Then **pivot**: click the `traceId` in a Loki log line — it deep-links to the flame graph. Click a span in Tempo — it deep-links to every log line from that request.

### Common docker commands

```bash
docker compose logs -f order-service     # follow one service's logs
docker compose ps                        # which containers are healthy
docker compose down                      # stop, keep volumes
docker compose down -v                   # stop AND wipe all data (fresh-start)
docker compose restart order-service     # bounce one service
```

---

## Run a single service in dev mode (without Docker)

Useful for fast iteration on one service. The hot-reload server is `tsx watch`.

```bash
cd services/user-service
npm install
cp .env.example .env                # set DATABASE_URL to your local Postgres
npx prisma migrate dev --name init  # if you haven't already
npm run dev                         # http://localhost:4001
```

**Cross-service note (order-service):** `POST /orders` calls user-service + restaurant-service over HTTP, so both must be running before you hit it. Their URLs live in `services/order-service/.env`.

---

## Repository layout

```
food-ordering-microservices/
├── docker-compose.yml          ← all 13 containers
├── docs/
│   ├── ARCHITECTURE.md         ← the design doc — read this for the why behind every choice
│   ├── PLAN.md                 ← roadmaps (engineering-skill phases + MVP product blocks)
│   ├── PROGRESS_TRACKER.md     ← what's actually shipped right now (the only "status" source)
│   └── OBSERVABILITY_PLAN.md   ← logs / metrics / traces design notes
├── gateway/                    ← api-gateway (TypeScript, no framework)
├── services/
│   ├── user-service/
│   ├── restaurant-service/
│   ├── order-service/          ← saga lives here
│   ├── payment-service/
│   ├── notification-service/
│   └── delivery-service/       ← drivers + assignments (Block E)
├── infra/
│   ├── postgres/               ← one-time DB init (one DB per service)
│   ├── loki/                   ← Loki single-binary config (Phase 17a)
│   ├── promtail/               ← Docker-socket log scraper (Phase 17a)
│   ├── prometheus/             ← scrape config (Phase 17b)
│   ├── tempo/                  ← Tempo single-binary config (Phase 17c)
│   └── grafana/provisioning/   ← datasources + dashboards, pre-wired
├── postman/                    ← end-to-end Postman collection
└── packages/shared/            ← reserved for the upcoming workspace de-dup pass
```

---

## What's intentionally out of scope (and why)

This is a deep-dive on backend engineering patterns. The following are deliberately out — they reuse patterns already demonstrated and would just add more code without teaching more:

- Driver / delivery service (queued — Phase 12)
- Search service with CQRS read store (queued — Phase 13)
- Live tracking via WebSockets / SSE (queued — Phase 19)
- Audit service + secrets vault + PITR backups (queued — Phase 20)
- Real Stripe / Twilio / SendGrid integrations — the fake payment-service exists specifically to drive saga compensation paths

The full marketplace target (15 services, 4 actor surfaces, dynamic pricing, etc.) is in [docs/ARCHITECTURE.md §9b](docs/ARCHITECTURE.md). The engineering-skill ordering and the MVP product-feature blocks live in [docs/PLAN.md](docs/PLAN.md). What's actually shipped today is in [docs/PROGRESS_TRACKER.md](docs/PROGRESS_TRACKER.md).

---

## For reviewers — fastest path to "show me what's interesting"

1. **Open [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — every design decision has a justification.
2. **`git log --oneline`** — the phases are in commit order. Each commit is one focused concern.
3. **Saga implementation:** [services/order-service/src/events/handlers.ts](services/order-service/src/events/handlers.ts) (consumer side) + [services/order-service/src/services/orders.service.ts](services/order-service/src/services/orders.service.ts) (publish side) + [services/order-service/src/events/outbox.ts](services/order-service/src/events/outbox.ts) (transactional outbox).
4. **Circuit breaker:** [services/order-service/src/clients/circuit-breaker.ts](services/order-service/src/clients/circuit-breaker.ts) + [retry.ts](services/order-service/src/clients/retry.ts), composed in [http.ts](services/order-service/src/clients/http.ts).
5. **Idempotency middleware:** [services/order-service/src/middlewares/idempotency.ts](services/order-service/src/middlewares/idempotency.ts).
6. **Gateway edge auth + identity-header minting:** [gateway/src/middlewares/auth.ts](gateway/src/middlewares/auth.ts) + [gateway/src/proxy.ts](gateway/src/proxy.ts).
7. **Tracing bootstrap (any service):** [services/order-service/src/observability/tracing.ts](services/order-service/src/observability/tracing.ts) + the `import` at the top of [server.ts](services/order-service/src/server.ts) (load order matters — patches must apply before app code requires `express` / `amqplib` / `@prisma/client`).
