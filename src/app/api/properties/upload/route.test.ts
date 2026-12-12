import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  requireRole: vi.fn(),
  upload: vi.fn(),
  createBucket: vi.fn(),
  getPublicUrl: vi.fn(),
}));

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>(
    '@/lib/auth/account',
  );
  return {
    ...actual,
    requireRole: h.requireRole,
  };
});

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    storage: {
      createBucket: h.createBucket,
      from: () => ({
        upload: h.upload,
        getPublicUrl: h.getPublicUrl,
      }),
    },
  }),
}));

import { ForbiddenError, UnauthorizedError } from '@/lib/auth/account';
import { POST } from './route';

function makeFormRequest(file: File | null, kind: string) {
  const form = new FormData();
  if (file) form.append('file', file);
  form.append('kind', kind);
  return new Request('https://x.test/api/properties/upload', {
    method: 'POST',
    body: form,
  });
}

const VALID_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const VALID_MP4 = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
]);

beforeEach(() => {
  vi.clearAllMocks();
  h.requireRole.mockResolvedValue({
    userId: 'user-1',
    accountId: 'acc-1',
    role: 'admin',
  });
  h.upload.mockResolvedValue({ error: null });
  h.createBucket.mockResolvedValue({ error: null });
  h.getPublicUrl.mockImplementation((path: string) => ({
    data: {
      publicUrl: `https://proj.supabase.co/storage/v1/object/public/property-media/${path}`,
    },
  }));
});

describe('POST /api/properties/upload', () => {
  it('enforces admin authentication and role checks', async () => {
    h.requireRole.mockRejectedValueOnce(new UnauthorizedError());
    const unauth = await POST(
      makeFormRequest(new File([VALID_JPEG], 'a.jpg', { type: 'image/jpeg' }), 'image'),
    );
    expect(unauth.status).toBe(401);

    h.requireRole.mockRejectedValueOnce(new ForbiddenError());
    const forbidden = await POST(
      makeFormRequest(new File([VALID_JPEG], 'a.jpg', { type: 'image/jpeg' }), 'image'),
    );
    expect(forbidden.status).toBe(403);
  });

  it('rejects unsupported MIME types, spoofed magic bytes, and oversized videos (>16 MB)', async () => {
    const badMime = await POST(
      makeFormRequest(new File(['gif89a'], 'a.gif', { type: 'image/gif' }), 'image'),
    );
    expect(badMime.status).toBe(400);

    const spoofed = await POST(
      makeFormRequest(
        new File(['<html>not a video</html>'], 'fake.mp4', { type: 'video/mp4' }),
        'video',
      ),
    );
    expect(spoofed.status).toBe(400);
    expect((await spoofed.json()).code).toBe('invalid_file_signature');

    // Mock File.prototype.size > 16 MB without allocating a 16 MB buffer
    const bigFile = new File([VALID_MP4], 'tour.mp4', { type: 'video/mp4' });
    Object.defineProperty(bigFile, 'size', { value: 17 * 1024 * 1024 });
    const bigForm = new FormData();
    bigForm.append('file', bigFile);
    bigForm.append('kind', 'video');
    const bigReq = new Request('https://x.test/api/properties/upload', {
      method: 'POST',
    });
    vi.spyOn(bigReq, 'formData').mockResolvedValueOnce(bigForm);
    vi.spyOn(bigForm, 'get').mockImplementation((key: string) =>
      key === 'file' ? bigFile : key === 'kind' ? 'video' : null,
    );
    const tooLarge = await POST(bigReq);
    expect(tooLarge.status).toBe(413);
    expect((await tooLarge.json()).error).toMatch(/16 MB/);
  });

  it('uploads valid image & video under <account_id>/<kind>/<uuid>.<ext> and returns public { url }', async () => {
    const imgFile = new File([VALID_JPEG], 'cover.jpg', { type: 'image/jpeg' });
    const imgRes = await POST(makeFormRequest(imgFile, 'image'));
    expect(imgRes.status).toBe(201);
    const imgBody = await imgRes.json();
    expect(imgBody.path).toMatch(/^acc-1\/image\/[0-9a-f-]+\.jpg$/i);
    expect(imgBody.url).toBe(
      `https://proj.supabase.co/storage/v1/object/public/property-media/${imgBody.path}`,
    );

    const vidFile = new File([VALID_MP4], 'tour.mp4', { type: 'video/mp4' });
    const vidRes = await POST(makeFormRequest(vidFile, 'video'));
    expect(vidRes.status).toBe(201);
    const vidBody = await vidRes.json();
    expect(vidBody.path).toMatch(/^acc-1\/video\/[0-9a-f-]+\.mp4$/i);
    expect(h.upload).toHaveBeenCalledTimes(2);
  });
});
