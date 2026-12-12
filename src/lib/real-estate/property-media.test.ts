import { describe, expect, it } from 'vitest';

import {
  buildPropertyMediaStoragePath,
  matchesPropertyMediaMagicBytes,
  PROPERTY_IMAGE_MAX_BYTES,
  PROPERTY_VIDEO_MAX_BYTES,
  validatePropertyMediaUpload,
} from './property-media';

describe('property-media validation', () => {
  it('accepts valid JPG/PNG/WebP images within 5 MB and MP4 videos within 16 MB', () => {
    expect(
      validatePropertyMediaUpload({
        kind: 'image',
        mimeType: 'image/jpeg',
        size: 1024 * 500,
      }),
    ).toEqual({
      ok: true,
      kind: 'image',
      contentType: 'image/jpeg',
      ext: 'jpg',
    });

    expect(
      validatePropertyMediaUpload({
        kind: 'image',
        mimeType: 'image/webp; charset=binary',
        size: PROPERTY_IMAGE_MAX_BYTES,
      }),
    ).toEqual({
      ok: true,
      kind: 'image',
      contentType: 'image/webp',
      ext: 'webp',
    });

    expect(
      validatePropertyMediaUpload({
        kind: 'video',
        mimeType: 'video/mp4',
        size: PROPERTY_VIDEO_MAX_BYTES,
      }),
    ).toEqual({
      ok: true,
      kind: 'video',
      contentType: 'video/mp4',
      ext: 'mp4',
    });
  });

  it('rejects unsupported MIME types, empty files, and oversized uploads cleanly', () => {
    expect(
      validatePropertyMediaUpload({ kind: 'audio', mimeType: 'audio/mpeg', size: 100 }),
    ).toMatchObject({ ok: false, code: 'invalid_kind' });

    expect(
      validatePropertyMediaUpload({ kind: 'image', mimeType: 'image/gif', size: 1024 }),
    ).toMatchObject({ ok: false, code: 'invalid_type' });

    expect(
      validatePropertyMediaUpload({ kind: 'video', mimeType: 'video/quicktime', size: 1024 }),
    ).toMatchObject({ ok: false, code: 'invalid_type' });

    expect(
      validatePropertyMediaUpload({ kind: 'image', mimeType: 'image/png', size: 0 }),
    ).toMatchObject({ ok: false, code: 'empty_file' });

    const bigImage = validatePropertyMediaUpload({
      kind: 'image',
      mimeType: 'image/png',
      size: PROPERTY_IMAGE_MAX_BYTES + 1,
    });
    expect(bigImage).toMatchObject({ ok: false, code: 'file_too_large' });
    if (!bigImage.ok) expect(bigImage.error).toMatch(/5 MB/);

    const bigVideo = validatePropertyMediaUpload({
      kind: 'video',
      mimeType: 'video/mp4',
      size: PROPERTY_VIDEO_MAX_BYTES + 1,
    });
    expect(bigVideo).toMatchObject({ ok: false, code: 'file_too_large' });
    if (!bigVideo.ok) expect(bigVideo.error).toMatch(/16 MB/);
  });

  it('verifies magic-byte headers against declared MIME type', () => {
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]);
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const webpBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const mp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
    ]);
    const htmlBytes = new TextEncoder().encode('<html><body>not media</body></html>');

    expect(matchesPropertyMediaMagicBytes('image/jpeg', jpegBytes)).toBe(true);
    expect(matchesPropertyMediaMagicBytes('image/png', pngBytes)).toBe(true);
    expect(matchesPropertyMediaMagicBytes('image/webp', webpBytes)).toBe(true);
    expect(matchesPropertyMediaMagicBytes('video/mp4', mp4Bytes)).toBe(true);

    expect(matchesPropertyMediaMagicBytes('image/png', jpegBytes)).toBe(false);
    expect(matchesPropertyMediaMagicBytes('video/mp4', htmlBytes)).toBe(false);
  });

  it('builds deterministic account-scoped storage paths', () => {
    expect(
      buildPropertyMediaStoragePath('acc-123', 'video', 'mp4', 'uuid-1'),
    ).toBe('acc-123/video/uuid-1.mp4');
    expect(
      buildPropertyMediaStoragePath('acc-123', 'image', 'jpg', 'uuid-2'),
    ).toBe('acc-123/image/uuid-2.jpg');
  });
});
