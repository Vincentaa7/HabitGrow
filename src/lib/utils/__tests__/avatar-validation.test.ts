// src/lib/utils/__tests__/avatar-validation.test.ts
import { describe, it, expect } from 'vitest';
import {
  MAX_AVATAR_BYTES,
  detectAvatarMagicBytes,
  validateAvatarPayload,
} from '../avatar-validation';
import { computeAvatarDrawRect } from '../avatar-compress';

describe('Avatar Magic Bytes & Payload Validation', () => {
  it('accepts valid WebP binary headers', () => {
    const webp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, // RIFF
      0x24, 0x00, 0x00, 0x00, // size
      0x57, 0x45, 0x42, 0x50, // WEBP
      0x56, 0x50, 0x38, 0x20,
    ]);
    expect(detectAvatarMagicBytes(webp)).toEqual({ mime: 'image/webp', ext: 'webp' });
    const res = validateAvatarPayload(webp);
    expect(res.valid).toBe(true);
    expect(res.format?.ext).toBe('webp');
  });

  it('accepts valid JPEG binary headers', () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    ]);
    const res = validateAvatarPayload(jpeg);
    expect(res.valid).toBe(true);
    expect(res.format).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
  });

  it('accepts valid PNG binary headers', () => {
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const res = validateAvatarPayload(png);
    expect(res.valid).toBe(true);
    expect(res.format).toEqual({ mime: 'image/png', ext: 'png' });
  });

  it('rejects SVG / HTML / disguised script payloads (prevents XSS)', () => {
    const svgText = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const res = validateAvatarPayload(svgText);
    expect(res.valid).toBe(false);
    expect(res.error).toContain('Format gambar tidak didukung');
  });

  it('rejects empty payloads', () => {
    const res = validateAvatarPayload(new Uint8Array(0));
    expect(res.valid).toBe(false);
    expect(res.error).toContain('kosong');
  });

  it('rejects oversized images exceeding 512 KB server cap', () => {
    const hugeJpeg = new Uint8Array(MAX_AVATAR_BYTES + 1);
    hugeJpeg[0] = 0xff;
    hugeJpeg[1] = 0xd8;
    hugeJpeg[2] = 0xff;
    const res = validateAvatarPayload(hugeJpeg);
    expect(res.valid).toBe(false);
    expect(res.error).toContain('512 KB');
  });
});

describe('computeAvatarDrawRect (Drag & Zoom Crop Geometry)', () => {
  it('covers square viewport evenly at 1x zoom for landscape images and allows horizontal pan', () => {
    // 1000x500 landscape in 260x260 viewport => baseScale = 260/500 = 0.52 => rendered 520x260
    const rect = computeAvatarDrawRect(1000, 500, 1, 0, 0, 260);
    expect(rect.renderedWidth).toBeCloseTo(520);
    expect(rect.renderedHeight).toBeCloseTo(260);
    expect(rect.maxOffsetX).toBeCloseTo(130);
    expect(rect.maxOffsetY).toBeCloseTo(0);
    expect(rect.imgLeft).toBeCloseTo(-130);
    expect(rect.imgTop).toBeCloseTo(0);
  });

  it('clamps out-of-bounds pan offsets so no blank margin ever appears in the circle', () => {
    // Portrait 400x800 at 2x zoom in 260x260 => rendered 520x1040, maxOffsetX = 130, maxOffsetY = 390
    const rect = computeAvatarDrawRect(400, 800, 2, 999, -999, 260);
    expect(rect.clampedOffsetX).toBeCloseTo(130);
    expect(rect.clampedOffsetY).toBeCloseTo(-390);
    expect(rect.imgLeft).toBeCloseTo(0);
    expect(rect.imgTop + rect.renderedHeight).toBeCloseTo(260);
  });

  it('clamps zoom strictly within [1, 3]', () => {
    const low = computeAvatarDrawRect(500, 500, 0.2, 0, 0, 260);
    const high = computeAvatarDrawRect(500, 500, 9.0, 0, 0, 260);
    expect(low.renderedWidth).toBeCloseTo(260);
    expect(high.renderedWidth).toBeCloseTo(780);
  });
});
