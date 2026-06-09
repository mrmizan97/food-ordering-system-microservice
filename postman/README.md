# Postman / API collection

Global collection for the food-ordering microservices. Each service is a top-level folder; add new ones (order-service, restaurant-service, …) alongside `user-service` as they come online.

## Import into Postman
1. Open Postman → **Import** → drop `food-ordering.postman_collection.json`.
2. Open the collection → **Variables** tab. Defaults:
   - `userServiceUrl` = `http://localhost:4001`
   - `userId` = (auto-filled by the **Create user** request)
3. Start the service in another terminal:
   ```bash
   cd services/user-service
   npm run dev
   ```
4. Run the requests top-to-bottom. `Create user` stores the new id in `{{userId}}`, so `Get`, `Update`, `Delete` just work.

## Run the whole collection from CLI
```bash
npx -y newman run postman/food-ordering.postman_collection.json
```

## Conventions
- Use folders per service, not per resource.
- Set defaults via collection variables, not hardcoded URLs.
- Put any id that downstream requests need into a collection variable from a test script (see `Create user`).
