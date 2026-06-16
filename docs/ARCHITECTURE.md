# Food-Ordering Microservices — System Architecture

A learning project. Goal: understand microservices from raw fundamentals — service
boundaries, data ownership, synchronous vs asynchronous communication, and
distributed consistency — by feeling each problem before adopting the tool that solves it.

---

## 1. Principles

1. **One service = one business capability = one database.** Services never share tables.
2. **Services talk only over the network** — HTTP (synchronous) or events (asynchronous). Never a direct DB read into another service's data.
3. **Cross-service references are by ID only.** `order.customerId` points at a user in the user-service; the order-service stores the id, not the user row.
4. **Build raw first.** Implement gateway, circuit breaker, service registry, etc. by hand before reaching for a library/framework.

---

## 2. Services

| Service | Port | Owns (its DB) | Responsibility |
|---|---|---|---|
| **user-service** | 4001 | `foodrush_users` | accounts, roles, auth (`/auth/register` + `/auth/login` issue the JWT) |
| **restaurant-service** | 4002 | `foodrush_restaurants` | restaurants, menus, items, prices, availability |
| **order-service** | 4003 | `foodrush_orders` | orders, order items, order status lifecycle (the orchestrator) |
| **payment-service** | 4004 | `foodrush_payments` | charges, refunds (fake provider) |
| **notification-service** | 4005 | `foodrush_notifications` *(or none)* | consumes events, sends fake email/SMS (logs) |
| **api-gateway** | 4000 | — | single public entry point; the route table in `gateway/services.json` is the **public API contract** — only client-facing prefixes are exposed (`/auth`, `/users`, `/restaurants`, `/menu-items`, `/orders`). Internal-only resources (`/payments`, `/notifications`) are populated by the saga and are not in the table. Gateway verifies the JWT at the edge and forwards `x-user-id` / `x-user-role` downstream |

All databases live in the **one local PostgreSQL instance** — separate databases enforce the "no shared tables" rule without needing separate servers.

---

## 3. Communication model

### Synchronous (HTTP/REST) — when the caller needs an answer now
- Client → gateway → service for normal CRUD.
- **Order creation** is the key sync flow: the order-service calls
  - `user-service` to validate the customer exists, and
  - `restaurant-service` to fetch current menu-item prices (never trust prices from the client).

### Asynchronous (events via RabbitMQ) — when the caller should not wait
- After an order is created, the order-service **publishes an event** instead of calling payment directly.
- Payment and Notification **subscribe**. This is the core microservices lesson: decoupling via events.

```
Client ──HTTP──> Order ──HTTP──> User        (validate customer)
                      └──HTTP──> Restaurant  (price the items)
Order ──event: order.created──> RabbitMQ ──> Payment
                                          └─> Notification
Payment ──event: payment.succeeded/failed──> RabbitMQ ──> Order, Notification
```

---

## 4. Data models (per service)

### user-service — `foodrush_users`
```
User { id, name, email (unique), phone?, role, passwordHash? (null for legacy/admin-created users), createdAt, updatedAt }
Role enum { CUSTOMER, RESTAURANT_OWNER, DELIVERY_AGENT, ADMIN }
```

### restaurant-service — `foodrush_restaurants`
```
Restaurant { id, ownerId (-> User.id), name, address, isOpen, createdAt }
MenuItem   { id, restaurantId (-> Restaurant.id), name, description?, priceCents, isAvailable }
```

### order-service — `foodrush_orders`
```
Order      { id, customerId (-> User.id), restaurantId (-> Restaurant.id), status, totalCents, createdAt }
OrderItem  { id, orderId (-> Order.id), menuItemId, nameSnapshot, priceCentsSnapshot, quantity }
```
> Snapshots: an order stores the name + price **at purchase time** so later menu edits don't rewrite history.

### payment-service — `foodrush_payments`
```
Payment { id, orderId (-> Order.id), amountCents, status, provider, createdAt }
```

### notification-service
```
Notification { id, type, recipient, payload, sentAt }   // optional; can start with console logs only
```

> Money is stored as **integer cents** everywhere — never floats.

---

## 5. Event contract (async)

| Event | Published by | Consumed by | Effect |
|---|---|---|---|
| `order.created` | order | payment, notification | payment starts a charge; notification tells the customer "order received" |
| `payment.succeeded` | payment | order, notification | order → `CONFIRMED`; notify customer |
| `payment.failed` | payment | order, notification | order → `CANCELLED`; notify customer |
| `order.confirmed` | order | notification (restaurant) | tell the restaurant to start cooking |

---

## 6. Order lifecycle (state machine)

```
PENDING ──> AWAITING_PAYMENT ──payment.succeeded──> CONFIRMED ──> PREPARING ──> OUT_FOR_DELIVERY ──> DELIVERED
                  │
                  └──payment.failed──> CANCELLED
```
This is where the **Saga pattern** is learned: there is no global DB transaction across services; the order-service compensates (cancels) when it hears `payment.failed`.

---

## 7. Tech stack

- **Runtime/API:** Node.js, Express, TypeScript
- **DB:** PostgreSQL (one local instance, one database per service)
- **ORM:** Prisma (with `log: ['query']` on, so the SQL stays visible)
- **Messaging:** RabbitMQ *(Phase 3+)*
- **Validation:** hand-written first, then zod
- **Containers:** Docker Compose *(final phase)*
- **Dev runner:** tsx (watch mode)

