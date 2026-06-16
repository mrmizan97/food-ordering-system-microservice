import { env } from '../config/env'
import { httpGetJson } from './http'

export interface RemoteAddress {
  id: number
  userId: number
  lat: number | null
  lng: number | null
  isDefault: boolean
}

export const userServiceClient = {
  // delivery-service needs the destination lat/lng when assigning a driver.
  // For now we just take the customer's default address; a more advanced
  // setup would let the order carry an explicit addressId.
  async getDefaultAddress(userId: number, requestId?: string): Promise<RemoteAddress | null> {
    // user-service's /users/me/addresses returns ALL of a user's addresses,
    // sorted with isDefault first. The handler here calls a slightly different
    // shape: /users/:id/addresses isn't exposed (intentionally — only /me),
    // so for an event consumer we can't easily fetch addresses for a third
    // party. Defer this to the cart→checkout integration which will store
    // the addressId on the Order itself. For MVP we accept lat/lng = null and
    // the Haversine ranking falls back to the restaurant's location.
    void userId
    void requestId
    return null
  },
}
