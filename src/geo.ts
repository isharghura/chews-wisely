// Distances, and the grid that "restaurants around here" lookups are kept on. Plain arithmetic.

export type Spot = { lat: number; lng: number };

const EARTH = 6_371_000; // metres
const rad = (d: number) => (d * Math.PI) / 180;
const METRES_PER_DEGREE = 111_320; // of latitude, and of longitude at the equator

/** Metres between two points in a straight line. */
export function metres(a: Spot, b: Spot): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
}

// Streets aren't straight lines, so a walk is longer than the distance on the map.
// 1.3 is the usual rule of thumb for a city grid, and 80 metres a minute is an easy pace.
const DETOUR = 1.3;
const PACE = 80;

/** Roughly how many minutes it takes to walk that far. Never less than one. */
export const walkMinutes = (m: number) => Math.max(1, Math.round((m * DETOUR) / PACE));

/**
 * The rings the map offers: minutes on foot, the straight-line reach that works out to,
 * and how far in to zoom when asking Google what is there.
 */
// The zooms come from trying it: at 17, Google's twenty results for downtown Ottawa reached
// about 450 m north and south and 750 m east and west, which is the ten minute ring.
export const RINGS = [
  { minutes: 5, metres: 300, zoom: 18 },
  { minutes: 10, metres: 600, zoom: 17 },
  { minutes: 20, metres: 1200, zoom: 16 },
  // Past a 20 minute walk most people drive. Google still only gives twenty places, so this ring is the
  // best known ones in a much bigger area, plus anything already seen there on a smaller ring.
  { minutes: 40, metres: 2450, zoom: 15 },
] as const;
export type Ring = (typeof RINGS)[number];

export const ringFor = (minutes: number): Ring => RINGS.find((r) => r.minutes === minutes) ?? RINGS[0];

const round = (x: number) => Math.round(x * 1e5) / 1e5;

/**
 * The grid point a pin belongs to. Pins close together share one saved lookup, and it is this
 * point, not the visitor's own position, that is sent on to the review source.
 */
export function snap(at: Spot, ring: Ring): Spot {
  const step = ring.metres / 2;
  const dLat = step / METRES_PER_DEGREE;
  const lat = Math.round(at.lat / dLat) * dLat;
  const dLng = step / (METRES_PER_DEGREE * Math.max(0.1, Math.cos(rad(lat))));
  return { lat: round(lat), lng: round(Math.round(at.lng / dLng) * dLng) };
}

/** The square that holds every point within `reach` metres, for a first cut in the database. */
export function box(at: Spot, reach: number): { south: number; north: number; west: number; east: number } {
  const dLat = reach / METRES_PER_DEGREE;
  const dLng = reach / (METRES_PER_DEGREE * Math.max(0.1, Math.cos(rad(at.lat))));
  return { south: at.lat - dLat, north: at.lat + dLat, west: at.lng - dLng, east: at.lng + dLng };
}

/** A point on Earth, or nothing if the numbers don't make one. */
export function spot(lat: number | null, lng: number | null): Spot | null {
  return lat !== null && lng !== null && Math.abs(lat) <= 85 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
