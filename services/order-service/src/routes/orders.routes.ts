// route table — wires URLs to validation + controller; no business logic here.
// No DELETE on orders: an order is cancelled via PATCH /:id/status -> CANCELLED, not deleted.
import { Router } from 'express'
import { ordersController } from '../controllers/orders.controller'
import { ratingsController } from '../controllers/ratings.controller'
import { validateBody } from '../middlewares/validate'
import { idempotency } from '../middlewares/idempotency'
import { asyncHandler } from '../utils/async-handler'
import { createOrderSchema, updateOrderStatusSchema } from '../schemas/orders.schema'
import { createRatingSchema } from '../schemas/ratings.schema'

export const ordersRouter = Router()

// Phase 9 — Idempotency-Key on the only write that creates a new aggregate.
ordersRouter.post(
  '/',
  asyncHandler(idempotency),
  validateBody(createOrderSchema),
  asyncHandler(ordersController.create),
)
ordersRouter.get('/', asyncHandler(ordersController.list))
ordersRouter.get('/:id', asyncHandler(ordersController.getById))
ordersRouter.patch(
  '/:id/status',
  validateBody(updateOrderStatusSchema),
  asyncHandler(ordersController.updateStatus),
)

// Block G — customer-submitted ratings, one per order, only after DELIVERED.
ordersRouter.post(
  '/:id/rate',
  validateBody(createRatingSchema),
  asyncHandler(ratingsController.create),
)
ordersRouter.get('/:id/rating', asyncHandler(ratingsController.getByOrderId))

// Block H — kitchen-display convenience endpoints for the restaurant owner.
// Same authz + state-machine guarantees as PATCH /:id/status; the dedicated
// routes just save the owner from composing the body and make the API
// self-documenting in Postman.
ordersRouter.post('/:id/ack', asyncHandler(ordersController.ackByOwner))
ordersRouter.post('/:id/ready', asyncHandler(ordersController.readyForPickupByOwner))
