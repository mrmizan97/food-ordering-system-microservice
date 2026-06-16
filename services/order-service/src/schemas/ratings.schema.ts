// Block G — input contract for POST /orders/:id/rate.
import { z } from 'zod'

const star = z.number().int().min(1).max(5)

export const createRatingSchema = z.object({
  restaurantRating: star,
  driverRating: star.optional(),
  comment: z.string().min(1).max(2000).optional(),
})

export type CreateRatingInput = z.infer<typeof createRatingSchema>
