import { Router } from 'express'
import { assignmentsController } from '../controllers/assignments.controller'
import { asyncHandler } from '../utils/async-handler'

export const assignmentsRouter = Router()

assignmentsRouter.get('/:id', asyncHandler(assignmentsController.getById))
assignmentsRouter.post('/:id/accept', asyncHandler(assignmentsController.accept))
assignmentsRouter.post('/:id/decline', asyncHandler(assignmentsController.decline))
assignmentsRouter.post('/:id/picked-up', asyncHandler(assignmentsController.pickedUp))
assignmentsRouter.post('/:id/delivered', asyncHandler(assignmentsController.delivered))
