import { describe, expect, it } from 'vitest';
import { cspOrigin, frameAncestors, slugFromPath } from './frame-policy';

describe('frame-ancestors policy', () => {
  it('finds the tenant of booking routes only', () => {
    expect(slugFromPath('/luxe-hair-studio')).toEqual({ kind: 'slug', slug: 'luxe-hair-studio' });
    expect(slugFromPath('/luxe-hair-studio/s/abc')).toEqual({ kind: 'slug', slug: 'luxe-hair-studio' });
    expect(slugFromPath('/manage/abcdefghijk')).toEqual({ kind: 'manage', token: 'abcdefghijk' });
    expect(slugFromPath('/dashboard')).toBeNull();
    expect(slugFromPath('/')).toBeNull();
    expect(slugFromPath('/Bad Slug')).toBeNull();
  });

  it('accepts plain origins and rejects injection', () => {
    expect(cspOrigin('https://Example.com/')).toBe('https://example.com');
    expect(cspOrigin('http://localhost:5555')).toBe('http://localhost:5555');
    expect(cspOrigin('https://*.example.com')).toBe('https://*.example.com');
    expect(cspOrigin("https://a.com; script-src 'unsafe-inline'")).toBeNull();
    expect(cspOrigin('javascript:alert(1)')).toBeNull();
    expect(cspOrigin('*')).toBeNull();
    expect(cspOrigin('https://a.com/path')).toBeNull();
  });

  it("always includes 'self' and de-duplicates", () => {
    expect(frameAncestors([])).toBe("'self'");
    expect(frameAncestors(['https://a.com', 'https://A.com/', 'bad value'])).toBe("'self' https://a.com");
  });
});
