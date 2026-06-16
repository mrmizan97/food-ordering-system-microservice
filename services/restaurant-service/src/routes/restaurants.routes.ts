// route table — wires URLs to validation + controller; no business logic here.
// menu items nest under /restaurants/:id/menu-items so the parent always exists in the URL.
import { Router } from 'express'
import { restaurantsController } from '../controllers/restaurants.controller'
import { menuItemsController } from '../controllers/menu-items.controller'
import { categoriesController } from '../controllers/categories.controller'
import { validateBody } from '../middlewares/validate'
import { asyncHandler } from '../utils/async-handler'
import { createRestaurantSchema, updateRestaurantSchema } from '../schemas/restaurants.schema'
import { createMenuItemSchema } from '../schemas/menu-items.schema'
import { createCategorySchema, updateCategorySchema } from '../schemas/categories.schema'

export const restaurantsRouter = Router()

restaurantsRouter.post(
  '/',
  validateBody(createRestaurantSchema),
  asyncHandler(restaurantsController.create),
)
restaurantsRouter.get('/', asyncHandler(restaurantsController.list))
restaurantsRouter.get('/:id', asyncHandler(restaurantsController.getById))
restaurantsRouter.patch(
  '/:id',
  validateBody(updateRestaurantSchema),
  asyncHandler(restaurantsController.update),
)
restaurantsRouter.delete('/:id', asyncHandler(restaurantsController.remove))

restaurantsRouter.post(
  '/:id/menu-items',
  validateBody(createMenuItemSchema),
  asyncHandler(menuItemsController.createForRestaurant),
)
restaurantsRouter.get('/:id/menu-items', asyncHandler(menuItemsController.listForRestaurant))

// Block B — categories nested under their parent restaurant. We use :restaurantId
// (not :id) so the inner :id can identify the category itself on PATCH/DELETE.
restaurantsRouter.get('/:restaurantId/categories', asyncHandler(categoriesController.list))
restaurantsRouter.post(
  '/:restaurantId/categories',
  validateBody(createCategorySchema),
  asyncHandler(categoriesController.create),
)
restaurantsRouter.patch(
  '/:restaurantId/categories/:id',
  validateBody(updateCategorySchema),
  asyncHandler(categoriesController.update),
)
restaurantsRouter.delete('/:restaurantId/categories/:id', asyncHandler(categoriesController.remove))
