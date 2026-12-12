export const PROPERTY_MEDIA_BUCKET = 'property-media';

export const PROPERTY_IMAGE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB (Meta WhatsApp image cap)
export const PROPERTY_VIDEO_MAX_BYTES = 16 * 1024 * 1024; // 16 MB (Meta WhatsApp video cap)

export type PropertyMediaKind = 'image' | 'video';

export const PROPERTY_IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const PROPERTY_VIDEO_MIME_TO_EXT: Record<string, string> = {
  'video/mp4': 'mp4',
};

export type PropertyMediaValidationResult =
  | {
      ok: true;
      kind: PropertyMediaKind;
      contentType: string;
      ext: string;
    }
  | {
      ok: false;
      code: 'invalid_kind' | 'invalid_type' | 'empty_file' | 'file_too_large';
      error: string;
    };

export function normalizeMediaMimeType(mimeType: string): string {
  return mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
}

export function validatePropertyMediaUpload(input: {
  kind: unknown;
  mimeType: string;
  size: number;
}): PropertyMediaValidationResult {
  if (input.kind !== 'image' && input.kind !== 'video') {
    return {
      ok: false,
      code: 'invalid_kind',
      error: "Upload kind must be 'image' or 'video'.",
    };
  }

  const contentType = normalizeMediaMimeType(input.mimeType);
  if (!Number.isFinite(input.size) || input.size <= 0) {
    return {
      ok: false,
      code: 'empty_file',
      error: 'Selected file is empty.',
    };
  }

  if (input.kind === 'image') {
    const ext = PROPERTY_IMAGE_MIME_TO_EXT[contentType];
    if (!ext) {
      return {
        ok: false,
        code: 'invalid_type',
        error: 'Photos must be JPG, PNG, or WebP (image/jpeg, image/png, image/webp).',
      };
    }
    if (input.size > PROPERTY_IMAGE_MAX_BYTES) {
      const sizeMb = (input.size / (1024 * 1024)).toFixed(1);
      return {
        ok: false,
        code: 'file_too_large',
        error: `Photo is ${sizeMb} MB — maximum allowed size is 5 MB.`,
      };
    }
    return { ok: true, kind: 'image', contentType, ext };
  }

  const ext = PROPERTY_VIDEO_MIME_TO_EXT[contentType];
  if (!ext) {
    return {
      ok: false,
      code: 'invalid_type',
      error: 'Walkthrough videos must be MP4 (video/mp4).',
    };
  }
  if (input.size > PROPERTY_VIDEO_MAX_BYTES) {
    const sizeMb = (input.size / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      code: 'file_too_large',
      error: `Video is ${sizeMb} MB — Meta WhatsApp supports MP4 videos up to 16 MB max.`,
    };
  }
  return { ok: true, kind: 'video', contentType, ext };
}

/**
 * Verify file header magic bytes match the declared MIME type so spoofed
 * executables or HTML files cannot be uploaded as images/MP4s.
 */
export function matchesPropertyMediaMagicBytes(
  contentType: string,
  bytes: Uint8Array,
): boolean {
  if (contentType === 'image/jpeg') {
    return (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }
  if (contentType === 'image/png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (contentType === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && // R
      bytes[1] === 0x49 && // I
      bytes[2] === 0x46 && // F
      bytes[3] === 0x46 && // F
      bytes[8] === 0x57 && // W
      bytes[9] === 0x45 && // E
      bytes[10] === 0x42 && // B
      bytes[11] === 0x50 // P
    );
  }
  if (contentType === 'video/mp4') {
    // ISO Base Media File Format starts with a size box followed by `ftyp`.
    return (
      bytes.length >= 12 &&
      bytes[4] === 0x66 && // f
      bytes[5] === 0x74 && // t
      bytes[6] === 0x79 && // y
      bytes[7] === 0x70 // p
    );
  }
  return false;
}

export function buildPropertyMediaStoragePath(
  accountId: string,
  kind: PropertyMediaKind,
  ext: string,
  id: string = crypto.randomUUID(),
): string {
  return `${accountId}/${kind}/${id}.${ext}`;
}
