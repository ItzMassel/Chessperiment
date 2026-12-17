'use server';

import 'server-only';
import { auth } from "@/auth";
import { writeFile, mkdir, readdir, unlink } from "fs/promises";
import path from "path";
import { detectImageExtension } from "@/lib/image-type";

const BUCKETS = ['avatars', 'marketplace-thumbnails'] as const;
type Bucket = typeof BUCKETS[number];


const MAX_SIZE_BYTES = 5 * 1024 * 1024;
const UPLOAD_ROOT = path.join(process.cwd(), 'public', 'uploads');

export async function uploadImage(bucket: Bucket, formData: FormData): Promise<{ success: true; url: string } | { success: false; error: string }> {
    if (!BUCKETS.includes(bucket)) {
        return { success: false, error: 'Invalid bucket' };
    }

    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) {
        return { success: false, error: 'Not authenticated' };
    }

    const file = formData.get('file');
    if (!(file instanceof File)) {
        return { success: false, error: 'No file provided' };
    }

    if (file.size > MAX_SIZE_BYTES) {
        return { success: false, error: 'File too large (max 5MB)' };
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    // Re-check on the real bytes: file.size comes from the multipart header.
    if (bytes.length > MAX_SIZE_BYTES) {
        return { success: false, error: 'File too large (max 5MB)' };
    }
    const ext = detectImageExtension(bytes);
    if (!ext) {
        return { success: false, error: 'Unsupported file type' };
    }

    const safeUserId = userId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dir = path.join(UPLOAD_ROOT, bucket, safeUserId);
    const filename = `${Date.now()}.${ext}`;

    await mkdir(dir, { recursive: true });
    // Avatars are replaced by each upload: remove the user's earlier files so they do not pile up.
    // The most recent previous one is kept, because the profile still points at it until the
    // user saves the form with the new URL. Marketplace thumbnails can belong to several items, so
    // those are kept.
    let previous: string[] = [];
    if (bucket === 'avatars') {
        try {
            previous = (await readdir(dir)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).slice(0, -1);
        } catch {
            previous = [];
        }
    }
    await writeFile(path.join(dir, filename), bytes);
    for (const old of previous) {
        if (old === filename) continue;
        try {
            await unlink(path.join(dir, old));
        } catch (error) {
            console.error('Could not delete previous upload', error);
        }
    }

    return { success: true, url: `/uploads/${bucket}/${safeUserId}/${filename}` };
}
