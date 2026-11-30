/**
 * Optional Google Maps Embed (https://developers.google.com/maps/documentation/embed). The embed key is
 * public by design: it ends up in the page. Restrict it in Google Cloud to the "Maps Embed API" and to your
 * booking domains (HTTP referrers). Without a key the booking page keeps the plain "Directions" link.
 */
export const MAPS_EMBED_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY?.trim() || '';

export function mapEmbedUrl(address: string | null | undefined, key: string = MAPS_EMBED_KEY): string | null {
  const q = address?.trim();
  if (!key || !q) return null;
  return `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(key)}&q=${encodeURIComponent(q)}`;
}

/** Directions link: works without any key. */
export const directionsUrl = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
