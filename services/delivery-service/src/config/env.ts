import 'dotenv/config'
import { z } from 'zod'

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(4006),
  DATABASE_URL: z.string().url(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  RABBITMQ_URL: z.string().url().optional(),
  // For looking up the restaurant's lat/lng + customer address when assigning.
  // Optional in tests; required in production via the validated boot path.
  RESTAURANT_SERVICE_URL: z.string().url().default('http://restaurant-service:4002'),
  USER_SERVICE_URL: z.string().url().default('http://user-service:4001'),
  HTTP_CLIENT_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
})

const parsed = schema.safeParse(process.env)
if (!parsed.success) {
  console.error('Invalid env:', parsed.error.flatten().fieldErrors)
  process.exit(1)
}

export const env = parsed.data
