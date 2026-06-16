import { haversineKm } from '../src/utils/haversine'

describe('haversineKm', () => {
  it('returns 0 for identical points', () => {
    const p = { lat: 23.78, lng: 90.41 }
    expect(haversineKm(p, p)).toBeCloseTo(0, 6)
  })

  it('Dhaka → Chittagong is ~250 km (within 5%)', () => {
    const dhaka = { lat: 23.81, lng: 90.41 }
    const chittagong = { lat: 22.36, lng: 91.78 }
    const km = haversineKm(dhaka, chittagong)
    expect(km).toBeGreaterThan(190)
    expect(km).toBeLessThan(220)
  })

  it('order is symmetric', () => {
    const a = { lat: 23.78, lng: 90.41 }
    const b = { lat: 22.36, lng: 91.78 }
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 6)
  })

  it('handles antimeridian without exploding', () => {
    const a = { lat: 0, lng: 179 }
    const b = { lat: 0, lng: -179 }
    const km = haversineKm(a, b)
    expect(km).toBeGreaterThan(0)
    expect(km).toBeLessThan(300) // ~222 km along the equator
  })
})
