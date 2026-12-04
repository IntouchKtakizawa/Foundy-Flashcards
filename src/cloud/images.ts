import { deleteObject, getBlob, getDownloadURL, getMetadata, ref, uploadString, type FirebaseStorage } from 'firebase/storage';

/**
 * Card images live inline as data URLs in IndexedDB (so they work offline and
 * travel with backups). In the cloud they are moved to Firebase Storage, and
 * the Firestore document only holds a short reference. This keeps documents
 * far below Firestore's 1 MiB limit and avoids re-sending image bytes on
 * every text edit.
 */

/** Marker stored in Firestore in place of an image data URL. */
export const IMAGE_REF_PREFIX = 'fbimg:';

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read image'));
    reader.readAsDataURL(blob);
  });
}

export class ImageStore {
  private uploaded = new Set<string>();
  private downloaded = new Map<string, string>();

  constructor(
    private readonly storage: FirebaseStorage,
    /** Folder for this store, e.g. "users/{uid}/images" or "publicDecks/{slug}/images". */
    private readonly folder: string,
  ) {}

  /** Upload a data URL (content-addressed, so identical images are stored once) and return its path. */
  async upload(dataUrl: string): Promise<string> {
    const hash = await sha256Hex(dataUrl);
    const path = `${this.folder}/${hash}`;
    if (!this.uploaded.has(path)) {
      const r = ref(this.storage, path);
      // Content-addressed: if the object exists it is byte-identical, so skip the upload.
      const exists = await getMetadata(r).then(
        () => true,
        () => false,
      );
      const mime = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'image/webp';
      if (!exists) await uploadString(r, dataUrl, 'data_url', { contentType: mime, cacheControl: 'private, max-age=31536000, immutable' });
      this.uploaded.add(path);
      this.downloaded.set(path, dataUrl);
    }
    return path;
  }

  /** Public, token-bearing URL (used for shared decks). */
  async uploadPublic(dataUrl: string): Promise<string> {
    const path = await this.upload(dataUrl);
    return getDownloadURL(ref(this.storage, path));
  }

  /**
   * Turn a stored path back into something an <img> can show. Prefers a data
   * URL (works offline); falls back to an https URL if the bucket has no CORS
   * configuration. Throws if neither works, so a sync never replaces a local
   * image with nothing.
   */
  async download(path: string): Promise<string> {
    const cached = this.downloaded.get(path);
    if (cached) return cached;
    const r = ref(this.storage, path);
    let out: string;
    try {
      out = await blobToDataUrl(await getBlob(r));
    } catch {
      out = await getDownloadURL(r);
    }
    this.downloaded.set(path, out);
    return out;
  }

  async remove(path: string): Promise<void> {
    try {
      await deleteObject(ref(this.storage, path));
    } catch (e) {
      if ((e as { code?: string }).code !== 'storage/object-not-found') throw e;
    }
  }
}

/** Largest inline image kept in a Firestore document when Storage is not configured. */
export const MAX_INLINE_IMAGE_CHARS = 300_000;
