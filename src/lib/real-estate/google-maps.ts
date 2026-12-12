const MAPS_GOOGLE_HOST_RE =
  /^maps\.google\.(?:com|co\.in|co\.uk|ca|com\.au|de|fr|es|com\.br|co\.jp)$/;
const GOOGLE_DOMAIN_HOST_RE =
  /^(?:www\.)?google\.(?:com|co\.in|co\.uk|ca|com\.au|de|fr|es|com\.br|co\.jp)$/;

const MAX_REDIRECT_HOPS = 5;
const RESOLVE_TIMEOUT_MS = 5000;
const MAX_HTML_PEEK_BYTES = 65_536;

export interface ExtractedCoordinates {
  location_lat: number;
  location_lng: number;
}

export type ResolveGoogleMapsResult =
  | {
      ok: true;
      location_lat: number;
      location_lng: number;
      resolved_url: string;
    }
  | {
      ok: false;
      status: 400 | 422;
      error: string;
    };

function isValidCoordPair(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Strict Google Maps URL allowlist used before initiating any outbound HTTP
 * request and on every manual redirect hop (SSRF defense).
 */
export function isAllowedGoogleMapsUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password || parsed.port) return false;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return false;

  if (host === 'maps.app.goo.gl') {
    return true;
  }
  if (host === 'goo.gl') {
    return parsed.pathname.startsWith('/maps');
  }
  if (MAPS_GOOGLE_HOST_RE.test(host)) {
    return true;
  }
  if (GOOGLE_DOMAIN_HOST_RE.test(host)) {
    return parsed.pathname.startsWith('/maps');
  }
  return false;
}

/**
 * Extract `{ location_lat, location_lng }` from common Google Maps URL shapes:
 *   1. Exact pin marker `!3d<lat>!4d<lng>` (takes precedence over `@lat,lng`)
 *   2. Query params (`q`, `query`, `ll`, `center`, `destination`, `daddr`, `sll`)
 *   3. Viewport center `/@<lat>,<lng>`
 *   4. Search/place path `/maps/search/<lat>,<lng>` or `/maps/place/.../<lat>,<lng>`
 */
export function extractCoordsFromGoogleMapsUrl(
  rawUrl: string,
): ExtractedCoordinates | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  const decodedFull = safeDecode(parsed.href);

  // 1. Place pin coordinates (!3dLAT!4dLNG) — use last pair when multiple exist.
  const pinMatches = [
    ...decodedFull.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g),
  ];
  for (let i = pinMatches.length - 1; i >= 0; i -= 1) {
    const lat = Number(pinMatches[i][1]);
    const lng = Number(pinMatches[i][2]);
    if (isValidCoordPair(lat, lng)) {
      return { location_lat: lat, location_lng: lng };
    }
  }

  // 2. Query parameters (?q=lat,lng, ?ll=lat,lng, ?center=lat,lng, ?destination=...)
  for (const key of ['q', 'query', 'll', 'center', 'destination', 'daddr', 'sll']) {
    const val = parsed.searchParams.get(key);
    if (!val) continue;
    const match = val
      .trim()
      .match(/^(?:loc:)?\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\b/);
    if (match) {
      const lat = Number(match[1]);
      const lng = Number(match[2]);
      if (isValidCoordPair(lat, lng)) {
        return { location_lat: lat, location_lng: lng };
      }
    }
  }

  // 3. Path /@lat,lng,zoom
  const decodedPath = safeDecode(parsed.pathname + parsed.search);
  const atMatch = decodedPath.match(
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:[,/z]|$)/,
  );
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (isValidCoordPair(lat, lng)) {
      return { location_lat: lat, location_lng: lng };
    }
  }

  // 4. Path /maps/search/lat,lng or /maps/place/.../lat,lng
  const pathMatch = decodedPath.match(
    /\/maps\/(?:search|place)\/(?:[^/]*?\/)?(-?\d+(?:\.\d+)?)\s*,\s*\+?(-?\d+(?:\.\d+)?)(?:[,/?]|$)/,
  );
  if (pathMatch) {
    const lat = Number(pathMatch[1]);
    const lng = Number(pathMatch[2]);
    if (isValidCoordPair(lat, lng)) {
      return { location_lat: lat, location_lng: lng };
    }
  }

  return null;
}

