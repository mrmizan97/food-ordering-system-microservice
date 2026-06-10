// converts a URL path id ("/notifications/:id") into a positive integer, throwing 400 on garbage.
// keeps the validation in one place so every controller method calls one helper.
import { BadRequest } from './http-error'

export function parseId(raw: string): number {
  const n = Number(raw)
  if (!Number.isInteger(n) || n <= 0) throw BadRequest('id must be a positive integer')
  return n
}
