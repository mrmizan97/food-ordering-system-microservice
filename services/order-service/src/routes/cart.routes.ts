// Block C — route table for the /cart surface.
import { Router } from 'express'
import { cartController } from '../controllers/cart.controller'
import { validateBody } from '../middlewares/validate'
import { asyncHandler } from '../utils/async-handler'
import {
  addCartItemSchema,
  updateCartItemSchema,
  checkoutCartSchema,
} from '../schemas/cart.schema'

export const cartRouter = Router()

cartRouter.get('/', asyncHandler(cartController.getMine))
cartRouter.delete('/', asyncHandler(cartController.clear))

// /checkout must come BEFORE /items/:id so the matcher doesn't think it's an
// item id; we don't actually conflict here but the order is the safer habit.
cartRouter.post(
  '/checkout',
  validateBody(checkoutCartSchema),
  asyncHandler(cartController.checkout),
)

cartRouter.post(
  '/items',
  validateBody(addCartItemSchema),
  asyncHandler(cartController.addItem),
)
cartRouter.patch(
  '/items/:id',
  validateBody(updateCartItemSchema),
  asyncHandler(cartController.updateItem),
)
cartRouter.delete('/items/:id', asyncHandler(cartController.removeItem))
