// Block A — input contracts for the /users/me/addresses surface.
//
// Address writes are always scoped to the caller (no /users/:userId/addresses
// route exists), so we never validate a userId in the body — the controller
// reads it from the gateway-minted x-user-id header.
import { z } from 'zod'

// lat/lng are accepted optionally so the customer can drop a pin OR skip it.
// The geo fields are used by delivery-service (block E) for nearest-driver
// assignment — if absent, that block falls back to the city centroid.
const latitude = z.number().gte(-90).lte(90)
const longitude = z.number().gte(-180).lte(180)

export const createAddressSchema = z.object({
  label: z.string().min(1).max(50),
  line1: z.string().min(1),
  line2: z.string().optional(),
  city: z.string().min(1),
  postalCode: z.string().optional(),
  lat: latitude.optional(),
  lng: longitude.optional(),
  isDefault: z.boolean().optional(),
})

// Patches accept the same shape with every field optional; no way to change
// userId via the API surface.
export const updateAddressSchema = createAddressSchema.partial()

export type CreateAddressInput = z.infer<typeof createAddressSchema>
export type UpdateAddressInput = z.infer<typeof updateAddressSchema>
