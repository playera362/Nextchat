import type { VaultCategory, VaultEntry } from '../types';

const VAULT_DB_NAME = 'nexchat_vault_db';
const VAULT_DB_VERSION = 1;
const DEVICE_HANDLE_KEY = 'nexchat_root_dir_handle';

export const NEXCHAT_SUBFOLDERS: VaultCategory[] = [
  'Media',
  'Videos',
  'Documents',
  'Voice',
  'Data',
  'Obb',
];

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandle>;
}

interface PermissionCapableHandle extends FileSystemDirectoryHandle {
  queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

interface NexChatAndroidBridge {
  startSave?: (transferId: string, fileName: string, mimeType: string, category: string) => boolean;
  appendSaveChunk?: (transferId: string, base64Chunk: string) => boolean;
  finishSave?: (transferId: string, alsoSaveToDownloads: boolean) => boolean;
}

function getAndroidBridge(): NexChatAndroidBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { NexChatAndroid?: NexChatAndroidBridge }).NexChatAndroid;
  if (
    bridge &&
    typeof bridge.startSave === 'function' &&
    typeof bridge.appendSaveChunk === 'function' &&
    typeof bridge.finishSave === 'function'
  ) {
    return bridge;
  }
  return null;
}

async function writeToAndroidNativeFolders(
  blob: Blob,
  fileName: string,
  mimeType: string,
  category: VaultCategory,
  alsoSaveToDownloads: boolean
): Promise<boolean> {
  const bridge = getAndroidBridge();
  if (!bridge) return false;
  // Guard very huge blobs (> 120 MB) from base64 bridge memory spikes
  if (blob.size > 120 * 1024 * 1024) return false;

  const transferId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  try {
    const started = bridge.startSave!(transferId, fileName, mimeType || 'application/octet-stream', category);
    if (!started) return false;

    const CHUNK_BYTES = 256 * 1024; // multiple of 3 (approx) -> clean chunks
    const buffer = new Uint8Array(await blob.arrayBuffer());
    for (let offset = 0; offset < buffer.length; offset += CHUNK_BYTES) {
      const slice = buffer.subarray(offset, Math.min(buffer.length, offset + CHUNK_BYTES));
      let binary = '';
      for (let i = 0; i < slice.length; i += 8192) {
        binary += String.fromCharCode(...slice.subarray(i, Math.min(slice.length, i + 8192)));
      }
      const ok = bridge.appendSaveChunk!(transferId, btoa(binary));
      if (!ok) return false;
    }
    return bridge.finishSave!(transferId, alsoSaveToDownloads);
  } catch {
    return false;
  }
}

export function classifyFileCategory(fileName: string, mimeType: string, isVoice = false): VaultCategory {
  if (isVoice) return 'Voice';
  const lowerName = fileName.toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();
  if (lowerName.endsWith('.obb')) return 'Obb';
  if (lowerName.endsWith('.json') || lowerName.endsWith('.db') || lowerName.endsWith('.sqlite')) {
    return 'Data';
  }
  if (lowerMime.startsWith('video/')) return 'Videos';
  if (lowerMime.startsWith('image/')) return 'Media';
  if (lowerMime.startsWith('audio/')) return 'Voice';
  return 'Documents';
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(VAULT_DB_NAME, VAULT_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('entries')) {
        db.createObjectStore('entries', { keyPath: 'fileId' });
      }
      if (!db.objectStoreNames.contains('blobs')) {
        db.createObjectStore('blobs', { keyPath: 'fileId' });
      }
      if (!db.objectStoreNames.contains('handles')) {
        db.createObjectStore('handles', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open vault DB'));
  });
}

export function supportsDeviceDirectoryPicker(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function'
  );
}

