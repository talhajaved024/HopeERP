/**
 * Raster tiles for the projects map. Not a secret, but read on the server and passed down, so
 * the same value drives both the map and the Content-Security-Policy.
 *
 * The default is OpenStreetMap's public tile server, which is fine for light internal use
 * (https://operations.osmfoundation.org/policies/tiles/). Set MAP_TILE_URL to a paid or
 * self-hosted provider for heavier use. `{z}/{x}/{y}` placeholders are required.
 */
const DEFAULT_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

export function mapTileUrl(): string {
  const configured = process.env.MAP_TILE_URL?.trim();
  return configured && /^https:\/\/[^\s]+\{z\}.*\{x\}.*\{y\}/.test(configured) ? configured : DEFAULT_TILE_URL;
}

/** Origin the browser must be allowed to load tiles from (CSP img-src / connect-src). */
export function mapTileOrigin(): string {
  return new URL(mapTileUrl().replace(/[{}]/g, "")).origin;
}