---

## 8. Folder structure

```
food-ordering-microservices/
├─ docs/
│  └─ ARCHITECTURE.md          <- this file
├─ services/
│  ├─ user-service/            <- ✅ built (Phase 0)
│  ├─ restaurant-service/      <- ✅ built (Phase 1)
│  ├─ order-service/           <- ✅ built (Phase 1, sync HTTP to user + restaurant)
│  ├─ payment-service/         <- ✅ built as CRUD; event wiring pending (Phase 3)
│  └─ notification-service/    <- ✅ built as CRUD; event wiring pending (Phase 3)
├─ gateway/                    <- ✅ built (Phase 5, raw reverse proxy + services.json route table; Phase 7 edge JWT auth)
├─ infra/postgres/init/        <- per-service DB bootstrap on first compose up
├─ postman/                    <- shared API collection (one folder per service)
├─ docker-compose.yml          <- ✅ all 5 services wired (Phase 6)
└─ README.md
```
Each service is fully self-contained: its own `package.json`, `tsconfig.json`, `prisma/`, `.env`.
All five services follow the **same layered shape** — `config/`, `middlewares/`, `routes/`, `controllers/`, `services/`, `schemas/`, `utils/`, `prisma/`, `test/` — with the same `/health` probe, Zod-validated bodies, `x-request-id` correlation, and a `Prisma` error-handler. Cloning user-service is the canonical way to add a new service.

---

## 9. Build roadmap

| Phase | Deliverable | New concept learned | Status |
|---|---|---|---|
| **0** | user-service (CRUD, Postgres, Prisma) | a single raw service, ORM, migrations | ✅ done |
| **1** | restaurant-service + order-service; order calls user & restaurant over HTTP | service-to-service sync calls | ✅ done |
| **2** | kill a dependency mid-order | timeouts, retries, circuit breaker (hand-built) | ✅ done — timeouts + exponential-backoff-with-jitter retries ([retry.ts](../services/order-service/src/clients/retry.ts)) + per-host 3-state circuit breaker ([circuit-breaker.ts](../services/order-service/src/clients/circuit-breaker.ts)), composed in [http.ts](../services/order-service/src/clients/http.ts) |
| **3** | RabbitMQ; `order.created` → payment, notification | async / event-driven messaging | ✅ done — `rabbitmq` container + topic exchange `foodrush.events`; order-service publishes on create ([publisher.ts](../services/order-service/src/events/publisher.ts)); payment-service consumes `order.created` → mock charge → publishes `payment.succeeded|failed` ([handlers.ts](../services/payment-service/src/events/handlers.ts)); notification-service consumes all three events into rows ([handlers.ts](../services/notification-service/src/events/handlers.ts)) |
| **4** | `payment.failed` → cancel order | saga, eventual consistency | ✅ done — order-service consumes `payment.succeeded` → CONFIRMED + publishes `order.confirmed`; consumes `payment.failed` → CANCELLED (the compensation) ([handlers.ts](../services/order-service/src/events/handlers.ts)); auto-advances `PENDING → AWAITING_PAYMENT` right after publishing `order.created`; notification-service binds `order.confirmed` to send the restaurant a start-cooking message |
| **5** | api-gateway, service discovery, correlation-id tracing, central logs | cross-cutting concerns | ✅ done — `gateway/` on port 4000: hand-rolled streaming reverse proxy, longest-prefix route table from `services.json` (swap for a real registry later), seeds/propagates `x-request-id` at the edge, 502/504 on dead/slow upstreams; central logs = `docker compose logs -f`, promotable to Loki/ELK |
| **6** | Dockerfile per service + docker-compose | containerization | ✅ done (out of order) — every service has a `Dockerfile`, all 5 wired in `docker-compose.yml` |
| **7** | passwords, JWT, gateway-verified identity headers | authn/authz, edge security | ✅ done — user-service grows a nullable `passwordHash` + `POST /auth/register` / `POST /auth/login` issuing an HS256 JWT (`{sub, role, email}`, 1d expiry, shared `JWT_SECRET`) ([auth.service.ts](../services/user-service/src/services/auth.service.ts)); `passwordHash` is stripped from every response ([to-public-user.ts](../services/user-service/src/utils/to-public-user.ts)); the gateway verifies the token **once at the edge** (algorithm pinned to HS256, only register/login allowlisted) and mints `x-user-id` / `x-user-role` for downstream while stripping any client-sent copies ([auth.ts](../gateway/src/middlewares/auth.ts), [proxy.ts](../gateway/src/proxy.ts)); compose stops publishing the five service ports — the gateway is the **only ingress**, which is what makes downstream trust in the identity headers sound |

**Current position:** Phases 0–9 + 17a (structured logs) + 17b (metrics) + 17c (distributed traces) complete. The active engineering-skill roadmap is done; queued items below (12 delivery-service, 13 search-service, 19 live tracking, 20 audit/secrets/backups) are now the unblocked next sessions.

All services pass their full test suites (254 tests total, prisma + amqplib mocked — no DB or broker needed):