function extractCoordsFromHtmlSnippet(
  snippet: string,
): ExtractedCoordinates | null {
  const pinMatch = snippet.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (pinMatch) {
    const lat = Number(pinMatch[1]);
    const lng = Number(pinMatch[2]);
    if (isValidCoordPair(lat, lng)) {
      return { location_lat: lat, location_lng: lng };
    }
  }

  const centerMatch = snippet.match(
    /(?:center=|%40|\/@)(-?\d+\.\d+)(?:,|%2C)(-?\d+\.\d+)/,
  );
  if (centerMatch) {
    const lat = Number(centerMatch[1]);
    const lng = Number(centerMatch[2]);
    if (isValidCoordPair(lat, lng)) {
      return { location_lat: lat, location_lng: lng };
    }
  }

  return null;
}

function unwrapConsentRedirect(locationUrl: string): string {
  try {
    const u = new URL(locationUrl);
    if (
      u.protocol === 'https:' &&
      u.hostname.toLowerCase() === 'consent.google.com'
    ) {
      const target = u.searchParams.get('continue');
      if (target) {
        try {
          return new URL(target).href;
        } catch {
          return target;
        }
      }
    }
  } catch {
    // ignore
  }
  return locationUrl;
}

/**
 * Resolve a pasted Google Maps full URL or short share link (`maps.app.goo.gl`,
 * `goo.gl/maps`) into coordinates safely using an allowlisted manual redirect loop.
 */
export async function resolveGoogleMapsUrl(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ResolveGoogleMapsResult> {
  const trimmed = rawUrl.trim();
  if (!isAllowedGoogleMapsUrl(trimmed)) {
    return {
      ok: false,
      status: 400,
      error:
        'Please paste a valid https:// Google Maps link (maps.app.goo.gl, goo.gl/maps, or google.com/maps).',
    };
  }

  const direct = extractCoordsFromGoogleMapsUrl(trimmed);
  if (direct) {
    return {
      ok: true,
      ...direct,
      resolved_url: trimmed,
    };
  }

  let currentUrl = trimmed;

  for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop += 1) {
    let response: Response;
    try {
      response = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
        headers: {
          'User-Agent': 'WhistleDesk-MapResolver/1.0',
          Accept: 'text/html,application/xhtml+xml',
        },
      });
    } catch {
      return {
        ok: false,
        status: 422,
        error:
          'Could not reach that Google Maps link right now. Try copying the full URL from your browser address bar.',
      };
    }

    if (response.status >= 300 && response.status < 400) {
      const locationHeader = response.headers.get('location');
      if (!locationHeader) break;

      let nextUrl: string;
      try {
        nextUrl = unwrapConsentRedirect(
          new URL(locationHeader, currentUrl).href,
        );
      } catch {
        break;
      }

      if (!isAllowedGoogleMapsUrl(nextUrl)) {
        return {
          ok: false,
          status: 422,
          error: 'Short link redirected outside allowed Google Maps domains.',
        };
      }

      const hopCoords = extractCoordsFromGoogleMapsUrl(nextUrl);
      if (hopCoords) {
        return {
          ok: true,
          ...hopCoords,
          resolved_url: nextUrl,
        };
      }

      currentUrl = nextUrl;
      continue;
    }

    if (response.ok) {
      const finalCoords = extractCoordsFromGoogleMapsUrl(currentUrl);
      if (finalCoords) {
        return {
          ok: true,
          ...finalCoords,
          resolved_url: currentUrl,
        };
      }

      const bodyText = await response.text().catch(() => '');
      const htmlCoords = extractCoordsFromHtmlSnippet(
        bodyText.slice(0, MAX_HTML_PEEK_BYTES),
      );
      if (htmlCoords) {
        return {
          ok: true,
          ...htmlCoords,
          resolved_url: currentUrl,
        };
      }
    }

    break;
  }

  return {
    ok: false,
    status: 422,
    error:
      'Could not extract coordinates from this Google Maps link. Open it in Maps and copy the link containing @lat,lng or coordinates.',
  };
}
