import { describe, expect, it, vi } from 'vitest';

import {
  extractCoordsFromGoogleMapsUrl,
  isAllowedGoogleMapsUrl,
  resolveGoogleMapsUrl,
} from './google-maps';

describe('google-maps SSRF allowlist & coordinate extraction', () => {
  it('allows official Google Maps HTTPS hosts and blocks SSRF targets', () => {
    expect(isAllowedGoogleMapsUrl('https://maps.app.goo.gl/AbCdEf123')).toBe(true);
    expect(isAllowedGoogleMapsUrl('https://goo.gl/maps/xyz123')).toBe(true);
    expect(isAllowedGoogleMapsUrl('https://maps.google.com/?q=22.2275,84.8202')).toBe(true);
    expect(isAllowedGoogleMapsUrl('https://www.google.co.in/maps/place/Rourkela/@22.2275,84.8202,15z')).toBe(true);

    expect(isAllowedGoogleMapsUrl('http://maps.google.com/?q=22.2275,84.8202')).toBe(false);
    expect(isAllowedGoogleMapsUrl('https://127.0.0.1/maps?q=22,84')).toBe(false);
    expect(isAllowedGoogleMapsUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isAllowedGoogleMapsUrl('https://google.com/search?q=22,84')).toBe(false);
    expect(isAllowedGoogleMapsUrl('https://goo.gl/other')).toBe(false);
    expect(isAllowedGoogleMapsUrl('https://evil.example.com/?q=22.2275,84.8202')).toBe(false);
    expect(isAllowedGoogleMapsUrl('https://maps.google.com:8443/?q=22.2275,84.8202')).toBe(false);
  });

  it('extracts coordinates from pin (!3d!4d), query (?q=), viewport (@), and search path URLs', () => {
    // Prefers exact pin (!3d!4d) over viewport (@)
    expect(
      extractCoordsFromGoogleMapsUrl(
        'https://www.google.com/maps/place/Kalinga+Enclave/@22.2200,84.8100,15z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d22.2275!4d84.8202',
      ),
    ).toEqual({ location_lat: 22.2275, location_lng: 84.8202 });

    expect(
      extractCoordsFromGoogleMapsUrl('https://maps.google.com/?q=22.2446,84.8058'),
    ).toEqual({ location_lat: 22.2446, location_lng: 84.8058 });

    expect(
      extractCoordsFromGoogleMapsUrl('https://maps.google.com/?ll=22.2512,%2084.8886'),
    ).toEqual({ location_lat: 22.2512, location_lng: 84.8886 });

    expect(
      extractCoordsFromGoogleMapsUrl('https://www.google.co.in/maps/@22.2248,84.8235,17z'),
    ).toEqual({ location_lat: 22.2248, location_lng: 84.8235 });

    expect(
      extractCoordsFromGoogleMapsUrl('https://www.google.com/maps/search/22.2145,+84.8321'),
    ).toEqual({ location_lat: 22.2145, location_lng: 84.8321 });

    expect(
      extractCoordsFromGoogleMapsUrl('https://www.google.com/maps/place/Civil+Township'),
    ).toBeNull();
  });

  it('resolves short maps.app.goo.gl links safely and blocks redirects to non-Google domains', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target === 'https://maps.app.goo.gl/test123') {
        return new Response(null, {
          status: 302,
          headers: {
            location: `https://consent.google.com/m?continue=${encodeURIComponent(
              'https://www.google.com/maps/place/Kalinga+Enclave/@22.2275,84.8202,17z/data=!3m1!4b1!4m2!3d22.2279!4d84.8205',
            )}`,
          },
        });
      }
      if (target === 'https://maps.app.goo.gl/evil') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1:8080/internal' },
        });
      }
      return new Response('', { status: 404 });
    });

    const okRes = await resolveGoogleMapsUrl(
      'https://maps.app.goo.gl/test123',
      fetchMock as unknown as typeof fetch,
    );
    expect(okRes).toEqual({
      ok: true,
      location_lat: 22.2279,
      location_lng: 84.8205,
      resolved_url:
        'https://www.google.com/maps/place/Kalinga+Enclave/@22.2275,84.8202,17z/data=!3m1!4b1!4m2!3d22.2279!4d84.8205',
    });

    const evilRes = await resolveGoogleMapsUrl(
      'https://maps.app.goo.gl/evil',
      fetchMock as unknown as typeof fetch,
    );
    expect(evilRes).toMatchObject({ ok: false, status: 422 });
  });
});
