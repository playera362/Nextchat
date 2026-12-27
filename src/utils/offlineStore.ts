import type { AuthUser, ChatMessage, ChatThread, StatusItem, UserPublic } from '../types';

const DB_NAME = 'nexchat_offline_db';
const DB_VERSION = 2;

export interface QueuedOfflineMessage {
  localId: string;
  senderId: string;
  receiverId: string;
  type: 'text' | 'file' | 'voice';
  content: string;
  fileId?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  fileMime?: string | null;
  voiceDuration?: number | null;
  replyToId: string | null;
  createdAt: number;
}

export interface OfflineAccountRecord {
  user: AuthUser;
  salt: string;
  passwordHash: string;
  synced: boolean;
  updatedAt: number;
}

export interface OfflineContactRecord {
  key: string; // `${ownerId}:${contact.id}`
  ownerId: string;
  contact: UserPublic;
  nickname: string | null;
  createdAt: number;
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('threads')) {
        db.createObjectStore('threads', { keyPath: 'userId' });
      }
      if (!db.objectStoreNames.contains('messages')) {
        db.createObjectStore('messages', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('outbox')) {
        const store = db.createObjectStore('outbox', { keyPath: 'localId' });
        store.createIndex('senderId', 'senderId', { unique: false });
      }
      if (!db.objectStoreNames.contains('accounts')) {
        const acc = db.createObjectStore('accounts', { keyPath: 'id' });
        acc.createIndex('email', 'email', { unique: true });
        acc.createIndex('uid', 'uid', { unique: true });
      }
      if (!db.objectStoreNames.contains('contacts')) {
        const contacts = db.createObjectStore('contacts', { keyPath: 'key' });
        contacts.createIndex('ownerId', 'ownerId', { unique: false });
      }
      if (!db.objectStoreNames.contains('statuses')) {
        db.createObjectStore('statuses', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open offline DB'));
  });
}

// --- Web Crypto Password Hashing for Offline Auth ---

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const input = new TextEncoder().encode(`${salt}:${password}`);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', input);
    return toHex(new Uint8Array(digest));
  }
  // Deterministic fallback hash only if subtle crypto is unavailable in insecure origin
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input[i];
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function generateSalt(): string {
  const arr = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return toHex(arr);
}

