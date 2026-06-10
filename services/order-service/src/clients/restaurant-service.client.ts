// boundary type for the restaurant-service. Same idea as the user client: only declare
// the fields this service actually needs at order-creation time. The shape mirrors the
// model documented in docs/ARCHITECTURE.md §4 (restaurant-service section).
import { env } from '../config/env'
import { httpGetJson } from './http'

export interface RemoteRestaurant {
  id: number
  ownerId: number
  name: string
  isOpen: boolean
}

export interface RemoteMenuItem {
  id: number
  restaurantId: number
  name: string
  priceCents: number
  isAvailable: boolean
}

export const restaurantServiceClient = {
  async getRestaurant(id: number, requestId?: string): Promise<RemoteRestaurant | null> {
    return httpGetJson<RemoteRestaurant>(`${env.RESTAURANT_SERVICE_URL}/restaurants/${id}`, {
      service: 'restaurant-service',
      requestId,
    })
  },

  async getMenuItem(id: number, requestId?: string): Promise<RemoteMenuItem | null> {
    return httpGetJson<RemoteMenuItem>(`${env.RESTAURANT_SERVICE_URL}/menu-items/${id}`, {
      service: 'restaurant-service',
      requestId,
    })
  },
}
