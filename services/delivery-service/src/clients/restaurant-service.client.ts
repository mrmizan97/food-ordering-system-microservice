import { env } from '../config/env'
import { httpGetJson } from './http'

export interface RemoteRestaurant {
  id: number
  name: string
  lat: number | null
  lng: number | null
}

export const restaurantServiceClient = {
  getRestaurant(id: number, requestId?: string): Promise<RemoteRestaurant | null> {
    return httpGetJson<RemoteRestaurant>(`${env.RESTAURANT_SERVICE_URL}/restaurants/${id}`, {
      service: 'restaurant-service',
      requestId,
    })
  },
}