| Service | Port | Tests |
|---|---|---|
| user-service | 4001 | 50 |
| restaurant-service | 4002 | 47 |
| order-service | 4003 | 95 (orders + retry + breaker + http composition + saga + authz + outbox-relay + idempotency-key) |
| payment-service | 4004 | 22 (crud + idempotent event handler) |
| notification-service | 4005 | 20 (crud + idempotent event handler) |
| api-gateway | 4000 | 20 (proxy forwarding + correlation id + route matching + edge auth + rate-limit) |

### Next steps (beyond the roadmap)

The eight-phase roadmap is complete. Natural follow-ups, in rough order of value:

1. **Route-level RBAC.** The gateway now delivers a trustworthy `x-user-role`, but no service consumes it yet — any valid token of any role can hit any endpoint (e.g. a `CUSTOMER` can DELETE `/users/:id`). The next lesson is per-route authorization driven by those headers.
2. **Delivery modelling.** Still an open decision in §10 — `DELIVERY_AGENT` role on User vs a separate delivery-service.

---

## 9b. Target architecture — "Foodpanda-like" four-actor marketplace

This is a **plan, not a promise**. It describes what the system needs to look like to behave like a real food-delivery marketplace serving four actor surfaces: **Customer**, **Delivery Agent**, **Restaurant Owner**, and **Admin**. The current 5-service stack covers the spine; this section spells out what changes when you actually intend to serve those four user types.

> Treat this as the design doc you'd hand to a small team on day one. It is intentionally opinionated — every decision has a justification next to it so disagreements are easy to spot and overturn.

### 9b.1. Actors and what each one *does* (the source of truth)

Architecture should flow from the **screens each actor uses**, not from the database. Below are the minimum surfaces:

#### Customer (web + mobile)
- Sign up / log in / forgot password
- Browse restaurants near me (geo + filters: cuisine, rating, price, dietary, open-now)
- View a restaurant page (menu, hours, delivery fee, ETA, ratings)
- Build a cart across multiple visits, apply coupon, pick address, pick payment method
- Place order → see live status (PENDING → AWAITING_PAYMENT → CONFIRMED → PREPARING → OUT_FOR_DELIVERY → DELIVERED) with driver location on a map
- See order history, re-order, request a refund / open a dispute
- Edit profile, manage saved addresses, manage saved payment methods
- Receive push / email / SMS for state changes

#### Delivery Agent (mobile-first)
- Sign up + KYC upload (NID, driving licence, vehicle photo, bank account)
- Go online / offline (publishes location every N seconds)
- Receive a delivery offer, accept or decline within T seconds
- Navigate to restaurant → mark "arrived at restaurant" → mark "picked up"
- Navigate to customer → mark "arrived at customer" → mark "delivered" (with photo/OTP proof)
- See today's earnings, weekly summary, request payout
- Rate the customer; receive rating from customer

#### Restaurant Owner (tablet "kitchen display" + web admin)
- Onboarding flow: create restaurant, upload documents (trade licence, food safety cert), bank account, manual approval gate
- Edit restaurant profile, hours, delivery zones, prep-time
- Manage menu: categories, items, modifiers (size, addons), images, availability, daily specials
- "Kitchen display" view: incoming orders → ACK → PREPARING → READY for pickup
- Mark items 86'd (sold out) for the day
- See sales reports, payouts, ratings, refund history, dispute history
- Promote items / run coupons / boost in search (paid feature)
- Multi-staff support: owner can invite managers/staff with scoped permissions

#### Admin (web, internal)
- Operations console: live orders map, stuck orders, on-call alerts
- Restaurant onboarding queue (approve/reject KYC + documents)
- Delivery-agent onboarding queue (approve/reject KYC)
- User support: search any order/customer/restaurant, open tickets, issue refunds, ban users
- Financial: reconcile daily settlements to restaurants and drivers
- Catalog moderation: flag inappropriate menu items, photos, restaurant names
- Promotions: platform-wide coupons (welcome bonus, "free delivery weekend"), referral programs
- Analytics: GMV, take rate, cohort retention, churn, NPS

### 9b.2. Service decomposition

Today's 5 services cover the *order-flow spine*. A Foodpanda-like system needs ~15 services. Below is the proposed map — additions in **bold**.

| Service | Owns | Why it's its own service |
|---|---|---|
| user-service | identity, auth, profile, addresses, payment methods (tokens only) | already exists |
| restaurant-service | restaurants, menus, items, modifiers, hours, zones | already exists |
| order-service | orders, items, state machine, cart | already exists (cart is the addition) |
| payment-service | charges, refunds, payout records, provider webhooks | already exists (skeleton); needs real Stripe/SSLCommerz |
| notification-service | email, SMS, push delivery + templates + preferences | already exists (skeleton); needs real providers |
| api-gateway | edge auth, route table, rate limiting, request-id | already exists |
| **delivery-service** | delivery agents, assignment, location pings, proof-of-delivery, earnings | the assignment algorithm + geo data is large enough to deserve its own service and DB |
| **search-service** | restaurant + item search and discovery; geo-aware; Elasticsearch/Meilisearch | search needs a different storage engine than the write side (CQRS) |
| **promo-service** | coupons, promotions, loyalty, referral tracking, discount calculation | promo logic is invasive and changes often — isolate it |
| **review-service** | ratings + reviews for restaurants, items, drivers, customers | independent write/read pattern, separate moderation flow |
| **catalog-media-service** | menu/restaurant image upload, optimization, CDN URLs | object-store-shaped, not relational — different concerns |
| **settlement-service** | nightly batch: aggregate orders → compute restaurant payouts and driver earnings → produce a payout file | batch-shaped, runs on a schedule, doesn't belong inside payment-service's request-response code |
| **audit-service** | append-only audit log for every money-touching or auth-touching event | regulatory; consume events; never delete |
| **admin-bff** | back-end-for-frontend for the admin dashboard; aggregates across services | optional; or admin talks to services directly with `ADMIN` role |
| **support-service** *(optional)* | tickets, dispute workflow, customer-support inbox | likely v2 |

