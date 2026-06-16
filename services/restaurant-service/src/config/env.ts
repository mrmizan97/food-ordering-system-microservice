// 12-factor config: validated at boot so the service fails fast on misconfiguration
import 'dotenv/config'
import { z } from 'zod'

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(4002),
  DATABASE_URL: z.string().url(),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // Block G — optional: if absent, the service still serves HTTP, it just won't
  // recompute rating aggregates until the broker comes up.
  RABBITMQ_URL: z.string().url().optional(),
})

const parsed = schema.safeParse(process.env)
if (!parsed.success) {
  console.error('Invalid env:', parsed.error.flatten().fieldErrors)
  process.exit(1)
}

export const env = parsed.data
