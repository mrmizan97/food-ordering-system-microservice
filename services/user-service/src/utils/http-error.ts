// typed application errors — controllers/services throw these, the error middleware maps them to responses
export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message)
  }
}

export const NotFound = (msg = 'not found') => new HttpError(404, msg)
export const Unauthorized = (msg = 'unauthorized') => new HttpError(401, msg)
export const Conflict = (msg = 'conflict') => new HttpError(409, msg)
export const BadRequest = (msg = 'bad request') => new HttpError(400, msg)
export const Forbidden = (msg = 'forbidden') => new HttpError(403, msg)