The "BFF" pattern (one back-end per client surface) becomes worth it once the four actor apps diverge enough that one gateway route table starts feeling like five different APIs glued together. A reasonable starting point: keep one gateway, add `customer-bff` / `owner-bff` / `driver-bff` / `admin-bff` only when the duplication hurts.

### 9b.3. Event catalog (target)

Today: 4 events (`order.created`, `payment.succeeded`, `payment.failed`, `order.confirmed`). Target catalog at marketplace scale — same RabbitMQ topic exchange, more topics:

| Domain | Events |
|---|---|
| order | `order.created`, `order.confirmed`, `order.preparing`, `order.ready_for_pickup`, `order.picked_up`, `order.delivered`, `order.cancelled`, `order.refunded` |
| payment | `payment.attempted`, `payment.succeeded`, `payment.failed`, `payment.refunded`, `payment.chargeback_received` |
| delivery | `delivery.offered`, `delivery.accepted`, `delivery.declined`, `delivery.agent_assigned`, `delivery.agent_arrived_restaurant`, `delivery.agent_picked_up`, `delivery.agent_arrived_customer`, `delivery.completed`, `delivery.failed` |
| restaurant | `restaurant.created`, `restaurant.approved`, `restaurant.suspended`, `menu.item.changed`, `menu.item.sold_out` |
| user | `user.registered`, `user.kyc_submitted`, `user.kyc_approved`, `user.suspended` |
| promo | `promo.applied`, `promo.expired` |
| review | `review.posted`, `review.flagged` |
| settlement | `settlement.run.started`, `settlement.run.completed`, `payout.queued`, `payout.completed` |

Every event must carry `eventId`, `occurredAt`, `correlationId` (= the original request id), and a versioned payload (`v: 1`).

### 9b.4. State machines (the real expansion)

Today's order has 7 states. The marketplace introduces several state machines that interact via events.

**Order** (extended)
```
DRAFT → PLACED → AWAITING_PAYMENT → CONFIRMED → PREPARING → READY_FOR_PICKUP
       → OUT_FOR_DELIVERY → DELIVERED
also: CANCELLED (from PLACED/AWAITING_PAYMENT/CONFIRMED), REFUNDED (from DELIVERED)
```

**Delivery assignment** (new)
```
OFFERED → ACCEPTED → EN_ROUTE_TO_RESTAURANT → AT_RESTAURANT → PICKED_UP
        → EN_ROUTE_TO_CUSTOMER → AT_CUSTOMER → COMPLETED
also: DECLINED, EXPIRED (offer timed out), CANCELLED, FAILED
```

**Restaurant onboarding** (new)
```
DRAFT → SUBMITTED → UNDER_REVIEW → APPROVED → ACTIVE
                              → REJECTED (with reason)
also from ACTIVE: SUSPENDED, OFFBOARDED
```

**Delivery-agent onboarding** (new)
```
REGISTERED → KYC_PENDING → KYC_UNDER_REVIEW → APPROVED → ACTIVE
                                       → REJECTED
also: SUSPENDED, OFFBOARDED
```

**Payout** (new)
```
PENDING → QUEUED → IN_FLIGHT → SETTLED   (also: FAILED → REQUEUED / WRITTEN_OFF)
```

Each machine lives in **one** service and that service is the *only* writer; everyone else reacts via events. Same pattern as `order-status.ts` today.

### 9b.5. Data ownership (database-per-service stays)

The "one DB per service" rule survives marketplace scale; the count grows:

```
foodrush_users         user-service
foodrush_restaurants   restaurant-service (+ menus, items, modifiers, zones, hours)
foodrush_orders        order-service (+ cart, items, status history)
foodrush_payments      payment-service (+ refunds, provider webhooks log)
foodrush_notifications notification-service (+ templates, delivery receipts)
foodrush_delivery      delivery-service (+ agents, assignments, location_pings, earnings)
foodrush_search        search-service (read-store, denormalized — Elasticsearch/Meilisearch)
foodrush_promo         promo-service (+ coupons, campaigns, usages)
foodrush_reviews       review-service
foodrush_media         catalog-media-service (metadata; objects in S3/MinIO)
foodrush_settlement    settlement-service (+ payout batches)
foodrush_audit         audit-service (append-only)
```

Cross-service joins are forbidden — services denormalize what they need from events (e.g. search-service stores its own copy of restaurant name + cuisine, updated when `menu.item.changed` fires).

### 9b.6. New patterns the marketplace forces