async function getSavedRootHandle(): Promise<PermissionCapableHandle | null> {
  try {
    const db = await openVaultDb();
    return await new Promise((resolve) => {
      const tx = db.transaction('handles', 'readonly');
      const req = tx.objectStore('handles').get(DEVICE_HANDLE_KEY);
      req.onsuccess = () => {
        const res = req.result as { handle?: PermissionCapableHandle } | undefined;
        resolve(res?.handle || null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function getLinkedDeviceFolderName(): Promise<string | null> {
  const handle = await getSavedRootHandle();
  return handle ? handle.name : null;
}

async function ensureNexChatSubfolders(root: FileSystemDirectoryHandle): Promise<FileSystemDirectoryHandle> {
  const nexDir = await root.getDirectoryHandle('NexChat', { create: true });
  for (const folder of NEXCHAT_SUBFOLDERS) {
    await nexDir.getDirectoryHandle(folder, { create: true });
  }
  return nexDir;
}

export async function linkDeviceFolder(): Promise<{ folderName: string }> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) {
    throw new Error(
      'Folder picker is not supported in this browser; files will save via Downloads and the built-in NexChat Vault.'
    );
  }
  const picked = await picker({ id: 'nexchat_storage', mode: 'readwrite' });
  await ensureNexChatSubfolders(picked);

  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('handles', 'readwrite');
    tx.objectStore('handles').put({ key: DEVICE_HANDLE_KEY, handle: picked });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return { folderName: `${picked.name}/NexChat` };
}

export async function unlinkDeviceFolder(): Promise<void> {
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction('handles', 'readwrite');
      tx.objectStore('handles').delete(DEVICE_HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

async function writeToOpfsVault(
  category: VaultCategory,
  fileId: string,
  fileName: string,
  blob: Blob
): Promise<boolean> {
  try {
    if (!navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
      return false;
    }
    const opfsRoot = await navigator.storage.getDirectory();
    const nexDir = await ensureNexChatSubfolders(opfsRoot);
    const catDir = await nexDir.getDirectoryHandle(category, { create: true });
    const safeDiskName = `${fileId}_${fileName.replace(/[/\\?%*:|"<>]/g, '_')}`;
    const fileHandle = await catDir.getFileHandle(safeDiskName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

async function writeToLinkedDeviceFolder(
  category: VaultCategory,
  fileName: string,
  blob: Blob
): Promise<boolean> {
  try {
    const handle = await getSavedRootHandle();
    if (!handle) return false;
    let perm = handle.queryPermission ? await handle.queryPermission({ mode: 'readwrite' }) : 'granted';
    if (perm !== 'granted' && handle.requestPermission) {
      perm = await handle.requestPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted') return false;

    const nexDir = await ensureNexChatSubfolders(handle);
    const catDir = await nexDir.getDirectoryHandle(category, { create: true });
    const cleanName = fileName.replace(/[/\\?%*:|"<>]/g, '_') || 'file';
    const fileHandle = await catDir.getFileHandle(cleanName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    return true;
  } catch {
    return false;
  }
}

export async function saveFileToNexChatVault(
  blob: Blob,
  fileName: string,
  mimeType: string,
  fileId: string,
  isVoice = false,
  alsoSaveToDownloads = false
): Promise<{ entry: VaultEntry; savedToDeviceFolder: boolean }> {
  const category = classifyFileCategory(fileName, mimeType, isVoice);
  const entry: VaultEntry = {
    fileId,
    fileName,
    mimeType: mimeType || blob.type || 'application/octet-stream',
    size: blob.size,
    category,
    savedAt: Date.now(),
  };

  // Save metadata & blob into IndexedDB + OPFS (stores ALL files offline without overwriting)
  const opfsSaved = await writeToOpfsVault(category, fileId, fileName, blob);
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const stores = opfsSaved ? ['entries'] : ['entries', 'blobs'];
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore('entries').put(entry);
      if (!opfsSaved) {
        tx.objectStore('blobs').put({ fileId, blob });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IDB quota failures on extremely large files
  }

  // Write directly to the user's chosen Device NexChat/ folder if linked, or native Android folders in APK
  const savedToLinked = await writeToLinkedDeviceFolder(category, fileName, blob);
  const savedToAndroid = await writeToAndroidNativeFolders(
    blob,
    fileName,
    mimeType || blob.type || 'application/octet-stream',
    category,
    alsoSaveToDownloads
  );

  return { entry, savedToDeviceFolder: savedToLinked || savedToAndroid };
}

export async function listVaultFiles(): Promise<VaultEntry[]> {
  try {
    const db = await openVaultDb();
    return await new Promise<VaultEntry[]>((resolve) => {
      const tx = db.transaction('entries', 'readonly');
      const req = tx.objectStore('entries').getAll();
      req.onsuccess = () => {
        const entries = (req.result as VaultEntry[]) || [];
        entries.sort((a, b) => b.savedAt - a.savedAt);
        resolve(entries);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function getVaultFileBlob(entry: VaultEntry): Promise<Blob | null> {
  // Check OPFS first
  try {
    if (navigator.storage && typeof navigator.storage.getDirectory === 'function') {
      const opfsRoot = await navigator.storage.getDirectory();
      const nexDir = await opfsRoot.getDirectoryHandle('NexChat', { create: false });
      const catDir = await nexDir.getDirectoryHandle(entry.category, { create: false });
      const safeDiskName = `${entry.fileId}_${entry.fileName.replace(/[/\\?%*:|"<>]/g, '_')}`;
      const fh = await catDir.getFileHandle(safeDiskName, { create: false });
      return await fh.getFile();
    }
  } catch {
    // Fall back to IDB blobs store
  }

  try {
    const db = await openVaultDb();
    return await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction('blobs', 'readonly');
      const req = tx.objectStore('blobs').get(entry.fileId);
      req.onsuccess = () => {
        const res = req.result as { blob?: Blob } | undefined;
        resolve(res?.blob || null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function getVaultFileBlobById(fileId: string): Promise<Blob | null> {
  try {
    const db = await openVaultDb();
    const entry = await new Promise<VaultEntry | undefined>((resolve) => {
      const tx = db.transaction('entries', 'readonly');
      const req = tx.objectStore('entries').get(fileId);
      req.onsuccess = () => resolve(req.result as VaultEntry | undefined);
      req.onerror = () => resolve(undefined);
    });
    if (entry) {
      const fromEntry = await getVaultFileBlob(entry);
      if (fromEntry) return fromEntry;
    }

    return await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction('blobs', 'readonly');
      const req = tx.objectStore('blobs').get(fileId);
      req.onsuccess = () => {
        const res = req.result as { blob?: Blob } | undefined;
        resolve(res?.blob || null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export function triggerBrowserSave(blob: Blob, fileName: string): void {
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
}

export async function downloadAndSaveToDevice(
  url: string | null,
  fileName: string,
  mimeType: string,
  fileId: string,
  knownSize?: number | null
): Promise<{ savedToDeviceFolder: boolean; savedToVault: boolean }> {
  // 1. Offline-first: check if already in local NexChat Vault (OPFS / IndexedDB)!
  // This lets the sender or recipient save videos/files to Mobile Downloads & NexChat/ folder 100% OFFLINE.
  const localBlob = await getVaultFileBlobById(fileId);
  if (localBlob) {
    const resolvedMime = mimeType || localBlob.type || 'application/octet-stream';
    const category = classifyFileCategory(fileName, resolvedMime);
    const savedToLinked = await writeToLinkedDeviceFolder(category, fileName, localBlob);
    const savedToAndroid = await writeToAndroidNativeFolders(
      localBlob,
      fileName,
      resolvedMime,
      category,
      true
    );
    if (!savedToAndroid) {
      triggerBrowserSave(localBlob, fileName);
    }
    return { savedToDeviceFolder: savedToLinked || savedToAndroid, savedToVault: true };
  }

  if (!url) {
    throw new Error('File is not available offline yet.');
  }

  // 2. For very large online streams (> 350 MB), stream straight to mobile Downloads folder
  if (knownSize && knownSize > 350 * 1024 * 1024) {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return { savedToDeviceFolder: false, savedToVault: false };
  }

  // 3. Otherwise fetch, store in NexChat Vault + linked folder, and trigger browser download
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('Failed to download file');
  }
  const blob = await res.blob();
  const resolvedMime = mimeType || blob.type || 'application/octet-stream';
  const { savedToDeviceFolder } = await saveFileToNexChatVault(
    blob,
    fileName,
    resolvedMime,
    fileId,
    false,
    true
  );

  if (!getAndroidBridge()) {
    triggerBrowserSave(blob, fileName);
  }
  return { savedToDeviceFolder, savedToVault: true };
}
