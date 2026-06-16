// input validation contracts for menu items.
// priceCents is stored as integer cents everywhere — no floats for money.
import { z } from 'zod'

export const createMenuItemSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  priceCents: z.number().int().nonnegative(),
  isAvailable: z.boolean().optional(),
  // Block B — owners can group items under a MenuItemCategory they own. nullable
  // so the field can also be removed on PATCH (sets the FK back to NULL).
  categoryId: z.number().int().positive().optional(),
})

export const updateMenuItemSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  priceCents: z.number().int().nonnegative().optional(),
  isAvailable: z.boolean().optional(),
  categoryId: z.number().int().positive().nullable().optional(),
})

export type CreateMenuItemInput = z.infer<typeof createMenuItemSchema>
export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>
