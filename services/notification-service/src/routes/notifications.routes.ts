// route table — wires URLs to validation + controller; no business logic here
import { Router } from 'express'
import { notificationsController } from '../controllers/notifications.controller'
import { validateBody } from '../middlewares/validate'
import { asyncHandler } from '../utils/async-handler'
import { createNotificationSchema, updateNotificationSchema } from '../schemas/notifications.schema'

export const notificationsRouter = Router()

notificationsRouter.post('/', validateBody(createNotificationSchema), asyncHandler(notificationsController.create))
notificationsRouter.get('/', asyncHandler(notificationsController.list))
notificationsRouter.get('/:id', asyncHandler(notificationsController.getById))
notificationsRouter.patch('/:id', validateBody(updateNotificationSchema), asyncHandler(notificationsController.update))
notificationsRouter.delete('/:id', asyncHandler(notificationsController.remove))
