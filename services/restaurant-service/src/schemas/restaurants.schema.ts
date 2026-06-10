// input validation contracts — single source of truth for shapes coming over HTTP
import { z } from 'zod'

export const createRestaurantSchema = z.object({
  ownerId: z.number().int().positive(),
  name: z.string().min(1),
  address: z.string().min(1),
  isOpen: z.boolean().optional(),
})

export const updateRestaurantSchema = z.object({
  name: z.string().min(1).optional(),
  address: z.string().min(1).optional(),
  isOpen: z.boolean().optional(),
})

export type CreateRestaurantInput = z.infer<typeof createRestaurantSchema>
export type UpdateRestaurantInput = z.infer<typeof updateRestaurantSchema>
