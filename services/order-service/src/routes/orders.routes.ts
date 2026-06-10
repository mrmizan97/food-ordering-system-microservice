// route table — wires URLs to validation + controller; no business logic here.
// No DELETE on orders: an order is cancelled via PATCH /:id/status -> CANCELLED, not deleted.
import { Router } from 'express'
import { ordersController } from '../controllers/orders.controller'
import { validateBody } from '../middlewares/validate'
import { asyncHandler } from '../utils/async-handler'
import { createOrderSchema, updateOrderStatusSchema } from '../schemas/orders.schema'

export const ordersRouter = Router()

ordersRouter.post('/', validateBody(createOrderSchema), asyncHandler(ordersController.create))
ordersRouter.get('/', asyncHandler(ordersController.list))
ordersRouter.get('/:id', asyncHandler(ordersController.getById))
ordersRouter.patch(
  '/:id/status',
  validateBody(updateOrderStatusSchema),
  asyncHandler(ordersController.updateStatus),
)
