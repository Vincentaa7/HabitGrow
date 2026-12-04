// src/lib/utils/avatar-validation.ts

export const AVATAR_BUCKET_NAME = 'avatars';
export const MAX_AVATAR_BYTES = 512 * 1024; // 512 KB hard server limit (client compresses to ~20-45 KB)
export const ALLOWED_AVATAR_MIMES = ['image/webp', 'image/jpeg', 'image/png'] as const;

export type DetectedAvatarFormat = {
  mime: 'image/webp' | 'image/jpeg' | 'image/png';
  ext: 'webp' | 'jpg' | 'png';
};

/**
 * Verifies real binary image headers (magic bytes) so renamed scripts/SVGs cannot bypass MIME checks.
 */
export function detectAvatarMagicBytes(bytes: Uint8Array): DetectedAvatarFormat | null {
  if (!bytes || bytes.length < 12) return null;

  // WebP: "RIFF" (0..3) + "WEBP" (8..11)
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }

  return null;
}

export interface AvatarValidationResult {
  valid: boolean;
  format?: DetectedAvatarFormat;
  error?: string;
}

/**
 * Validates avatar payload size and magic bytes strictly on the server.
 */
export function validateAvatarPayload(bytes: Uint8Array): AvatarValidationResult {
  if (!bytes || bytes.length === 0) {
    return { valid: false, error: 'File gambar kosong.' };
  }

  if (bytes.length > MAX_AVATAR_BYTES) {
    return {
      valid: false,
      error: 'Ukuran gambar maksimal 512 KB setelah kompresi. Silakan pilih foto lain.',
    };
  }

  const detected = detectAvatarMagicBytes(bytes);
  if (!detected) {
    return {
      valid: false,
      error: 'Format gambar tidak didukung. Gunakan foto JPG, PNG, atau WebP yang valid.',
    };
  }

  return { valid: true, format: detected };
}
