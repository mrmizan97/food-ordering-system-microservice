# Postman / API collection

Global collection for the food-ordering microservices. Two ways to use it:

- **`api-gateway (end-to-end)`** — hits everything through the gateway on `:4000`. This is the realistic flow: auth, JWT, fan-out, RabbitMQ saga, correlation IDs. Use this first.
- **`user-service` / `restaurant-service` / `order-service` / `payment-service` / `notification-service`** — per-service folders that talk to each service's own port (4001–4005). Useful when one service is down and you want to poke at another in isolation.

## Import

### Postman desktop
1. Open Postman → **Import** → drop `food-ordering.postman_collection.json`.
2. Select the collection → **Variables** tab. Defaults are pre-filled:
   - `gatewayUrl` = `http://localhost:4000`
   - `userServiceUrl` … `notificationServiceUrl` for direct-port access
   - `userEmail`, `userPassword`, `token`, `userId`, `orderId`, … all auto-filled by the test scripts as you run requests

### Hoppscotch (web or desktop)
1. **Collections** → **Import** → **Postman Collection v2.x** → pick `food-ordering.postman_collection.json`.
2. Open **Environment** → make sure `gatewayUrl` is set. Hoppscotch reads collection variables, but if a variable shows up empty, copy it into a Hoppscotch environment with the same name.
3. The `pm.collectionVariables.set(...)` calls in the test scripts work in Hoppscotch v2024+; on older versions, replace them by hand or just paste the response value into the variable.

### Bruno
1. **Import** → **Postman Collection** → pick the file. Bruno converts the v2.1 schema on the fly.

## Run the gateway end-to-end flow

Start the stack first:

```bash
docker compose up -d
docker compose logs -f      # leave this open in another terminal
```

Then run the `api-gateway (end-to-end)` folder top-to-bottom:

1. **Gateway health** — sanity check (`:4000/health` returns `ok`).
2. **Register** — creates a fresh user with a per-run email (so re-runs don't 409). Stashes `userId`.
3. **Login** — stashes the JWT into `{{token}}`. Every subsequent request uses `Authorization: Bearer {{token}}`.
4. **Me** — `GET /users/{{userId}}` proves the token works and that `passwordHash` is stripped.
5. **Unauthorized** — calls `/users` with no token; expects 401. Proves the gateway is actually gating.
6. **Spoof attempt** — sends a forged `x-user-id: 99999` header. The gateway must strip it and replace with the value from the JWT. Inspect the central log to confirm downstream saw your real id, not `99999`.
7. **Create restaurant + Create menu item** — populates `restaurantId` and `menuItemId`.
8. **Create order** — the big one. Stamps a random `x-request-id` (logged to the Postman console), receives a 201, and kicks off:
   - HTTP fan-out: order → user, order → restaurant
   - Event fan-out via RabbitMQ: `order.created` → payment + notification
   - Saga: payment publishes `payment.succeeded` → order flips to `CONFIRMED` → publishes `order.confirmed` → notification logs another row
9. **Get order (poll)** — re-run a couple of times; status walks `PENDING → AWAITING_PAYMENT → CONFIRMED`.
10. **List notifications / List payments** — verify the saga side-effects landed.
11. **Invalid token / Unknown route** — negative tests.

## Trace one request across all services

The `Create order` request prints its `x-request-id` to the Postman console. Copy it and grep the central log:

```bash
docker compose logs --no-color | grep <request-id>
```

You'll see the same id flow through gateway → order → user → restaurant → payment → notification. That's the Phase 5 correlation-ID lesson in action.

## Run the whole collection from CLI

```bash
npx -y newman run postman/food-ordering.postman_collection.json
```

Newman will execute every folder, including the gateway end-to-end. Add `--folder "api-gateway (end-to-end)"` to run only that flow.

## Conventions

- One folder per service, plus the gateway folder for end-to-end flows.
- URLs come from collection variables (`{{gatewayUrl}}`, `{{userServiceUrl}}`, …), never hardcoded.
- Any id another request needs is captured in a test script via `pm.collectionVariables.set(...)`.
- New gateway-routed requests always carry `Authorization: Bearer {{token}}`. The only public routes are `/auth/register` and `/auth/login`.
