// src/app/api/profile/avatar/route.ts
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getAdminWriteClient } from '@/lib/supabase/admin';
import {
  ALLOWED_AVATAR_MIMES,
  AVATAR_BUCKET_NAME,
  MAX_AVATAR_BYTES,
  validateAvatarPayload,
} from '@/lib/utils/avatar-validation';

const ALL_AVATAR_EXTS = ['webp', 'jpg', 'png'] as const;

async function ensureAvatarsBucketExists(
  storageClient: ReturnType<typeof getAdminWriteClient>
): Promise<void> {
  const { error } = await storageClient.storage.createBucket(AVATAR_BUCKET_NAME, {
    public: true,
    fileSizeLimit: MAX_AVATAR_BYTES,
    allowedMimeTypes: [...ALLOWED_AVATAR_MIMES],
  });
  // Ignore "already exists" error if another request created it concurrently
  if (error && !error.message.toLowerCase().includes('already exists')) {
    console.warn('Create avatars bucket warning:', error.message);
  }
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Silakan login terlebih dahulu' } },
        { status: 401 }
      );
    }

    const formData = await request.formData();
    const file = formData.get('file');

    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: { code: 'BAD_REQUEST', message: 'File foto profil wajib disertakan.' } },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const validation = validateAvatarPayload(bytes);

    if (!validation.valid || !validation.format) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_IMAGE',
            message: validation.error || 'Format gambar tidak valid.',
          },
        },
        { status: 400 }
      );
    }

    const { mime, ext } = validation.format;
    const targetPath = `${user.id}/avatar.${ext}`;
    const adminDb = getAdminWriteClient(supabase);

    // 1. Upload with upsert: true so old avatar is overwritten in-place (0 storage bloat)
    let uploadRes = await adminDb.storage
      .from(AVATAR_BUCKET_NAME)
      .upload(targetPath, bytes, {
        contentType: mime,
        upsert: true,
        cacheControl: '31536000',
      });

    // Auto-create bucket on first upload if migration 008 hasn't been executed manually yet
    if (uploadRes.error && uploadRes.error.message.toLowerCase().includes('bucket')) {
      await ensureAvatarsBucketExists(adminDb);
      uploadRes = await adminDb.storage
        .from(AVATAR_BUCKET_NAME)
        .upload(targetPath, bytes, {
          contentType: mime,
          upsert: true,
          cacheControl: '31536000',
        });
    }

    if (uploadRes.error) {
      throw new Error(`Gagal mengunggah foto ke Storage: ${uploadRes.error.message}`);
    }

    // 2. Clean up any alternate extension so each user strictly occupies at most 1 file in Storage
    const stalePaths = ALL_AVATAR_EXTS.filter((e) => e !== ext).map((e) => `${user.id}/avatar.${e}`);
    if (stalePaths.length > 0) {
      await adminDb.storage.from(AVATAR_BUCKET_NAME).remove(stalePaths).catch(() => null);
    }

    // 3. Build cache-busted public URL and save ONLY the lightweight URL string in `profiles.avatar_url`
    const { data: publicUrlData } = adminDb.storage
      .from(AVATAR_BUCKET_NAME)
      .getPublicUrl(targetPath);

    const cacheBustedUrl = `${publicUrlData.publicUrl}?v=${Date.now()}`;

    const { error: profileError } = await adminDb
      .from('profiles')
      .update({
        avatar_url: cacheBustedUrl,
        updated_at: new Date().toISOString(),
      })
      .eq('id', user.id);

    if (profileError) {
      throw new Error(`Gagal menyimpan URL foto profil: ${profileError.message}`);
    }

    return NextResponse.json({
      success: true,
      message: 'Foto profil berhasil diperbarui!',
      data: {
        avatar_url: cacheBustedUrl,
        size_bytes: bytes.length,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Gagal memperbarui foto profil';
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_SERVER_ERROR', message } },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Silakan login terlebih dahulu' } },
        { status: 401 }
      );
    }

    const adminDb = getAdminWriteClient(supabase);
    const pathsToRemove = ALL_AVATAR_EXTS.map((ext) => `${user.id}/avatar.${ext}`);

    await Promise.all([
      adminDb.storage.from(AVATAR_BUCKET_NAME).remove(pathsToRemove).catch(() => null),
      adminDb
        .from('profiles')
        .update({
          avatar_url: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', user.id),
    ]);

    return NextResponse.json({
      success: true,
      message: 'Foto profil berhasil dihapus.',
      data: {
        avatar_url: null,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Gagal menghapus foto profil';
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_SERVER_ERROR', message } },
      { status: 500 }
    );
  }
}
