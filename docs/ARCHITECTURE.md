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

**Current position:** Phases 0–7 complete — the build roadmap is done.

All services pass their full test suites (180 tests total, prisma + amqplib mocked — no DB or broker needed):

| Service | Port | Tests |
|---|---|---|
| user-service | 4001 | 31 (15 crud + 9 auth + 7 /users/me) |
| restaurant-service | 4002 | 25 |
| order-service | 4003 | 63 (31 orders + 5 retry + 7 breaker + 13 http composition + 7 saga) |
| payment-service | 4004 | 21 (17 crud + 4 event handler) |
| notification-service | 4005 | 20 (15 crud + 5 event handler) |
| api-gateway | 4000 | 20 (10 proxy forwarding + correlation id + route matching · 10 edge auth: allowlist, expired/garbage/HS512 tokens, identity forwarding, spoof stripping) |

### Next steps (beyond the roadmap)

The eight-phase roadmap is complete. Natural follow-ups, in rough order of value:

1. **Route-level RBAC.** The gateway now delivers a trustworthy `x-user-role`, but no service consumes it yet — any valid token of any role can hit any endpoint (e.g. a `CUSTOMER` can DELETE `/users/:id`). The next lesson is per-route authorization driven by those headers.
2. **Delivery modelling.** Still an open decision in §10 — `DELIVERY_AGENT` role on User vs a separate delivery-service.

---

## 10. Open decisions

- ~~**Auth:** start with `role` only (no passwords/JWT) to keep Phase 0 simple, add real auth later?~~ → **decided:** promoted to its own slot — Phase 7 in §9. Today's services rely on a `role` field but are otherwise unauthenticated; real passwords + JWT + gateway-verified identity headers land after the api-gateway exists.
- **Delivery:** model delivery as a `role` on User for now, or a separate delivery-service later?
- ~~**Notification DB:** start with console logs (no DB) and add a table only if needed?~~ → **decided:** went DB-backed from the start. The `foodrush_notifications` database holds a `Notification { id, type, recipient, payload, sentAt, … }` row per event so we can inspect "what was supposed to be sent" without grepping container logs. Fake send = leaving `sentAt` null until something marks it.
