import { Router } from 'express'
import { driversController } from '../controllers/drivers.controller'
import { validateBody } from '../middlewares/validate'
import { asyncHandler } from '../utils/async-handler'
import { goOnlineSchema, updateLocationSchema } from '../schemas/drivers.schema'

export const driversRouter = Router()

driversRouter.get('/me', asyncHandler(driversController.getMine))
driversRouter.post('/online', validateBody(goOnlineSchema), asyncHandler(driversController.goOnline))
driversRouter.post('/offline', asyncHandler(driversController.goOffline))
driversRouter.post(
  '/location',
  validateBody(updateLocationSchema),
  asyncHandler(driversController.updateLocation),
)