| Pattern | Where it shows up | Why it's required |
|---|---|---|
| **Outbox + relay** ✅ | every service that publishes events touching money or order state | atomic "commit DB + publish event"; today's `publish()` is best-effort — Phase 9 landed this for order + payment services |
| **Idempotent consumers** ✅ | every event handler | message redelivery is normal; charging twice is unacceptable — Phase 9 added `ProcessedEvent` dedup in payment, notification, and order-saga handlers |
| **Idempotency keys on writes** ✅ (POST /orders) | `POST /orders`, `POST /payments`, `POST /deliveries/:id/accept` | double-tap on mobile is constant — Phase 9 wired the `Idempotency-Key` header on `POST /orders`; other write surfaces can follow the same middleware |
| **Saga timeouts** | a CONFIRMED order with no driver assignment in 5 min must trigger compensation | today the saga is purely event-reactive |
| **Read models / CQRS** | search-service, "my orders" listing, owner kitchen display | the write store is wrong-shaped for these queries |
| **Geo indexing** | delivery-service (agent positions), restaurant-service (delivery zones), search-service (restaurants near me) | a normal SQL query can't do "agents within 3 km of this restaurant who are ONLINE and not currently on a job" cheaply |
| **WebSockets / Server-Sent Events** | live order tracking, kitchen display, driver location streaming | polling is bad UX and load |
| **Rate limiting + bot protection** | gateway + auth endpoints | brute-force login, scraping, abuse |
| **Multi-tenant authorization** | every service that touches restaurant or owner data | "owner can only see their own restaurant's orders" — non-trivial to enforce uniformly |
| **Outbound webhook delivery** | notification-service → email/SMS providers, payment-service → bank webhook callers | retry + DLQ for outbound, not just inbound |

### 9b.7. Cross-cutting concerns to add up-front

The earlier the better — retrofitting hurts.

- **Distributed tracing** ✅: OpenTelemetry auto-instrumentations (http/express/prisma/amqplib) in every service + gateway, exporting OTLP/HTTP to Tempo; traceparent flows over both HTTP and AMQP headers so a `POST /orders` flame graph spans gateway → order → user/restaurant → broker → payment → notification with each Prisma query and HTTP retry visible. *(landed as Phase 17c)*
- **Centralized logs** ✅: each container emits JSON to stdout via Pino, Promtail ships to Loki, Grafana queries. *(landed as Phase 17a)*
- **Metrics** ✅: Prometheus + Grafana; per-service RED metrics (Rate, Errors, Duration). Business metrics (orders/min, GMV/min, driver utilization) still to come. *(landed as Phase 17b)*
- **Feature flags**: small homegrown service or a vendor (LaunchDarkly/Unleash). Critical for staged rollouts and kill switches.
- **Secrets**: HashiCorp Vault or cloud-native (AWS Secrets Manager / GCP Secret Manager); `JWT_SECRET: dev-secret-change-me` is a placeholder only.
- **CI/CD**: GitHub Actions / GitLab CI; one pipeline per service; `prisma migrate deploy` in the release step.
- **Container orchestration**: docker-compose for dev; Kubernetes (or ECS) for prod with HPA on each service.

### 9b.8. Active roadmap — three skill-focused phases

The 13-phase marketplace plan above is the **full** picture. Most of it (Phases 10, 11, 14, 15, 16, 18, 19, 20 — the customer history UI, owner onboarding, reviews, promos, settlements, admin dashboard, live tracking, compliance) is *business-feature* work that reuses patterns we already have. The phases below are the **engineering-skill** subset — each teaches a pattern that doesn't depend on the food-ordering domain and that production systems get wrong constantly.

