import { BadRequest } from './http-error'

export function parseId(raw: string): number {
  const n = Number(raw)
  if (!Number.isInteger(n) || n <= 0) throw BadRequest('id must be a positive integer')
  return n
}
