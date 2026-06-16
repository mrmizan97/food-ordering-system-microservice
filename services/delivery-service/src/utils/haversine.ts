// Great-circle distance between two lat/lng pairs in kilometres.
// Good enough for MVP nearest-driver ranking — for production we'd use
// PostGIS or earthdistance with a real index.
const R = 6371 // earth radius, km

function toRad(deg: number) {
  return (deg * Math.PI) / 180
}

export function haversineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2)
  return 2 * R * Math.asin(Math.sqrt(h))
}
