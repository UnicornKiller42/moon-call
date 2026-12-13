/** Speed of light in vacuum, kilometres per second. */
export const SPEED_OF_LIGHT_KM_S = 299792.458;

/** Mean Earth-Moon distance. */
export const MEAN_KM = 384_400;

/** Approximate lunar perigee. */
export const PERIGEE_KM = 363_300;

/** Approximate lunar apogee. */
export const APOGEE_KM = 405_500;

export function oneWaySeconds(distanceKm: number): number {
  return distanceKm / SPEED_OF_LIGHT_KM_S;
}

export function roundTripSeconds(distanceKm: number): number {
  return oneWaySeconds(distanceKm) * 2;
}

export function formatKm(km: number): string {
  return Math.round(km)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function readoutLine(km: number): string {
  const one = oneWaySeconds(km);
  const trip = one * 2;
  return `${formatKm(km)} km · ${one.toFixed(2)} s each way · ${trip.toFixed(2)} s round trip`;
}
