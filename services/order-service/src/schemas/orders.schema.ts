// input validation contracts — single source of truth for shapes coming over HTTP
import { z } from 'zod'

export const OrderStatus = z.enum([
  'PENDING',
  'AWAITING_PAYMENT',
  'CONFIRMED',
  'PREPARING',
  'READY_FOR_PICKUP',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
])

// the client sends an intent — the order-service trusts NOTHING about price; it fetches
// the current price from the restaurant-service and snapshots it onto the order item.
export const createOrderItemSchema = z.object({
  menuItemId: z.number().int().positive(),
  quantity: z.number().int().positive(),
})

export const createOrderSchema = z.object({
  customerId: z.number().int().positive(),
  restaurantId: z.number().int().positive(),
  items: z.array(createOrderItemSchema).min(1, 'order must contain at least one item'),
})

export const updateOrderStatusSchema = z.object({
  status: OrderStatus,
})

export type CreateOrderInput = z.infer<typeof createOrderSchema>
export type CreateOrderItemInput = z.infer<typeof createOrderItemSchema>
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>
