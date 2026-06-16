import { z } from 'zod'

const latitude = z.number().gte(-90).lte(90)
const longitude = z.number().gte(-180).lte(180)

// Driver going online passes their current location so we can start ranking
// them immediately. POST /drivers/online creates the Driver row if it doesn't
// exist (first-ever online for this DELIVERY_AGENT user).
export const goOnlineSchema = z.object({
  lat: latitude,
  lng: longitude,
})

// Heartbeat. Sent every N seconds (the driver app decides the cadence).
export const updateLocationSchema = z.object({
  lat: latitude,
  lng: longitude,
})

export type GoOnlineInput = z.infer<typeof goOnlineSchema>
export type UpdateLocationInput = z.infer<typeof updateLocationSchema>
