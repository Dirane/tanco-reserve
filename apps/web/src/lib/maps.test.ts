import { describe, expect, it } from 'vitest';
import { directionsUrl, mapEmbedUrl } from './maps';

describe('maps', () => {
  it('embed only with both a key and an address, everything encoded', () => {
    expect(mapEmbedUrl('1 Main St', '')).toBeNull();
    expect(mapEmbedUrl('  ', 'k')).toBeNull();
    expect(mapEmbedUrl('12 Rue & Co, Douala', 'AIza/x')).toBe('https://www.google.com/maps/embed/v1/place?key=AIza%2Fx&q=12%20Rue%20%26%20Co%2C%20Douala');
    expect(directionsUrl('1 Main St')).toBe('https://www.google.com/maps/search/?api=1&query=1%20Main%20St');
  });
});
