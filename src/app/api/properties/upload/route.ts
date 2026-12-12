import { NextResponse } from 'next/server';

import {
  ForbiddenError,
  requireRole,
  toErrorResponse,
  UnauthorizedError,
} from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import {
  buildPropertyMediaStoragePath,
  matchesPropertyMediaMagicBytes,
  PROPERTY_MEDIA_BUCKET,
  PROPERTY_VIDEO_MAX_BYTES,
  validatePropertyMediaUpload,
} from '@/lib/real-estate/property-media';

/**
 * POST /api/properties/upload  (admin+)
 *
 * Accepts multipart `file` + `kind` ('image' | 'video'), validates MIME type,
 * size ceiling (5 MB image / 16 MB MP4), and magic bytes, then uploads to the
 * public `property-media` bucket under `<account_id>/<kind>/<uuid>.<ext>`.
 */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const limit = checkRateLimit(
      `properties:upload:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const formData = await request.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json(
        { error: 'Request must be multipart/form-data' },
        { status: 400 },
      );
    }

    const file = formData.get('file');
    const rawKind = formData.get('kind');
    if (!(file instanceof Blob)) {
      return NextResponse.json(
        { error: "'file' form field is required" },
        { status: 400 },
      );
    }

    const validation = validatePropertyMediaUpload({
      kind: typeof rawKind === 'string' ? rawKind.trim() : rawKind,
      mimeType: file.type,
      size: file.size,
    });
    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error, code: validation.code },
        { status: validation.code === 'file_too_large' ? 413 : 400 },
      );
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const byteValidation = validatePropertyMediaUpload({
      kind: validation.kind,
      mimeType: validation.contentType,
      size: bytes.byteLength,
    });
    if (!byteValidation.ok) {
      return NextResponse.json(
        { error: byteValidation.error, code: byteValidation.code },
        { status: byteValidation.code === 'file_too_large' ? 413 : 400 },
      );
    }

    if (!matchesPropertyMediaMagicBytes(validation.contentType, bytes)) {
      return NextResponse.json(
        {
          error:
            validation.kind === 'image'
              ? 'File contents do not match a valid JPG, PNG, or WebP image.'
              : 'File contents do not match a valid MP4 video.',
          code: 'invalid_file_signature',
        },
        { status: 400 },
      );
    }

    const storagePath = buildPropertyMediaStoragePath(
      ctx.accountId,
      validation.kind,
      validation.ext,
    );
    const admin = supabaseAdmin();
    const uploadOpts = {
      contentType: validation.contentType,
      upsert: false,
      cacheControl: '31536000',
    };

    let { error: uploadErr } = await admin.storage
      .from(PROPERTY_MEDIA_BUCKET)
      .upload(storagePath, bytes, uploadOpts);

    if (uploadErr && /not found/i.test(uploadErr.message)) {
      const { error: bucketErr } = await admin.storage.createBucket(
        PROPERTY_MEDIA_BUCKET,
        {
          public: true,
          fileSizeLimit: PROPERTY_VIDEO_MAX_BYTES,
          allowedMimeTypes: [
            'image/jpeg',
            'image/png',
            'image/webp',
            'video/mp4',
          ],
        },
      );
      if (!bucketErr) {
        const retry = await admin.storage
          .from(PROPERTY_MEDIA_BUCKET)
          .upload(storagePath, bytes, uploadOpts);
        uploadErr = retry.error;
      }
    }

    if (uploadErr) {
      console.error('[POST /api/properties/upload] storage error:', uploadErr);
      return NextResponse.json(
        { error: 'Failed to upload property media' },
        { status: 500 },
      );
    }

    const {
      data: { publicUrl },
    } = admin.storage.from(PROPERTY_MEDIA_BUCKET).getPublicUrl(storagePath);

    return NextResponse.json(
      {
        url: publicUrl,
        path: storagePath,
        kind: validation.kind,
        size: bytes.byteLength,
      },
      { status: 201 },
    );
  } catch (err) {
    if (
      !(err instanceof UnauthorizedError) &&
      !(err instanceof ForbiddenError)
    ) {
      console.error('[POST /api/properties/upload]', err);
    }
    return toErrorResponse(err);
  }
}
