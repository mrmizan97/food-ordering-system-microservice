// Block C — input contracts for the /cart surface.
import { z } from 'zod'

// `restaurantId` is required so the service can validate the "one restaurant
// per cart" invariant up front. Adding an item from restaurant B to a cart
// already holding restaurant A's items returns 409 unless force=true (the
// controller reads ?force off the query string, not the body).
export const addCartItemSchema = z.object({
  restaurantId: z.number().int().positive(),
  menuItemId: z.number().int().positive(),
  quantity: z.number().int().positive(),
})

// PATCH /cart/items/:id — quantity is the only field that changes; setting it
// to 0 deletes the row (handled in the service).
export const updateCartItemSchema = z.object({
  quantity: z.number().int().nonnegative(),
})

// POST /cart/checkout — convert the active cart into an Order. addressId is
// REQUIRED in the request body so the user-service Address scoping (block A)
// stays the single source of truth for delivery destination.
export const checkoutCartSchema = z.object({
  addressId: z.number().int().positive(),
})

export type AddCartItemInput = z.infer<typeof addCartItemSchema>
export type UpdateCartItemInput = z.infer<typeof updateCartItemSchema>
export type CheckoutCartInput = z.infer<typeof checkoutCartSchema>
