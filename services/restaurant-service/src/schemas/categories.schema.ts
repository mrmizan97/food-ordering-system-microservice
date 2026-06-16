// Block B — input contracts for menu-item categories nested under a restaurant.
import { z } from 'zod'

export const createCategorySchema = z.object({
  name: z.string().min(1).max(60),
  sortOrder: z.number().int().nonnegative().optional(),
})

export const updateCategorySchema = createCategorySchema.partial()

export type CreateCategoryInput = z.infer<typeof createCategorySchema>
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>
