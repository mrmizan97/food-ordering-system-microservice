// input validation contracts — single source of truth for shapes coming over HTTP
import { z } from 'zod'

export const PaymentStatus = z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED'])

export const createPaymentSchema = z.object({
  orderId: z.number().int().positive(),
  amountCents: z.number().int().positive(),
  status: PaymentStatus.optional(),
  provider: z.string().min(1).optional(),
})

export const updatePaymentSchema = z.object({
  // amount/order shouldn't really change after creation; PATCH is mainly status transitions.
  status: PaymentStatus.optional(),
  provider: z.string().min(1).optional(),
})

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>
export type UpdatePaymentInput = z.infer<typeof updatePaymentSchema>
