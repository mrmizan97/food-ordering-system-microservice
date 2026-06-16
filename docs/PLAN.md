# Plan — roadmaps for the food-ordering-microservices project

This file holds the **roadmaps** — what we've planned to build, in what order, with what trade-offs. The plan is the *design intent* and stays version-controlled so disagreements have a stable anchor.

- For the design of what already exists, see [ARCHITECTURE.md](ARCHITECTURE.md).
- For "what's actually shipped right now," see [PROGRESS_TRACKER.md](PROGRESS_TRACKER.md).

This split lets each file have one job: architecture stays evergreen; the plan changes when we change direction; the tracker changes every time something lands.

---

## 1. Engineering-skill build roadmap (Phases 0–17c)

The original roadmap. Each phase teaches a pattern that doesn't depend on the food-ordering domain — they transfer to any backend system.

| Phase | Deliverable | New concept learned |
|---|---|---|
| **0** | user-service (CRUD, Postgres, Prisma) | a single raw service, ORM, migrations |
| **1** | restaurant-service + order-service; order calls user & restaurant over HTTP | service-to-service sync calls |
| **2** | kill a dependency mid-order | timeouts, retries, circuit breaker (hand-built) |
| **3** | RabbitMQ; `order.created` → payment, notification | async / event-driven messaging |
| **4** | `payment.failed` → cancel order | saga, eventual consistency |
| **5** | api-gateway, service discovery, correlation-id tracing, central logs | cross-cutting concerns |
| **6** | Dockerfile per service + docker-compose | containerization |
| **7** | passwords, JWT, gateway-verified identity headers | authn/authz, edge security |
| **8** | RBAC + ownership + gateway rate-limit | header-driven authz, per-resource ownership checks, sliding-window rate limiting |
| **9** | Outbox + idempotent consumers + idempotency keys | atomic event publish, idempotency keys, idempotent consumers — the patterns, not real Stripe |
| **17a** | Observability — structured logs (Loki + Promtail + Grafana) | central log search UI keyed off `service` / `level` / `requestId` labels; no more `docker compose logs \| grep` |
| **17b** | Observability — metrics (Prometheus + RED dashboards) | per-service RED (Rate, Errors, Duration), platform health at a glance |
| **17c** | Observability — traces (OpenTelemetry + Tempo) | flame graphs across services, the gold standard for "where did the time go" |

---

## 2. Product-feature roadmap — Foodpanda-clone MVP (Blocks A–I)

This is the **product-feature** track that sits on top of the engineering-skill roadmap. The engineering-skill roadmap above teaches *patterns* a senior backend engineer is graded on. This roadmap covers the **features** that make the running system *recognizable* as a Foodpanda clone — what a non-engineer reviewer (recruiter, hiring manager) sees when they walk through the API end-to-end.

The two roadmaps are **parallel tracks, not a sequence**: every block below sits on top of Phases 0–9 + 17a/b/c and the queued Phase 12 (delivery-service, which Block E *is*).

**Explicit scope cuts:**
- No frontend — this stays API-only. Postman collection + Grafana screenshots are the deliverable surface.
- No real payments — the fake `payment-service` is *better* than Stripe here because random failures drive the saga compensation path that's the engineering highlight.
- No KYC / approval gates for owner or driver onboarding — `RESTAURANT_OWNER` and `DELIVERY_AGENT` self-register via `POST /auth/register`. Manual approval is out of scope and queued in deferred Phase 11.
- Live tracking is **WebSocket-based** (proper push, not polling). This is what Phase 19 in §3 was reserved for; Block F lands it as part of the MVP track instead.

