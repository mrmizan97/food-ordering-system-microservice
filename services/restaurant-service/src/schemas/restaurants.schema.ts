// input validation contracts — single source of truth for shapes coming over HTTP
import { z } from 'zod'

const latitude = z.number().gte(-90).lte(90)
const longitude = z.number().gte(-180).lte(180)

export const createRestaurantSchema = z.object({
  ownerId: z.number().int().positive(),
  name: z.string().min(1),
  address: z.string().min(1),
  cuisine: z.string().min(1).optional(),
  lat: latitude.optional(),
  lng: longitude.optional(),
  isOpen: z.boolean().optional(),
})

export const updateRestaurantSchema = z.object({
  name: z.string().min(1).optional(),
  address: z.string().min(1).optional(),
  cuisine: z.string().min(1).nullable().optional(),
  lat: latitude.nullable().optional(),
  lng: longitude.nullable().optional(),
  isOpen: z.boolean().optional(),
})

// Block B — query-string filter contract for GET /restaurants. zod parses the
// strings off req.query (everything is a string in HTTP) and coerces to the
// right types so the service receives clean primitives.
export const listRestaurantsFilterSchema = z.object({
  cuisine: z.string().min(1).optional(),
  openNow: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  minRating: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return undefined
      const n = Number(v)
      if (!Number.isFinite(n) || n < 0 || n > 5) {
        ctx.addIssue({ code: 'custom', message: 'minRating must be between 0 and 5' })
        return undefined as never
      }
      return n
    }),
})

export type CreateRestaurantInput = z.infer<typeof createRestaurantSchema>
export type UpdateRestaurantInput = z.infer<typeof updateRestaurantSchema>
export type ListRestaurantsFilter = z.infer<typeof listRestaurantsFilterSchema>
