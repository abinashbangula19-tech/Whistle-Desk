import { NextResponse } from 'next/server';

import {
  getCurrentAccount,
  toErrorResponse,
  UnauthorizedError,
} from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { resolveGoogleMapsUrl } from '@/lib/real-estate/google-maps';

/**
 * POST /api/properties/resolve-map
 *
 * Accepts `{ url }` containing a Google Maps full or short share link and
 * returns extracted `{ location_lat, location_lng, resolved_url }`.
 */
export async function POST(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const limit = checkRateLimit(
      `properties:resolve-map:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Request body must be a JSON object' },
        { status: 400 },
      );
    }

    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    if (!rawUrl) {
      return NextResponse.json(
        { error: "'url' is required" },
        { status: 400 },
      );
    }

    const result = await resolveGoogleMapsUrl(rawUrl);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    }

    return NextResponse.json({
      location_lat: result.location_lat,
      location_lng: result.location_lng,
      resolved_url: result.resolved_url,
    });
  } catch (err) {
    if (!(err instanceof UnauthorizedError)) {
      console.error('[POST /api/properties/resolve-map]', err);
    }
    return toErrorResponse(err);
  }
}
