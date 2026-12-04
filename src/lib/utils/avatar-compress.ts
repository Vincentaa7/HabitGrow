// src/lib/utils/avatar-compress.ts

export const MAX_RAW_AVATAR_INPUT_BYTES = 10 * 1024 * 1024; // 10 MB raw camera photo input limit
export const TARGET_AVATAR_SIZE_PX = 256; // Crisp 256x256 square avatar (~20-45 KB in WebP)
export const AVATAR_CROP_VIEWPORT_PX = 260; // Preview circle diameter in px

export interface AvatarCropParams {
  zoom: number; // 1.0 to 3.0
  offsetX: number; // pan X in viewport pixels
  offsetY: number; // pan Y in viewport pixels
  viewportSize?: number; // defaults to AVATAR_CROP_VIEWPORT_PX
}

export interface AvatarDrawRect {
  renderedWidth: number;
  renderedHeight: number;
  imgLeft: number;
  imgTop: number;
  maxOffsetX: number;
  maxOffsetY: number;
  clampedOffsetX: number;
  clampedOffsetY: number;
}

/**
 * Pure geometry helper computing exact rendered image dimensions and clamped offsets
 * inside a square crop viewport so preview and 256x256 canvas export match 1:1 pixel-for-pixel.
 */
export function computeAvatarDrawRect(
  naturalWidth: number,
  naturalHeight: number,
  zoom: number,
  offsetX: number,
  offsetY: number,
  viewportSize: number = AVATAR_CROP_VIEWPORT_PX
): AvatarDrawRect {
  const safeW = Math.max(1, naturalWidth);
  const safeH = Math.max(1, naturalHeight);
  const safeZoom = Math.min(3, Math.max(1, Number.isFinite(zoom) ? zoom : 1));
  const safeVp = Math.max(1, viewportSize);

  const baseScale = safeVp / Math.min(safeW, safeH);
  const totalScale = baseScale * safeZoom;
  const renderedWidth = safeW * totalScale;
  const renderedHeight = safeH * totalScale;

  const maxOffsetX = Math.max(0, (renderedWidth - safeVp) / 2);
  const maxOffsetY = Math.max(0, (renderedHeight - safeVp) / 2);

  const clampedOffsetX = Math.min(maxOffsetX, Math.max(-maxOffsetX, Number.isFinite(offsetX) ? offsetX : 0));
  const clampedOffsetY = Math.min(maxOffsetY, Math.max(-maxOffsetY, Number.isFinite(offsetY) ? offsetY : 0));

  const imgLeft = (safeVp - renderedWidth) / 2 + clampedOffsetX;
  const imgTop = (safeVp - renderedHeight) / 2 + clampedOffsetY;

  return {
    renderedWidth,
    renderedHeight,
    imgLeft,
    imgTop,
    maxOffsetX,
    maxOffsetY,
    clampedOffsetX,
    clampedOffsetY,
  };
}

/**
 * Validates a raw image file selected by the user before opening the crop modal.
 */
export function validateRawAvatarFile(file: File): string | null {
  if (!file.type.startsWith('image/')) {
    return 'File harus berupa gambar (JPG, PNG, atau WebP).';
  }
  if (file.type === 'image/svg+xml') {
    return 'Format SVG tidak didukung untuk foto profil. Gunakan JPG, PNG, atau WebP.';
  }
  if (file.size > MAX_RAW_AVATAR_INPUT_BYTES) {
    return 'Ukuran file asli terlalu besar (maksimal 10 MB).';
  }
  return null;
}

function loadImageElement(
  file: File
): Promise<{ width: number; height: number; source: CanvasImageSource; cleanup: () => void }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        source: img,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Gagal membaca gambar. Pastikan file berupa foto JPG, PNG, atau WebP.'));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

/**
 * Crops the image according to user's pan & zoom (defaults to centered 1x cover crop),
 * resizes to 256x256 px, and compresses to WebP (fallback JPEG) (~20-45 KB).
 */
export async function compressAvatarImage(
  file: File,
  crop: AvatarCropParams = { zoom: 1, offsetX: 0, offsetY: 0, viewportSize: AVATAR_CROP_VIEWPORT_PX }
): Promise<File> {
  const rawErr = validateRawAvatarFile(file);
  if (rawErr) {
    throw new Error(rawErr);
  }

  const { width, height, source, cleanup } = await loadImageElement(file);

  try {
    const canvas = document.createElement('canvas');
    canvas.width = TARGET_AVATAR_SIZE_PX;
    canvas.height = TARGET_AVATAR_SIZE_PX;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser tidak mendukung pemrosesan gambar Canvas.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const vpSize = crop.viewportSize || AVATAR_CROP_VIEWPORT_PX;
    const rect = computeAvatarDrawRect(width, height, crop.zoom, crop.offsetX, crop.offsetY, vpSize);
    const outRatio = TARGET_AVATAR_SIZE_PX / vpSize;

    ctx.drawImage(
      source,
      rect.imgLeft * outRatio,
      rect.imgTop * outRatio,
      rect.renderedWidth * outRatio,
      rect.renderedHeight * outRatio
    );

    // Prefer WebP for smallest file size; fallback to JPEG if browser encodes PNG instead of WebP
    let blob = await canvasToBlob(canvas, 'image/webp', 0.82);
    let finalMime = 'image/webp';
    let finalExt = 'webp';

    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', 0.85);
      finalMime = 'image/jpeg';
      finalExt = 'jpg';
    }

    if (!blob) {
      throw new Error('Gagal mengompresi foto profil.');
    }

    // Extra compression pass if blob is unusually large
    if (blob.size > 480 * 1024) {
      const tighter = await canvasToBlob(canvas, finalMime, 0.65);
      if (tighter) blob = tighter;
    }

    return new File([blob], `avatar.${finalExt}`, { type: finalMime });
  } finally {
    cleanup();
  }
}
