// 12-factor config: validated at boot so the service fails fast on misconfiguration
import 'dotenv/config'
import { z } from 'zod'

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(4003),
  DATABASE_URL: z.string().url(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // synchronous dependencies the order-service calls at order-creation time
  USER_SERVICE_URL: z.string().url(),
  RESTAURANT_SERVICE_URL: z.string().url(),
  HTTP_CLIENT_TIMEOUT_MS: z.coerce.number().int().positive().default(2000),
  // Phase 2 resilience knobs (see docs/ARCHITECTURE.md §9)
  HTTP_RETRY_MAX_ATTEMPTS: z.coerce.number().int().positive().default(3),
  HTTP_RETRY_BASE_MS: z.coerce.number().int().positive().default(100),
  HTTP_BREAKER_THRESHOLD: z.coerce.number().int().positive().default(5),
  HTTP_BREAKER_COOLDOWN_MS: z.coerce.number().int().positive().default(30_000),
  // Phase 3 — RabbitMQ. Optional: if absent, publishing is skipped (logged only).
  RABBITMQ_URL: z.string().url().optional(),
})

const parsed = schema.safeParse(process.env)
if (!parsed.success) {
  console.error('Invalid env:', parsed.error.flatten().fieldErrors)
  process.exit(1)
}

export const env = parsed.data