| Phase | Theme | What it teaches | Status |
|---|---|---|---|
| **8** | **Authorization** — RBAC + ownership + gateway rate-limit | header-driven authz, per-resource ownership checks, sliding-window rate limiting | ✅ done |
| **9** | **Outbox + idempotency** — atomic event publish, idempotency keys, idempotent consumers | ✅ done — order-service + payment-service write an `OutboxEvent` row in the **same DB tx** as the business write ([outbox.ts](../services/order-service/src/events/outbox.ts), [orders.service.ts](../services/order-service/src/services/orders.service.ts), [payment-service/handlers.ts](../services/payment-service/src/events/handlers.ts)); a background **relay** drains pending rows to RabbitMQ and stamps `sentAt` ([relay.ts](../services/order-service/src/events/relay.ts)); every event carries a stable `eventId` (UUID, AMQP `messageId`); every consumer (payment, notification, order saga) records the inbound `eventId` in `ProcessedEvent` inside the same tx as its side-effect — a redelivered `order.created` unique-conflicts and skips, a redelivered `payment.succeeded` is a noop ([handlers.ts](../services/order-service/src/events/handlers.ts), [confirmAndAnnounce](../services/order-service/src/services/orders.service.ts)); the saga compensation path uses the same idempotent shape; `POST /orders` accepts an **`Idempotency-Key` header** scoped by `(key, caller, method, path)` — replays cache, cross-caller reuse → 422 ([idempotency.ts](../services/order-service/src/middlewares/idempotency.ts)). |
| **17a** | **Observability — structured logs (Loki + Promtail + Grafana)** | central log search UI keyed off `service` / `level` / `requestId` labels; no more `docker compose logs \| grep` | ✅ done — every service emits one JSON line per record via Pino ([order-service logger.ts](../services/order-service/src/observability/logger.ts)) and threads `requestId` through both sync and async hops via `AsyncLocalStorage`; correlation-id middleware seeds the store at the request edge ([correlation-id.ts](../services/order-service/src/middlewares/correlation-id.ts)) and the RabbitMQ consumer re-seeds it from the AMQP header so saga logs also carry the id ([consumer.ts](../services/order-service/src/events/consumer.ts)); `docker compose up` starts Loki + Promtail (docker-socket SD, JSON parse, lifts `level`/`requestId` to indexed labels) + Grafana with the Loki datasource pre-provisioned, anonymous admin on `http://localhost:3000` ([infra/](../infra/)). |
| **17b** | **Observability — metrics (Prometheus + RED dashboards)** | per-service RED (Rate, Errors, Duration), platform health at a glance | ✅ done — every service exposes `/metrics` in Prometheus text format ([order-service metrics.ts](../services/order-service/src/observability/metrics.ts)) with its own `Registry` instance (so test counts don't bleed), plus default Node process metrics (`nodejs_*`); HTTP middleware records `http_requests_total{method,route,status}` and `http_request_duration_seconds` AFTER Express matches the route (so the `route` label is the template `/orders/:id`, not the concrete URL — cardinality stays bounded); RabbitMQ consumers record `event_processing_duration_seconds{event,outcome}` on success **and** failure ([consumer.ts](../services/order-service/src/events/consumer.ts)) so async breakage isn't invisible; the gateway uses the matched route-table prefix (`/orders`, `/auth`, …) as the `route` label since it's a streaming proxy with no Express router ([gateway/metrics.ts](../gateway/src/observability/metrics.ts)); `docker compose up` adds `prometheus` (5s scrape, 15d retention, [infra/prometheus/prometheus.yml](../infra/prometheus/prometheus.yml)) and a pre-provisioned Grafana RED dashboard ([infra/grafana/provisioning/dashboards/red.json](../infra/grafana/provisioning/dashboards/red.json)) showing per-service rate, error %, p50/p95 HTTP latency, and event-processing p95 — filterable by service via the `$service` template variable. |
| **17c** | **Observability — traces (OpenTelemetry + Tempo)** | flame graphs across services, the gold standard for "where did the time go" | ✅ done — every service + the gateway loads `observability/tracing.ts` at the top of `server.ts` ([order-service tracing.ts](../services/order-service/src/observability/tracing.ts), [gateway tracing.ts](../gateway/src/observability/tracing.ts)); `@opentelemetry/sdk-node` + auto-instrumentations patch http, express, amqplib, and `@prisma/client` at module-load time, so an inbound request creates a server span, outbound `http.request()` injects W3C `traceparent`, and AMQP publish/consume propagates `traceparent` as a message header — meaning the trace continues through both the sync hop (`order → user/restaurant`) AND the async hop (`order → broker → payment/notification`). Spans ship over OTLP/HTTP to a new `foodrush-tempo` container ([infra/tempo/tempo.yml](../infra/tempo/tempo.yml)) listening on 4318. The Pino logger reads the live span via `trace.getSpan(context.active())` and adds `traceId`/`spanId` to every JSON line ([order-service logger.ts](../services/order-service/src/observability/logger.ts)); Promtail already lifts `traceId` to a Loki label (Phase 17a), so the new Grafana Tempo datasource ([infra/grafana/.../tempo.yml](../infra/grafana/provisioning/datasources/tempo.yml)) deep-links span → Loki logs AND log line → Tempo flame graph. A pre-provisioned `Foodrush — Distributed Traces` dashboard ([infra/grafana/.../traces.json](../infra/grafana/provisioning/dashboards/traces.json)) lists recent traces + a "slow (>200ms)" filter. |

**Queued next** (after 8/9/17 — each is its own focused session, not bundled into the same diff):

| Phase | Why it's queued, not deferred |
|---|---|
| **12 — delivery-service** | New service: agents + KYC state machine, online/offline, Postgres `earthdistance` or Redis `GEO` for nearest-driver assignment, location pings, assignment state machine. Plan: simulate drivers with a script — don't build a driver app. ~1 dedicated session. |
| **13 — search-service (CQRS)** | New read-only service backed by Meilisearch. Consumes `restaurant.created`, `menu.item.changed`, `restaurant.approved`. Read-store denormalization. ~1 dedicated session. |
| **19 — live tracking (WebSockets/SSE)** | Small. Order status push to customers + driver location stream. Fits in a half-session after 12 lands. |
| **20 — audit + secrets + backups** | `audit-service` as an append-only consumer of every money/auth/state-change event. Vault/SSM-style secret loading. PITR-ready `pg_basebackup`. ~1 dedicated session. Worth doing **last** so it covers everything 8–19 built. |

Deferred (revisit only if this becomes more than a practice project):

| Phase | Reason |
|---|---|
| 10 — order history + receipts | CRUD on existing models; no new pattern |
| 11 — restaurant onboarding | another state machine (already learned) |
| 14 — reviews | CRUD |
| 15 — promos | business rules |
| 16 — settlement | cron + reporting |
| 18 — admin dashboard | frontend work |

Total active scope: **~5–6 weeks** for 8 + 9 + 17 alone; **~3 months** if 12, 13, 19, 20 land after that. The first three are foundational — every queued phase assumes authz, reliable events, and observability exist. After all seven land, the codebase covers every pattern a senior backend engineer is expected to have hands-on experience with. Continuing past that point teaches *more food-ordering features*, not more *engineering*.

### 9b.8a. Product-feature roadmap — Foodpanda-clone MVP (Blocks A–I) ✅ COMPLETE

The engineering-skill roadmap above (§9b.8) covers the *patterns* a senior backend engineer is graded on. This section covers the **product features** that make the running system *recognizable* as a Foodpanda clone — what a non-engineer reviewer (recruiter, hiring manager) sees when they walk through the API end-to-end.

**Status:** All 9 blocks (A through I) are implemented and tested. The 14-step end-to-end flow at the bottom of this section runs through the actual API.

The two roadmaps are **parallel tracks, not a sequence**: every block below sits on top of Phases 0–9 + 17a/b/c (already done) and Phase 12 (delivery-service, which Block E *is*).

**Explicit scope cuts:**
- No frontend — this stays API-only. Postman collection + Grafana screenshots are the deliverable surface.
- No real payments — the fake `payment-service` is *better* than Stripe here because random failures drive the saga compensation path that's the engineering highlight.
- No KYC / approval gates for owner or driver onboarding — `RESTAURANT_OWNER` and `DELIVERY_AGENT` self-register via `POST /auth/register` (already supported). Manual approval is out of scope and queued in deferred Phase 11.
- Live tracking is **WebSocket-based** (proper push, not polling). This is what Phase 19 in §9b.8 was reserved for; Block F lands it as part of the MVP track instead.

| Block | Feature | What it adds | New service? | Effort |
|---|---|---|---|---|
| **A** | Customer profile + saved addresses | `Address` model on user-service with `userId → many addresses`; `POST /users/me/addresses`, `GET /users/me/addresses`, `DELETE /users/me/addresses/:id`. Order body now references `addressId` instead of carrying inline address fields. | no | XS (~0.5d) |
| **B** | Restaurant categories + browse filters | `MenuItemCategory` model on restaurant-service (categories are owned by a restaurant — same `restaurantId`); `GET /restaurants` accepts `?cuisine`, `?openNow`, `?minRating` query params. Filter behaviour validated by unit tests on the controller, not the DB layer. | no | S (~1d) |
| **C** | Server-side cart | New `Cart` + `CartItem` models on order-service (because cart already knows about menu items and prices via `restaurantId`). `POST /cart/items`, `PATCH /cart/items/:id`, `DELETE /cart/items/:id`, `GET /cart`. `POST /orders` no longer takes an items array — it takes a `cartId` and atomically converts the cart into an Order (cart cleared in the same tx). Carts have a `customerId` + a `restaurantId` (one restaurant per cart — a Foodpanda invariant); switching restaurants clears the cart with a `409` response unless `force=true`. | no | S (~2d) |
| **D** | Extended order lifecycle | Adds states between CONFIRMED and resolution: `CONFIRMED → PREPARING → READY_FOR_PICKUP → OUT_FOR_DELIVERY → DELIVERED`. Each transition has a single endpoint that requires the correct role (owner can move CONFIRMED→PREPARING→READY_FOR_PICKUP; driver moves the rest). Invalid transitions return 409 with `cannot transition order from X to Y`. Status machine is one unit-tested module so transitions stay declarative. | no | S (~1d) |
| **E** | **delivery-service** (NEW microservice, the big one) | New 6th domain service on port `4006`, own database `foodrush_delivery`. Models: `Driver` (with `status: OFFLINE \| ONLINE \| ASSIGNED \| PICKING_UP \| DELIVERING`, current `lat`/`lng`), `Assignment` (`orderId`, `driverId`, `state: OFFERED \| ACCEPTED \| DECLINED \| EXPIRED`). Endpoints: `POST /drivers/online` (publishes location), `POST /drivers/offline`, `POST /drivers/location` (heartbeat), `POST /assignments/:id/accept`, `POST /assignments/:id/decline`. Consumes `order.confirmed` → naive nearest-driver query via Haversine distance over online drivers (no PostGIS — Node-side calc with a small online-driver set is fine for the learning project; can swap for `earthdistance` later). Publishes `delivery.assigned`, `delivery.picked_up`, `delivery.delivered`. The order-service saga consumes those and advances state. **This block is where Phase 12 from §9b.8 actually lands.** | **yes** | M (~5d) |
| **F** | **Live order tracking via WebSocket** | order-service exposes a `/orders/:id/live` WebSocket. The gateway verifies the JWT on the HTTP upgrade (same algo pin as the HTTP auth middleware), strips client-sent identity headers, mints `x-user-id`/`x-user-role`, and pipes the TCP stream to order-service via `attachWebSocketProxy`. order-service's `live-server` checks ownership against the order's `customerId` (or ADMIN), sends an initial snapshot, then subscribes to the in-process `liveBus` (Node EventEmitter — single-replica scope; the swap to Redis pub/sub or NATS is documented in the file). Status events fan out from every saga writer: `updateStatus`, `confirmAndAnnounce`, `advanceFromDeliveryEvent`, `cancelFromPaymentFailure`. This block is where Phase 19 from §9b.8 actually lands. | no (extends order-service) | M (~3d) |
| **G** | Ratings | `Rating` model on order-service (the order knows everyone — customer, restaurant, driver — so this is the cheapest home). `POST /orders/:id/rate` accepts `{ restaurantRating, driverRating, comment? }`, only callable by the order's customer, only after `DELIVERED`. Aggregate restaurant + driver ratings exposed via lightweight read endpoints — not denormalized into a read store (that's Phase 13 / search-service when it lands). | no | S (~0.5d) |
| **H** | Restaurant owner "kitchen display" endpoints | New owner-scoped routes on order-service: `GET /restaurants/:id/orders?status=CONFIRMED` (only the restaurant's own orders, ownership enforced), `POST /orders/:id/ack` (CONFIRMED → PREPARING), `POST /orders/:id/ready` (PREPARING → READY_FOR_PICKUP). No UI — the API is the deliverable; tablet-vendor pretends to be a customer of the API. | no | S (~1d) |
| **I** | Customer-visible notifications (read API) | notification-service already writes rows for every event (Phase 3+); this block exposes them: `GET /notifications` (unread first), `POST /notifications/:id/read`. No push (FCM/APNs) — the WebSocket from Block F covers the real-time push slot. | no | XS (~0.5d) |

**Block order (with explicit dependencies):**

```
D (lifecycle) ──► E (delivery) ──► F (websocket)  ──► H (kitchen)
                       │
A (addresses) ─────────┤                              C (cart)
B (categories) ────────┤                              G (ratings)
                       │                              I (notif read)
                       └──► (everything else)
```

- **D first** — every later block references the new states. Implementing them out of order means refactoring the state machine twice.
- **A + B + G + I in parallel** — small, isolated, independent CRUD additions.
- **E second-tier** — biggest block, needs D's states. Its own focused session.
- **C + H + F** — wire the customer journey together once D + E exist.

**Total backend MVP scope: ~14 working days.** Each block is one commit (per service touched), tested before the next block starts. No frontend.

**Validation contract** — when Blocks A–I are all complete, this end-to-end flow works via curl + a WebSocket client:

1. Customer `POST /auth/register` → JWT
2. `POST /users/me/addresses` → save home address
3. `GET /restaurants?cuisine=Italian&openNow=true` → filtered list
4. `GET /restaurants/:id` → menu, grouped by category
5. `POST /cart/items` → add 3 items
6. `POST /orders` with `cartId` + `addressId` → order created, saga starts, `Idempotency-Key` honoured
7. Customer opens WebSocket `/orders/:id/live` → gets a live stream of status events
8. (Simulated) driver `POST /drivers/online` → Block E assigns them
9. Driver `POST /assignments/:id/accept` → order goes to OUT_FOR_DELIVERY
10. Owner `POST /orders/:id/ack` → order goes to PREPARING (out of band — owner doesn't block customer)
11. Driver `POST /assignments/:id/picked_up` → order → OUT_FOR_DELIVERY
12. Driver `POST /assignments/:id/delivered` → order → DELIVERED, WebSocket closes
13. Customer `POST /orders/:id/rate` → restaurant + driver get a rating
14. Customer `GET /notifications` → sees every transition as a row, can mark read

### 9b.9. What this **doesn't** address (be honest)

Topics deliberately left for "v2 / when we hit them":
- **Dynamic pricing / surge** for delivery during high demand
- **Recommendation engine** (ML-driven home feed)
- **Multi-region / multi-city** ops (one DB and one gateway won't last beyond a few hundred thousand orders/month)
- **Live chat** between customer ↔ driver ↔ support
- **Driver fraud detection** (fake deliveries, GPS spoofing)
- **Restaurant ghost-kitchen / multi-brand** support
- **B2B / corporate accounts**, group ordering, scheduled orders, subscriptions

These are real businesses-within-the-business at marketplace scale; mention them so nobody pretends they're "just a feature."

### 9b.10. Architectural rules that survive scale

A few non-negotiables to lock in *now*, while the system is small enough to change cheaply:

1. **DB-per-service stays.** Cross-service queries are denormalizations driven by events.
2. **The gateway is the only ingress.** No service ever publishes a host port. Internal calls use the compose/k8s network.
3. **Edge auth, downstream trust.** Gateway verifies JWTs; services trust `x-user-id` / `x-user-role`. Spoofed identity headers are always stripped.
4. **Every write that publishes an event must use the outbox.** No silent event loss.
5. **Every consumer must be idempotent.** Replay is normal.
6. **Money is integer cents (or paisa). No floats. Ever.** Already true today; keep it true.
7. **`correlationId` flows through every hop, sync and async.** Already true; keep it true.
8. **State machines live in exactly one service.** Other services react via events, never write directly.
9. **No service deletes audit-relevant data.** Soft-delete or event-sourced where compliance demands it.
10. **The route table in `gateway/services.json` is the public API contract.** Internal endpoints must not appear there.

---

## 10. Open decisions

- ~~**Auth:** start with `role` only (no passwords/JWT) to keep Phase 0 simple, add real auth later?~~ → **decided:** promoted to its own slot — Phase 7 in §9. Today's services rely on a `role` field but are otherwise unauthenticated; real passwords + JWT + gateway-verified identity headers land after the api-gateway exists.
- **Delivery:** model delivery as a `role` on User for now, or a separate delivery-service later?
- ~~**Notification DB:** start with console logs (no DB) and add a table only if needed?~~ → **decided:** went DB-backed from the start. The `foodrush_notifications` database holds a `Notification { id, type, recipient, payload, sentAt, … }` row per event so we can inspect "what was supposed to be sent" without grepping container logs. Fake send = leaving `sentAt` null until something marks it.