| Block | Feature | What it adds | New service? | Effort |
|---|---|---|---|---|
| **A** | Customer profile + saved addresses | `Address` model on user-service with `userId → many addresses`; `POST /users/me/addresses`, `GET /users/me/addresses`, `DELETE /users/me/addresses/:id`. | no | XS (~0.5d) |
| **B** | Restaurant categories + browse filters | `MenuItemCategory` model on restaurant-service (categories are owned by a restaurant — same `restaurantId`); `GET /restaurants` accepts `?cuisine`, `?openNow`, `?minRating` query params. | no | S (~1d) |
| **C** | Server-side cart | New `Cart` + `CartItem` models on order-service (because cart already knows about menu items and prices via `restaurantId`). `POST /cart/items`, `PATCH /cart/items/:id`, `DELETE /cart/items/:id`, `GET /cart`. `POST /cart/checkout` atomically converts the cart into an Order (cart cleared in the same tx). Carts have a `customerId` + a `restaurantId` (one restaurant per cart — a Foodpanda invariant); switching restaurants clears the cart with a `409` response unless `force=true`. | no | S (~2d) |
| **D** | Extended order lifecycle | Adds states between CONFIRMED and resolution: `CONFIRMED → PREPARING → READY_FOR_PICKUP → OUT_FOR_DELIVERY → DELIVERED`. Each transition has a single endpoint that requires the correct role (owner can move CONFIRMED→PREPARING→READY_FOR_PICKUP; driver moves the rest). Invalid transitions return 409 with `cannot transition order from X to Y`. Status machine is one unit-tested module so transitions stay declarative. | no | S (~1d) |
| **E** | **delivery-service** (NEW microservice) | New 6th domain service on port `4006`, own database `foodrush_delivery`. Models: `Driver` (with `status: OFFLINE \| ONLINE \| ASSIGNED \| PICKING_UP \| DELIVERING`, current `lat`/`lng`), `Assignment` (`orderId`, `driverId`, `state: OFFERED \| ACCEPTED \| DECLINED \| EXPIRED \| PICKED_UP \| DELIVERED`). Endpoints: `POST /drivers/online`, `POST /drivers/offline`, `POST /drivers/location` (heartbeat), `POST /assignments/:id/accept`, `POST /assignments/:id/decline`, `POST /assignments/:id/picked-up`, `POST /assignments/:id/delivered`. Consumes `order.confirmed` → naive nearest-driver query via Haversine distance over online drivers. Publishes `delivery.assigned`, `delivery.picked_up`, `delivery.delivered`, `delivery.unassigned`. The order-service saga consumes those and advances state. **This block is where Phase 12 from §1 actually lands.** | **yes** | M (~5d) |
| **F** | **Live order tracking via WebSocket** | order-service exposes a `/orders/:id/live` WebSocket. The gateway verifies the JWT on the HTTP upgrade (same algo pin as the HTTP auth middleware), strips client-sent identity headers, mints `x-user-id`/`x-user-role`, and pipes the TCP stream to order-service via `attachWebSocketProxy`. order-service's `live-server` checks ownership against the order's `customerId` (or ADMIN), sends an initial snapshot, then subscribes to the in-process `liveBus` (Node EventEmitter — single-replica scope; the swap to Redis pub/sub or NATS is documented in the file). Status events fan out from every saga writer. This block is where Phase 19 from §1 actually lands. | no (extends order-service) | M (~3d) |
| **G** | Ratings | `Rating` model on order-service (the order knows everyone — customer, restaurant, driver — so this is the cheapest home). `POST /orders/:id/rate` accepts `{ restaurantRating, driverRating, comment? }`, only callable by the order's customer, only after `DELIVERED`. Restaurant + driver running averages updated via `order.rated` event consumed by restaurant-service + delivery-service. | no | S (~0.5d) |
| **H** | Restaurant owner "kitchen display" endpoints | New owner-scoped routes on order-service: `POST /orders/:id/ack` (CONFIRMED → PREPARING), `POST /orders/:id/ready` (PREPARING → READY_FOR_PICKUP). No UI — the API is the deliverable; tablet-vendor pretends to be a customer of the API. | no | S (~1d) |
| **I** | Customer-visible notifications (read API) | notification-service already writes rows for every event (Phase 3+); this block exposes them: `GET /notifications/me` (unread first), `POST /notifications/:id/read`. No push (FCM/APNs) — the WebSocket from Block F covers the real-time push slot. | no | XS (~0.5d) |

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
5. `POST /cart/items` → add items
6. `POST /cart/checkout` with `addressId` → order created, saga starts
7. Customer opens WebSocket `/orders/:id/live` → gets a live stream of status events
8. Driver `POST /drivers/online` → Block E assigns them
9. Driver `POST /assignments/:id/accept` → order moves through the lifecycle
10. Owner `POST /orders/:id/ack` → order goes to PREPARING
11. Owner `POST /orders/:id/ready` → READY_FOR_PICKUP
12. Driver `POST /assignments/:id/picked-up` → order → OUT_FOR_DELIVERY
13. Driver `POST /assignments/:id/delivered` → order → DELIVERED
14. Customer `POST /orders/:id/rate` + `GET /notifications/me` → ratings + audit trail

---

## 3. Queued phases (after the MVP closes)

Each is its own focused session, not bundled into the same diff:

| Phase | Why it's queued, not deferred |
|---|---|
| **12 — delivery-service** | New service: agents + KYC state machine, online/offline, Postgres `earthdistance` or Redis `GEO` for nearest-driver assignment, location pings, assignment state machine. Plan: simulate drivers with a script — don't build a driver app. ~1 dedicated session. *(Note: the core of this landed as Block E above; Phase 12's KYC + state-machine sophistication would be the next iteration.)* |
| **13 — search-service (CQRS)** | New read-only service backed by Meilisearch. Consumes `restaurant.created`, `menu.item.changed`, `restaurant.approved`. Read-store denormalization. ~1 dedicated session. |
| **19 — live tracking (WebSockets/SSE)** | Order status push to customers + driver location stream. *(Note: order-status push landed as Block F above; the missing piece is the driver-location WebSocket stream so the customer sees the dot move on a map.)* |
| **20 — audit + secrets + backups** | `audit-service` as an append-only consumer of every money/auth/state-change event. Vault/SSM-style secret loading. PITR-ready `pg_basebackup`. ~1 dedicated session. Worth doing **last** so it covers everything 8–19 built. |

---

## 4. Deferred phases

Revisit only if this becomes more than a practice project:

| Phase | Reason |
|---|---|
| 10 — order history + receipts | CRUD on existing models; no new pattern |
| 11 — restaurant onboarding | another state machine (already learned) |
| 14 — reviews | CRUD |
| 15 — promos | business rules |
| 16 — settlement | cron + reporting |
| 18 — admin dashboard | frontend work |

Total active scope after the MVP: **~5–6 weeks** for 8 + 9 + 17 alone; **~3 months** if 12, 13, 19, 20 land after that. The first three are foundational — every queued phase assumes authz, reliable events, and observability exist. After all seven land, the codebase covers every pattern a senior backend engineer is expected to have hands-on experience with. Continuing past that point teaches *more food-ordering features*, not more *engineering*.