function generateUid(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const pick = (n: number) =>
    Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `NX-${pick(4)}-${pick(4)}`;
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `off-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function makeOfflineToken(userId: string): string {
  return `offline-token:${userId}`;
}

export function isOfflineToken(token: string | null | undefined): boolean {
  return Boolean(token && token.startsWith('offline-token:'));
}

export function isPackagedOfflineHost(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.location.hostname === 'appassets.androidplatform.net'
  );
}

export function shouldUseOfflineOnly(token?: string | null): boolean {
  return (typeof navigator !== 'undefined' && !navigator.onLine) || isOfflineToken(token);
}

// --- Offline Accounts ---

export async function cacheOnlineAccount(user: AuthUser, plainPassword?: string): Promise<void> {
  try {
    const db = await openOfflineDb();
    const existing = await new Promise<
      (OfflineAccountRecord & { id: string; email: string; uid: string }) | undefined
    >((resolve) => {
      const tx = db.transaction('accounts', 'readonly');
      const req = tx.objectStore('accounts').get(user.id);
      req.onsuccess = () =>
        resolve(req.result as (OfflineAccountRecord & { id: string; email: string; uid: string }) | undefined);
      req.onerror = () => resolve(undefined);
    });

    const salt = existing?.salt || generateSalt();
    const passwordHash = plainPassword
      ? await hashPassword(plainPassword, salt)
      : existing?.passwordHash || '';

    const record = {
      id: user.id,
      email: user.email.toLowerCase(),
      uid: user.uid.toUpperCase(),
      user,
      salt,
      passwordHash,
      synced: true,
      updatedAt: Date.now(),
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('accounts', 'readwrite');
      tx.objectStore('accounts').put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage error
  }
}

export async function registerOfflineAccount(
  name: string,
  email: string,
  password: string
): Promise<{ token: string; user: AuthUser }> {
  const normalizedEmail = email.trim().toLowerCase();
  const db = await openOfflineDb();

  const existing = await new Promise<OfflineAccountRecord | undefined>((resolve) => {
    const tx = db.transaction('accounts', 'readonly');
    const req = tx.objectStore('accounts').index('email').get(normalizedEmail);
    req.onsuccess = () => resolve(req.result as OfflineAccountRecord | undefined);
    req.onerror = () => resolve(undefined);
  });

  if (existing) {
    throw new Error('An offline account with this email already exists on this device.');
  }

  const now = Date.now();
  const id = generateUuid();
  const uid = generateUid();
  const salt = generateSalt();
  const passwordHash = await hashPassword(password, salt);

  const user: AuthUser = {
    id,
    uid,
    name: name.trim(),
    email: normalizedEmail,
    bio: 'Available on NexChat (Offline Ready)',
    avatarUrl: null,
    online: false,
    lastSeen: now,
    createdAt: now,
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('accounts', 'readwrite');
    tx.objectStore('accounts').put({
      id: user.id,
      email: normalizedEmail,
      uid,
      user,
      salt,
      passwordHash,
      synced: false,
      updatedAt: now,
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return { token: makeOfflineToken(user.id), user };
}

export async function loginOfflineAccount(
  email: string,
  password: string
): Promise<{ token: string; user: AuthUser }> {
  const normalizedEmail = email.trim().toLowerCase();
  const db = await openOfflineDb();

  const record = await new Promise<OfflineAccountRecord | undefined>((resolve) => {
    const tx = db.transaction('accounts', 'readonly');
    const req = tx.objectStore('accounts').index('email').get(normalizedEmail);
    req.onsuccess = () => resolve(req.result as OfflineAccountRecord | undefined);
    req.onerror = () => resolve(undefined);
  });

  if (!record || !record.passwordHash) {
    throw new Error('Account not cached on this device for offline login. Connect once or Create Account offline.');
  }

  const candidateHash = await hashPassword(password, record.salt);
  if (candidateHash !== record.passwordHash) {
    throw new Error('Invalid email or password.');
  }

  return { token: makeOfflineToken(record.user.id), user: record.user };
}

export async function updateOfflineAccountProfile(user: AuthUser): Promise<void> {
  try {
    const db = await openOfflineDb();
    const existing = await new Promise<
      (OfflineAccountRecord & { id: string; email: string; uid: string }) | undefined
    >((resolve) => {
      const tx = db.transaction('accounts', 'readonly');
      const req = tx.objectStore('accounts').get(user.id);
      req.onsuccess = () =>
        resolve(req.result as (OfflineAccountRecord & { id: string; email: string; uid: string }) | undefined);
      req.onerror = () => resolve(undefined);
    });
    if (!existing) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction('accounts', 'readwrite');
      tx.objectStore('accounts').put({ ...existing, user, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function lookupOfflineUserByUid(uid: string): Promise<UserPublic | null> {
  const cleanUid = uid.trim().toUpperCase();
  try {
    const db = await openOfflineDb();
    const acc = await new Promise<OfflineAccountRecord | undefined>((resolve) => {
      const tx = db.transaction('accounts', 'readonly');
      const req = tx.objectStore('accounts').index('uid').get(cleanUid);
      req.onsuccess = () => resolve(req.result as OfflineAccountRecord | undefined);
      req.onerror = () => resolve(undefined);
    });
    if (acc?.user) {
      return {
        id: acc.user.id,
        uid: acc.user.uid,
        name: acc.user.name,
        bio: acc.user.bio,
        avatarUrl: acc.user.avatarUrl,
        online: false,
        lastSeen: acc.user.lastSeen,
      };
    }

    // Also search cached contacts & cached threads across accounts
    const allContacts = await new Promise<OfflineContactRecord[]>((resolve) => {
      const tx = db.transaction('contacts', 'readonly');
      const req = tx.objectStore('contacts').getAll();
      req.onsuccess = () => resolve((req.result as OfflineContactRecord[]) || []);
      req.onerror = () => resolve([]);
    });
    const matchedContact = allContacts.find((c) => c.contact.uid.toUpperCase() === cleanUid);
    if (matchedContact) return matchedContact.contact;
  } catch {
    // Ignore
  }
  return null;
}

// --- Offline Contacts ---

export async function saveOfflineContact(
  ownerId: string,
  contact: UserPublic,
  nickname: string | null = null
): Promise<void> {
  try {
    const db = await openOfflineDb();
    const record: OfflineContactRecord = {
      key: `${ownerId}:${contact.id}`,
      ownerId,
      contact,
      nickname,
      createdAt: Date.now(),
    };
    await new Promise<void>((resolve) => {
      const tx = db.transaction('contacts', 'readwrite');
      tx.objectStore('contacts').put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function getOfflineContacts(ownerId: string): Promise<OfflineContactRecord[]> {
  try {
    const db = await openOfflineDb();
    return await new Promise<OfflineContactRecord[]>((resolve) => {
      const tx = db.transaction('contacts', 'readonly');
      const req = tx.objectStore('contacts').index('ownerId').getAll(ownerId);
      req.onsuccess = () => resolve((req.result as OfflineContactRecord[]) || []);
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function removeOfflineContact(ownerId: string, contactId: string): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction('contacts', 'readwrite');
      tx.objectStore('contacts').delete(`${ownerId}:${contactId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

// --- Offline Threads & Messages ---

export async function cacheThreads(userId: string, threads: ChatThread[]): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('threads', 'readwrite');
      tx.objectStore('threads').put({ userId, threads, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    for (const t of threads) {
      if (t.isContact) {
        await saveOfflineContact(userId, t.peer, t.nickname);
      }
    }
  } catch {
    // Ignore storage quota errors
  }
}

export async function getCachedThreads(userId: string): Promise<ChatThread[]> {
  try {
    const db = await openOfflineDb();
    const [cachedThreads, contacts] = await Promise.all([
      new Promise<ChatThread[]>((resolve) => {
        const tx = db.transaction('threads', 'readonly');
        const req = tx.objectStore('threads').get(userId);
        req.onsuccess = () => {
          const res = req.result as { threads?: ChatThread[] } | undefined;
          resolve(res?.threads || []);
        };
        req.onerror = () => resolve([]);
      }),
      getOfflineContacts(userId),
    ]);

    const map = new Map<string, ChatThread>();
    for (const t of cachedThreads) {
      map.set(t.peer.id, t);
    }
    for (const c of contacts) {
      if (!map.has(c.contact.id)) {
        map.set(c.contact.id, {
          peer: c.contact,
          isContact: true,
          nickname: c.nickname,
          lastMessage: null,
          unreadCount: 0,
        });
      }
    }
    return Array.from(map.values());
  } catch {
    return [];
  }
}

export async function cacheMessages(
  userId: string,
  peerId: string,
  messages: ChatMessage[]
): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('messages', 'readwrite');
      tx.objectStore('messages').put({
        key: `${userId}:${peerId}`,
        messages,
        updatedAt: Date.now(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function getCachedMessages(userId: string, peerId: string): Promise<ChatMessage[]> {
  try {
    const db = await openOfflineDb();
    return await new Promise<ChatMessage[]>((resolve) => {
      const tx = db.transaction('messages', 'readonly');
      const req = tx.objectStore('messages').get(`${userId}:${peerId}`);
      req.onsuccess = () => {
        const res = req.result as { messages?: ChatMessage[] } | undefined;
        resolve(res?.messages || []);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function deliverLocalOfflineMessageToBothAccounts(
  sender: AuthUser,
  receiverPeer: UserPublic,
  message: ChatMessage
): Promise<void> {
  // Append to sender's cached conversation
  const senderMsgs = await getCachedMessages(sender.id, receiverPeer.id);
  if (!senderMsgs.some((m) => m.id === message.id)) {
    await cacheMessages(sender.id, receiverPeer.id, [...senderMsgs, message]);
  }

  // Also append directly to receiver's local cached conversation & thread list on this device!
  const receiverMsgs = await getCachedMessages(receiverPeer.id, sender.id);
  if (!receiverMsgs.some((m) => m.id === message.id)) {
    await cacheMessages(receiverPeer.id, sender.id, [...receiverMsgs, message]);
  }

  const receiverThreads = await getCachedThreads(receiverPeer.id);
  const senderPublic: UserPublic = {
    id: sender.id,
    uid: sender.uid,
    name: sender.name,
    bio: sender.bio,
    avatarUrl: sender.avatarUrl,
    online: false,
    lastSeen: message.createdAt,
  };
  const existingIdx = receiverThreads.findIndex((t) => t.peer.id === sender.id);
  let nextThreads: ChatThread[];
  if (existingIdx === -1) {
    nextThreads = [
      {
        peer: senderPublic,
        isContact: false,
        nickname: null,
        lastMessage: message,
        unreadCount: 1,
      },
      ...receiverThreads,
    ];
  } else {
    const cur = receiverThreads[existingIdx];
    const updated: ChatThread = {
      ...cur,
      lastMessage: message,
      unreadCount: cur.unreadCount + 1,
    };
    nextThreads = [
      updated,
      ...receiverThreads.slice(0, existingIdx),
      ...receiverThreads.slice(existingIdx + 1),
    ];
  }
  await cacheThreads(receiverPeer.id, nextThreads);
}

// --- Offline Outbox Queue (Text + File + Voice) ---

export async function enqueueOfflineMessage(msg: QueuedOfflineMessage): Promise<void> {
  const db = await openOfflineDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').put(msg);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getQueuedOfflineMessages(senderId: string): Promise<QueuedOfflineMessage[]> {
  try {
    const db = await openOfflineDb();
    return await new Promise<QueuedOfflineMessage[]>((resolve) => {
      const tx = db.transaction('outbox', 'readonly');
      const idx = tx.objectStore('outbox').index('senderId');
      const req = idx.getAll(senderId);
      req.onsuccess = () => {
        const items = (req.result as QueuedOfflineMessage[]) || [];
        items.sort((a, b) => a.createdAt - b.createdAt);
        resolve(items);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function removeQueuedOfflineMessage(localId: string): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').delete(localId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function migrateOfflineIdentity(
  oldUserId: string,
  serverUser: AuthUser,
  plainPassword?: string
): Promise<void> {
  if (oldUserId === serverUser.id) {
    await cacheOnlineAccount(serverUser, plainPassword);
    return;
  }
  try {
    const db = await openOfflineDb();
    await cacheOnlineAccount(serverUser, plainPassword);
    await new Promise<void>((resolve) => {
      const tx = db.transaction(['accounts', 'outbox', 'contacts', 'threads'], 'readwrite');
      tx.objectStore('accounts').delete(oldUserId);

      const outboxStore = tx.objectStore('outbox');
      const outboxReq = outboxStore.index('senderId').getAll(oldUserId);
      outboxReq.onsuccess = () => {
        const rows = (outboxReq.result as QueuedOfflineMessage[]) || [];
        for (const row of rows) {
          outboxStore.put({ ...row, senderId: serverUser.id });
        }
      };

      const contactsStore = tx.objectStore('contacts');
      const contactsReq = contactsStore.index('ownerId').getAll(oldUserId);
      contactsReq.onsuccess = () => {
        const rows = (contactsReq.result as OfflineContactRecord[]) || [];
        for (const row of rows) {
          contactsStore.delete(row.key);
          contactsStore.put({
            ...row,
            key: `${serverUser.id}:${row.contact.id}`,
            ownerId: serverUser.id,
          });
        }
      };

      const threadsStore = tx.objectStore('threads');
      const threadsReq = threadsStore.get(oldUserId);
      threadsReq.onsuccess = () => {
        const res = threadsReq.result as { userId: string; threads: ChatThread[] } | undefined;
        if (res) {
          threadsStore.delete(oldUserId);
          threadsStore.put({ userId: serverUser.id, threads: res.threads, updatedAt: Date.now() });
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function resolveQueuedPeerId(
  senderId: string,
  oldPeerId: string,
  realPeer: UserPublic
): Promise<void> {
  if (oldPeerId === realPeer.id) return;
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(['outbox', 'contacts'], 'readwrite');
      const outboxStore = tx.objectStore('outbox');
      const outboxReq = outboxStore.index('senderId').getAll(senderId);
      outboxReq.onsuccess = () => {
        const rows = (outboxReq.result as QueuedOfflineMessage[]) || [];
        for (const row of rows) {
          if (row.receiverId === oldPeerId) {
            outboxStore.put({ ...row, receiverId: realPeer.id });
          }
        }
      };

      const contactsStore = tx.objectStore('contacts');
      contactsStore.delete(`${senderId}:${oldPeerId}`);
      contactsStore.put({
        key: `${senderId}:${realPeer.id}`,
        ownerId: senderId,
        contact: realPeer,
        nickname: null,
        createdAt: Date.now(),
      });

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

// --- Offline Statuses ---

export async function cacheStatuses(items: StatusItem[]): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction('statuses', 'readwrite');
      const store = tx.objectStore('statuses');
      for (const s of items) {
        store.put(s);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function saveOfflineStatus(status: StatusItem): Promise<void> {
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction('statuses', 'readwrite');
      tx.objectStore('statuses').put(status);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function getCachedStatuses(): Promise<StatusItem[]> {
  try {
    const db = await openOfflineDb();
    const now = Date.now();
    return await new Promise<StatusItem[]>((resolve) => {
      const tx = db.transaction('statuses', 'readonly');
      const req = tx.objectStore('statuses').getAll();
      req.onsuccess = () => {
        const all = ((req.result as StatusItem[]) || []).filter((s) => s.expiresAt > now);
        all.sort((a, b) => b.createdAt - a.createdAt);
        resolve(all);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}
