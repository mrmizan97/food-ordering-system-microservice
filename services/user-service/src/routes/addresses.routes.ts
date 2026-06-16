// Block A — route table for /users/me/addresses.
import { Router } from 'express'
import { addressesController } from '../controllers/addresses.controller'
import { validateBody } from '../middlewares/validate'
import { asyncHandler } from '../utils/async-handler'
import { createAddressSchema, updateAddressSchema } from '../schemas/addresses.schema'

export const addressesRouter = Router()

addressesRouter.get('/', asyncHandler(addressesController.list))
addressesRouter.post('/', validateBody(createAddressSchema), asyncHandler(addressesController.create))
addressesRouter.get('/:id', asyncHandler(addressesController.getById))
addressesRouter.patch('/:id', validateBody(updateAddressSchema), asyncHandler(addressesController.update))
addressesRouter.delete('/:id', asyncHandler(addressesController.remove))
