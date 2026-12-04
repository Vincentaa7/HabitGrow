// src/lib/utils/avatar-compress.ts

const MAX_RAW_INPUT_BYTES = 10 * 1024 * 1024; // 10 MB raw camera photo input limit
const TARGET_SIZE_PX = 256; // Crisp 256x256 square avatar (~20-45 KB in WebP)

function loadImageElement(file: File): Promise<{ width: number; height: number; source: CanvasImageSource; cleanup: () => void }> {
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
 * Center-crops any user image to a 1:1 square, resizes to 256x256 px,
 * and compresses it to WebP (fallback JPEG) so each avatar uses only ~20-45 KB in Storage.
 */
export async function compressAvatarImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File harus berupa gambar (JPG, PNG, atau WebP).');
  }

  if (file.type === 'image/svg+xml') {
    throw new Error('Format SVG tidak didukung untuk foto profil. Gunakan JPG, PNG, atau WebP.');
  }

  if (file.size > MAX_RAW_INPUT_BYTES) {
    throw new Error('Ukuran file asli terlalu besar (maksimal 10 MB).');
  }

  const { width, height, source, cleanup } = await loadImageElement(file);

  try {
    const canvas = document.createElement('canvas');
    canvas.width = TARGET_SIZE_PX;
    canvas.height = TARGET_SIZE_PX;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser tidak mendukung pemrosesan gambar Canvas.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Center-crop to square
    const cropSize = Math.min(width, height);
    const sx = Math.floor((width - cropSize) / 2);
    const sy = Math.floor((height - cropSize) / 2);

    ctx.drawImage(source, sx, sy, cropSize, cropSize, 0, 0, TARGET_SIZE_PX, TARGET_SIZE_PX);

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
