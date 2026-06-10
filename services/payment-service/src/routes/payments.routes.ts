// route table — wires URLs to validation + controller; no business logic here
import { Router } from 'express'
import { paymentsController } from '../controllers/payments.controller'
import { validateBody } from '../middlewares/validate'
import { asyncHandler } from '../utils/async-handler'
import { createPaymentSchema, updatePaymentSchema } from '../schemas/payments.schema'

export const paymentsRouter = Router()

paymentsRouter.post('/', validateBody(createPaymentSchema), asyncHandler(paymentsController.create))
paymentsRouter.get('/', asyncHandler(paymentsController.list))
paymentsRouter.get('/:id', asyncHandler(paymentsController.getById))
paymentsRouter.patch('/:id', validateBody(updatePaymentSchema), asyncHandler(paymentsController.update))
paymentsRouter.delete('/:id', asyncHandler(paymentsController.remove))
