# Progress tracker — what's actually shipped

This file is the **single source of truth for current status**. Updated every time something lands. If a row says ✅ here, the code is on `main` and `npm test` passes.

- For the design of what already exists, see [ARCHITECTURE.md](ARCHITECTURE.md).
- For *what we plan to build next*, see [PLAN.md](PLAN.md).

---

## Headline

**All active roadmaps complete.** Engineering-skill phases 0–9 + 17a/b/c shipped. Product-feature blocks A–I (the Foodpanda-clone MVP) shipped.

Next session targets are the remaining items in [PLAN.md §3](PLAN.md) (queued phases): Phase 13 search-service (CQRS), Phase 19 driver-location WebSocket stream, Phase 20 audit + secrets + backups.

---

## Engineering-skill roadmap (Phases 0–17c)

| Phase | Theme | Status |
|---|---|---|
| **0** | user-service (CRUD, Postgres, Prisma) | ✅ done |
| **1** | restaurant-service + order-service; order calls user & restaurant over HTTP | ✅ done |
| **2** | timeouts, retries, hand-built circuit breaker | ✅ done — [retry.ts](../services/order-service/src/clients/retry.ts), [circuit-breaker.ts](../services/order-service/src/clients/circuit-breaker.ts), composed in [http.ts](../services/order-service/src/clients/http.ts) |
| **3** | RabbitMQ topic exchange + per-service queues | ✅ done — `rabbitmq` container + `foodrush.events`; [publisher.ts](../services/order-service/src/events/publisher.ts), [payment-service/handlers.ts](../services/payment-service/src/events/handlers.ts) |
| **4** | Saga — `payment.failed` triggers compensation | ✅ done — [order-service/handlers.ts](../services/order-service/src/events/handlers.ts) |
| **5** | Hand-rolled API gateway + correlation-id | ✅ done — `gateway/` on port 4000, streaming reverse proxy, longest-prefix route table |
| **6** | Dockerfile per service + docker-compose | ✅ done — every service has a Dockerfile, all wired in `docker-compose.yml` |
| **7** | JWT edge auth + gateway-minted identity headers | ✅ done — [auth.service.ts](../services/user-service/src/services/auth.service.ts), [gateway/auth.ts](../gateway/src/middlewares/auth.ts), [gateway/proxy.ts](../gateway/src/proxy.ts) |
| **8** | RBAC + ownership checks + sliding-window rate limit | ✅ done — per-service `requireRole` / `requireOwnerOrAdmin` helpers; gateway rate-limit middleware |
| **9** | Transactional outbox + idempotent consumers + Idempotency-Key | ✅ done — [outbox.ts](../services/order-service/src/events/outbox.ts), [relay.ts](../services/order-service/src/events/relay.ts), [idempotency.ts](../services/order-service/src/middlewares/idempotency.ts) |
| **17a** | Loki + Promtail + Grafana + Pino structured logs | ✅ done — JSON-per-line via Pino, `AsyncLocalStorage` threads `requestId`, Promtail docker-socket SD, Grafana with Loki datasource pre-provisioned |
| **17b** | Prometheus + RED dashboard | ✅ done — `/metrics` per service, bounded-cardinality labels, Grafana RED dashboard pre-provisioned |
| **17c** | OpenTelemetry SDK + Tempo + trace↔log deep links | ✅ done — `@opentelemetry/sdk-node` + auto-instrumentations patch http/express/amqplib/prisma, `traceparent` flows over HTTP AND AMQP, log lines carry `traceId` for Loki→Tempo pivot |

---

## Product-feature MVP (Blocks A–I)

