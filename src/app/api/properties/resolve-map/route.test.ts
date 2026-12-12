import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
}));

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>(
    '@/lib/auth/account',
  );
  return {
    ...actual,
    getCurrentAccount: h.getCurrentAccount,
  };
});

import { UnauthorizedError } from '@/lib/auth/account';
import { POST } from './route';

function postJson(body: unknown) {
  return POST(
    new Request('https://x.test/api/properties/resolve-map', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  h.getCurrentAccount.mockResolvedValue({
    userId: 'user-1',
    accountId: 'acc-1',
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('POST /api/properties/resolve-map', () => {
  it('returns 401 when unauthenticated and 400 on missing or non-Google URLs', async () => {
    h.getCurrentAccount.mockRejectedValueOnce(new UnauthorizedError());
    const unauth = await postJson({ url: 'https://maps.google.com/?q=22.2275,84.8202' });
    expect(unauth.status).toBe(401);

    const missing = await postJson({});
    expect(missing.status).toBe(400);

    const ssrf = await postJson({ url: 'http://127.0.0.1:3000/secret' });
    expect(ssrf.status).toBe(400);
  });

  it('extracts coordinates directly from full Google Maps URLs and resolves short links server-side', async () => {
    const directRes = await postJson({
      url: 'https://www.google.com/maps/place/Kalinga+Enclave/@22.2275,84.8202,17z',
    });
    expect(directRes.status).toBe(200);
    expect(await directRes.json()).toEqual({
      location_lat: 22.2275,
      location_lng: 84.8202,
      resolved_url:
        'https://www.google.com/maps/place/Kalinga+Enclave/@22.2275,84.8202,17z',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(null, {
          status: 302,
          headers: {
            location: 'https://maps.google.com/?q=22.2446,84.8058',
          },
        }),
      ),
    );
    const shortRes = await postJson({ url: 'https://maps.app.goo.gl/ShortPin99' });
    expect(shortRes.status).toBe(200);
    expect(await shortRes.json()).toEqual({
      location_lat: 22.2446,
      location_lng: 84.8058,
      resolved_url: 'https://maps.google.com/?q=22.2446,84.8058',
    });
  });
});
