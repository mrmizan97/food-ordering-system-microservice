// route table — wires URLs to validation + controller; no business logic here
import { Router } from 'express'
import { notificationsController } from '../controllers/notifications.controller'
import { validateBody } from '../middlewares/validate'
import { asyncHandler } from '../utils/async-handler'
import { createNotificationSchema, updateNotificationSchema } from '../schemas/notifications.schema'

export const notificationsRouter = Router()

// Block I — customer-facing feed. Mounted BEFORE /:id so the :id matcher
// doesn't swallow "/me" or "/:id/read". Read endpoints are scoped to the
// caller's customerId.
notificationsRouter.get('/me', asyncHandler(notificationsController.listMine))
notificationsRouter.post('/:id/read', asyncHandler(notificationsController.markRead))

notificationsRouter.post('/', validateBody(createNotificationSchema), asyncHandler(notificationsController.create))
notificationsRouter.get('/', asyncHandler(notificationsController.list))
notificationsRouter.get('/:id', asyncHandler(notificationsController.getById))
notificationsRouter.patch('/:id', validateBody(updateNotificationSchema), asyncHandler(notificationsController.update))
notificationsRouter.delete('/:id', asyncHandler(notificationsController.remove))
