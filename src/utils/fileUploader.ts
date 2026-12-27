import { auth } from '../firebase';
import { apiUrl } from './apiConfig';

export interface UploadedFileResult {
  fileId: string;
  originalName: string;
  mimeType: string;
  totalSize: number;
  ticket: string;
}

const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB per streamed chunk

async function resolveBearerToken(fallbackToken?: string): Promise<string> {
  if (auth.currentUser) {
    return await auth.currentUser.getIdToken();
  }
  if (fallbackToken) return fallbackToken;
  throw new Error('Authentication required for file transfer');
}

export async function uploadFileInChunks(
  file: Blob,
  originalName: string,
  mimeType: string,
  fallbackToken?: string,
  onProgress?: (uploadedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal
): Promise<UploadedFileResult> {
  const totalSize = file.size;
  const totalChunks = totalSize === 0 ? 0 : Math.ceil(totalSize / CHUNK_SIZE);
  const resolvedMime = mimeType || 'application/octet-stream';

  const initToken = await resolveBearerToken(fallbackToken);
  const initRes = await fetch(apiUrl('/api/files/init'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${initToken}`,
    },
    body: JSON.stringify({
      originalName,
      mimeType: resolvedMime,
      totalSize,
      totalChunks,
    }),
    signal,
  });

  if (!initRes.ok) {
    const err = (await initRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to initialize file upload');
  }

  const { fileId } = (await initRes.json()) as { fileId: string; originalName: string };

  let offset = 0;
  let chunkIndex = 0;

  while (offset < totalSize) {
    if (signal?.aborted) {
      throw new DOMException('Upload cancelled', 'AbortError');
    }

    const end = Math.min(totalSize, offset + CHUNK_SIZE);
    const slice = file.slice(offset, end);

    let uploaded = false;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const chunkToken = await resolveBearerToken(fallbackToken);
        const chunkRes = await fetch(
          apiUrl(`/api/files/${encodeURIComponent(fileId)}/chunk?offset=${offset}&index=${chunkIndex}`),
          {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/octet-stream',
              Authorization: `Bearer ${chunkToken}`,
            },
            body: slice,
            signal,
          }
        );

        if (!chunkRes.ok) {
          const errBody = (await chunkRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `Chunk ${chunkIndex} failed`);
        }

        uploaded = true;
        break;
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        lastError = err;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }

    if (!uploaded) {
      throw lastError instanceof Error ? lastError : new Error('File chunk upload failed');
    }

    offset = end;
    chunkIndex++;
    onProgress?.(offset, totalSize);
  }

  const completeToken = await resolveBearerToken(fallbackToken);
  const completeRes = await fetch(apiUrl(`/api/files/${encodeURIComponent(fileId)}/complete`), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${completeToken}`,
    },
    signal,
  });

  if (!completeRes.ok) {
    const err = (await completeRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || 'Failed to finalize upload');
  }

  const data = (await completeRes.json()) as {
    file: {
      id: string;
      originalName: string;
      mimeType: string;
      totalSize: number;
      ticket: string;
    };
  };

  return {
    fileId: data.file.id,
    originalName: data.file.originalName,
    mimeType: data.file.mimeType,
    totalSize: data.file.totalSize,
    ticket: data.file.ticket,
  };
}
