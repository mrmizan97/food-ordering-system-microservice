// input validation contracts — single source of truth for shapes coming over HTTP
import { z } from 'zod'

// `type` is intentionally an open string (not z.enum) — the architecture treats it as the event
// name (e.g. "order.created"), and new event kinds shouldn't require a schema change here.
export const createNotificationSchema = z.object({
  type: z.string().min(1),
  recipient: z.string().min(1),
  payload: z.record(z.unknown()).optional(),
  sentAt: z.coerce.date().optional(),
})

export const updateNotificationSchema = z.object({
  type: z.string().min(1).optional(),
  recipient: z.string().min(1).optional(),
  payload: z.record(z.unknown()).optional(),
  // accept ISO strings + Date, and allow null to "unsend" (rare, but symmetric with the column being nullable)
  sentAt: z.coerce.date().nullable().optional(),
})

export type CreateNotificationInput = z.infer<typeof createNotificationSchema>
export type UpdateNotificationInput = z.infer<typeof updateNotificationSchema>
