// boundary type for the user-service. We only declare what the order-service actually
// uses — id + role are enough to validate "this customer exists and is allowed to order".
import { env } from '../config/env'
import { httpGetJson } from './http'

export interface RemoteUser {
  id: number
  name: string
  email: string
  role: 'CUSTOMER' | 'RESTAURANT_OWNER' | 'DELIVERY_AGENT' | 'ADMIN'
}

export const userServiceClient = {
  async getUser(id: number, requestId?: string): Promise<RemoteUser | null> {
    return httpGetJson<RemoteUser>(`${env.USER_SERVICE_URL}/users/${id}`, {
      service: 'user-service',
      requestId,
    })
  },
}