| Block | Feature | Status |
|---|---|---|
| **A** | Customer profile + saved addresses | ✅ done — `Address` model + `/users/me/addresses` CRUD + "one default per user" invariant in a tx |
| **B** | Restaurant categories + browse filters | ✅ done — `MenuItemCategory` model + `?cuisine`/`?openNow`/`?minRating` filters; Restaurant `cuisine` + `lat`/`lng` fields |
| **C** | Server-side cart | ✅ done — `Cart` + `CartItem` models + `POST /cart/checkout` atomic conversion to Order |
| **D** | Extended order lifecycle | ✅ done — added `READY_FOR_PICKUP` state; owner permissions narrowed to `PREPARING` + `READY_FOR_PICKUP`; driver app drives `OUT_FOR_DELIVERY` + `DELIVERED` |
| **E** | delivery-service (new microservice) | ✅ done — port 4006, own DB `foodrush_delivery`. Driver lifecycle + Haversine nearest-driver assignment + 3-try decline cascade + accept/decline/picked_up/delivered endpoints. order-service consumes `delivery.*` events to drive `OUT_FOR_DELIVERY`/`DELIVERED`/`CANCELLED` |
| **F** | Live order tracking via WebSocket | ✅ done — `/orders/:id/live` on order-service via `ws` (noServer mode); gateway proxies the HTTP upgrade with its own JWT verify + identity-header minting; in-process `liveBus` fans status changes; saga writers emit after the DB tx commits |
| **G** | Ratings | ✅ done — `Rating` model on order-service, `POST /orders/:id/rate` after DELIVERED; `order.rated` event consumed by restaurant-service (running-average `Restaurant.rating`) |
| **H** | Restaurant owner kitchen-display endpoints | ✅ done — `POST /orders/:id/ack` + `POST /orders/:id/ready` for the owner role, sharing the ownership check with `PATCH /orders/:id/status` |
| **I** | Customer-visible notifications read API | ✅ done — `GET /notifications/me` (unread first) + `POST /notifications/:id/read`; consumer handler now populates `customerId` from `order.created` / `order.confirmed` |

---

## Services + ports

| Service | Port | Database | Status |
|---|---|---|---|
| api-gateway | 4000 | — | ✅ done — JWT verify, identity mint, route table, rate limit, WebSocket upgrade proxy |
| user-service | 4001 | `foodrush_users` | ✅ done — auth, users, addresses |
| restaurant-service | 4002 | `foodrush_restaurants` | ✅ done — restaurants, menu items, categories, `order.rated` consumer |
| order-service | 4003 | `foodrush_orders` | ✅ done — orders, cart, ratings, state machine, saga, WebSocket live tracking |
| payment-service | 4004 | `foodrush_payments` | ✅ done — fake provider with random failures, outbox publishes `payment.succeeded` / `payment.failed` |
| notification-service | 4005 | `foodrush_notifications` | ✅ done — consumes every event, customer feed via `/notifications/me` |
| delivery-service | 4006 | `foodrush_delivery` | ✅ done — drivers, assignments, Haversine + cascade |

---

## Test coverage (current)

All services pass their full test suites — prisma + amqplib + ws + http all mocked, no DB or broker needed:

| Service | Tests |
|---|---|
| gateway | 20 (proxy forwarding + correlation id + route matching + edge auth + rate-limit) |
| user-service | 65 (auth + users + authz + addresses) |
| restaurant-service | 69 (restaurants + menu items + categories + filters + rating-consumer) |
| order-service | 178 (orders + cart + ratings + saga + delivery saga + websocket live tracking + state machine + idempotency + outbox + retry + breaker + http composition + authz + metrics) |
| payment-service | 22 (crud + idempotent event handler) |
| notification-service | 29 (crud + idempotent event handler + customer-feed read API) |
| delivery-service | 38 (driver lifecycle + assignments + cascade + haversine) |
| **Total** | **421** |

---

## End-to-end validation

The 14-step end-to-end MVP flow defined in [PLAN.md §2](PLAN.md) has been *implemented* (every endpoint exists and unit-tested) but **not yet validated against a running stack**. The smoke-test script at [/tmp/mvp-e2e.sh](/tmp/mvp-e2e.sh) is ready; the validation run is the open item for the next session.

---

## Observability stack

| Container | Host port | Role | Status |
|---|---|---|---|
| `foodrush-loki` | 3100 | Log store | ✅ wired (Phase 17a) |
| `foodrush-promtail` | — | Docker-stdout → Loki | ✅ wired (Phase 17a) |
| `foodrush-prometheus` | 9090 | Metrics scraper (5s, 15d retention) | ✅ wired (Phase 17b) |
| `foodrush-tempo` | 3200 / 4317 / 4318 | Trace store (OTLP HTTP + gRPC ingest) | ✅ wired (Phase 17c) |
| `foodrush-grafana` | 3000 | Loki + Prometheus + Tempo all pre-provisioned (anonymous admin) | ✅ wired (Phase 17a/b/c) |
