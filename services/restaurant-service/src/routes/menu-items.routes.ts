// flat menu-item routes — the order-service prices items by id, so a top-level path is the cleanest lookup.
// nested create/list live under /restaurants/:id/menu-items in restaurants.routes.ts.
import { Router } from 'express'
import { menuItemsController } from '../controllers/menu-items.controller'
import { validateBody } from '../middlewares/validate'
import { asyncHandler } from '../utils/async-handler'
import { updateMenuItemSchema } from '../schemas/menu-items.schema'

export const menuItemsRouter = Router()

menuItemsRouter.get('/:id', asyncHandler(menuItemsController.getById))
menuItemsRouter.patch(
  '/:id',
  validateBody(updateMenuItemSchema),
  asyncHandler(menuItemsController.update),
)
menuItemsRouter.delete('/:id', asyncHandler(menuItemsController.remove))
