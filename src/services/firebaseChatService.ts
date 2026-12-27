import type { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  endBefore,
  getDoc,
  getDocs,
  increment,
  limit,
  limitToLast,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  AuthUser,
  ChannelInfo,
  ChannelPost,
  ChatMessage,
  GroupInfo,
  GroupMember,
  ReplySnippet,
  StatusItem,
  UserPublic,
} from '../types';

const UID_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const NX_UID_REGEX = /^NX-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/;

export function isValidNxUid(uid: string): boolean {
  return NX_UID_REGEX.test(uid.trim().toUpperCase());
}

export function normalizeNxUid(uid: string): string {
  return uid.trim().toUpperCase();
}

export function getChatId(userA: string, userB: string): string {
  return userA < userB ? `${userA}_${userB}` : `${userB}_${userA}`;
}

export function getSortedPair(userA: string, userB: string): [string, string] {
  return userA < userB ? [userA, userB] : [userB, userA];
}

function clip(value: string | null | undefined, maxLen: number): string {
  if (!value) return '';
  return value.length > maxLen ? value.slice(0, maxLen) : value;
}

function generateRandomNxUid(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 8; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += UID_CHARS[bytes[i] % UID_CHARS.length];
  }
  return `NX-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

function generateSafeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return clip(`${prefix}-${rand}`, 120).replace(/[^a-zA-Z0-9_-]/g, '-');
}

export interface FirestoreUserPublicDoc {
  id: string;
  uid: string;
  name: string;
  bio: string;
  avatarUrl: string;
  online: boolean;
  lastSeen: number;
}

export interface FirestoreContactDoc {
  id: string;
  contactId: string;
  uid: string;
  name: string;
  nickname: string;
  bio: string;
  avatarUrl: string;
}

export interface FirestoreChatDoc {
  id: string;
  participantA: string;
  participantB: string;
  participants: string[];
  lastMessageId: string;
  lastMessageSenderId: string;
  lastMessageType: 'none' | 'text' | 'file' | 'voice' | 'call';
  lastMessageContent: string;
  lastMessageFileName: string;
  lastMessageStatus: 'sent' | 'delivered' | 'read';
  lastMessageDeleted: boolean;
  lastMessageAtMs: number;
  unreadA: number;
  unreadB: number;
  typingA: boolean;
  typingB: boolean;
}

export interface FirestoreMessageDoc {
  id: string;
  chatId: string;
  senderId: string;
  receiverId: string;
  type: 'text' | 'file' | 'voice' | 'call';
  content: string;
  fileId: string;
  fileName: string;
  fileSize: number;
  fileMime: string;
  fileTicket: string;
  voiceDuration: number;
  replyToId: string;
  replyPreview: string;
  replySenderId: string;
  status: 'sent' | 'delivered' | 'read';
  deletedForEveryone: boolean;
  deletedBy: string[];
  starredBy: string[];
  reactions: Record<string, string>;
  createdAtMs: number;
}

export interface FirestoreCallDoc {
  id: string;
  callerId: string;
  calleeId: string;
  callerName: string;
  callerUid: string;
  callerAvatarUrl: string;
  participants: string[];
  mode: 'audio' | 'video';
  status: 'ringing' | 'answered' | 'ended' | 'rejected';
  offerSdp: string;
  answerSdp: string;
}

export interface FirestoreCandidateDoc {
  id: string;
  callId: string;
  senderId: string;
  candidate: string;
  sdpMid: string;
  sdpMLineIndex: number;
}

export function docToUserPublic(data: FirestoreUserPublicDoc): UserPublic {
  return {
    id: data.id,
    uid: data.uid,
    name: data.name,
    bio: data.bio,
    avatarUrl: data.avatarUrl ? data.avatarUrl : null,
    online: Boolean(data.online),
    lastSeen: Number(data.lastSeen) || Date.now(),
  };
}

export function docToChatMessage(docData: FirestoreMessageDoc, viewerId: string): ChatMessage {
  const deleted = Boolean(docData.deletedForEveryone);
  const replyTo: ReplySnippet | null = docData.replyToId
    ? {
        id: docData.replyToId,
        senderId: docData.replySenderId || '',
        senderName: '',
        type: 'text',
        content: docData.replyPreview || '',
        fileName: null,
        deletedForEveryone: false,
      }
    : null;

  return {
    id: docData.id,
    senderId: docData.senderId,
    receiverId: docData.receiverId,
    type: docData.type,
    content: deleted ? 'This message was deleted' : docData.content,
    fileId: deleted || !docData.fileId ? null : docData.fileId,
    fileName: deleted || !docData.fileName ? null : docData.fileName,
    fileSize: deleted || !docData.fileId ? null : Number(docData.fileSize) || 0,
    fileMime: deleted || !docData.fileMime ? null : docData.fileMime,
    fileTicket: deleted || !docData.fileTicket ? null : docData.fileTicket,
    voiceDuration: deleted || docData.type !== 'voice' ? null : Number(docData.voiceDuration) || 0,
    replyToId: docData.replyToId || null,
    replyTo,
    status: docData.status,
    deletedForEveryone: deleted,
    starred: Array.isArray(docData.starredBy) ? docData.starredBy.includes(viewerId) : false,
    reactions: deleted ? {} : docData.reactions || {},
    createdAt: Number(docData.createdAtMs) || Date.now(),
  };
}

// --- User Profile & Immutable UID Registration ---

const inFlightProfileEnsure = new Map<string, Promise<AuthUser>>();
const pendingSignupNames = new Map<string, string>();

export function setPendingSignupName(email: string, name: string): void {
  const key = email.trim().toLowerCase();
  const safe = clip(name.trim(), 60);
  if (key && safe.length >= 2) {
    pendingSignupNames.set(key, safe);
  }
}

export async function ensureUserProfile(
  fbUser: FirebaseUser,
  preferredName?: string,
  preferredUid?: string
): Promise<AuthUser> {
  const userId = fbUser.uid;
  const emailKey = (fbUser.email || '').trim().toLowerCase();
  const queuedName = emailKey ? pendingSignupNames.get(emailKey) : undefined;
  const effectivePreferredName = preferredName?.trim() || queuedName;

  const existingInFlight = inFlightProfileEnsure.get(userId);
  if (existingInFlight) {
    const profile = await existingInFlight;
    if (
      effectivePreferredName &&
      effectivePreferredName.length >= 2 &&
      profile.name !== clip(effectivePreferredName, 60)
    ) {
      const nextName = clip(effectivePreferredName, 60);
      await updateUserProfileDoc(userId, { name: nextName, bio: profile.bio }).catch(() => {});
      if (emailKey) pendingSignupNames.delete(emailKey);
      return { ...profile, name: nextName };
    }
    return profile;
  }

  const task = runEnsureUserProfile(fbUser, effectivePreferredName, preferredUid).finally(() => {
    inFlightProfileEnsure.delete(userId);
  });
  inFlightProfileEnsure.set(userId, task);
  return await task;
}

async function runEnsureUserProfile(
  fbUser: FirebaseUser,
  preferredName?: string,
  preferredUid?: string
): Promise<AuthUser> {
  const userId = fbUser.uid;
  const emailKey = (fbUser.email || '').trim().toLowerCase();
  const publicPath = `usersPublic/${userId}`;
  const privatePath = `usersPrivate/${userId}`;

  let existingPublic: FirestoreUserPublicDoc | null = null;
  let existingPrivate: { id: string; email: string; uid: string } | null = null;

  try {
    const [pubSnap, privSnap] = await Promise.all([
      getDoc(doc(db, 'usersPublic', userId)),
      getDoc(doc(db, 'usersPrivate', userId)),
    ]);
    if (pubSnap.exists()) {
      existingPublic = pubSnap.data() as FirestoreUserPublicDoc;
    }
    if (privSnap.exists()) {
      existingPrivate = privSnap.data() as { id: string; email: string; uid: string };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, publicPath);
  }

  if (existingPublic && existingPrivate) {
    const desiredName =
      preferredName && preferredName.trim().length >= 2 ? clip(preferredName.trim(), 60) : null;
    const finalName = desiredName || existingPublic.name;
    // Refresh online presence without modifying immutable fields
    try {
      await updateDoc(doc(db, 'usersPublic', userId), {
        ...(desiredName && desiredName !== existingPublic.name ? { name: desiredName } : {}),
        online: true,
        lastSeen: Date.now(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal if momentarily offline (persistent cache queues/skips)
    }
    if (emailKey) pendingSignupNames.delete(emailKey);

    return {
      ...docToUserPublic({
        ...existingPublic,
        name: finalName,
        online: true,
        lastSeen: Date.now(),
      }),
      email: existingPrivate.email || fbUser.email || '',
      createdAt: Date.now(),
    };
  }

  // First-time registration: reuse existingPublic.uid if present, else allocate collision-free UID
  let allocatedUid = existingPublic?.uid || '';
  if (!allocatedUid) {
    const candidateList: string[] = [];
    if (preferredUid && isValidNxUid(preferredUid)) {
      candidateList.push(normalizeNxUid(preferredUid));
    }
    for (let i = 0; i < 12; i++) {
      candidateList.push(generateRandomNxUid());
    }

    for (const candidate of candidateList) {
      try {
        const idxSnap = await getDoc(doc(db, 'uidIndex', candidate));
        if (!idxSnap.exists()) {
          allocatedUid = candidate;
          break;
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `uidIndex/${candidate}`);
      }
    }
    if (!allocatedUid) {
      allocatedUid = generateRandomNxUid();
    }
  }

  const rawName = (
    preferredName ||
    fbUser.displayName ||
    fbUser.email?.split('@')[0] ||
    'NexChat User'
  ).trim();
  const safeName = clip(rawName.length >= 2 ? rawName : 'NexChat User', 60);
  const safeEmail = clip(fbUser.email || `${userId}@nexchat.local`, 160);
  const safeAvatar = clip(
    fbUser.photoURL && fbUser.photoURL.startsWith('http') ? fbUser.photoURL : '',
    512
  );
  const nowMs = Date.now();

  const batch = writeBatch(db);
  if (!existingPublic) {
    batch.set(doc(db, 'usersPublic', userId), {
      id: userId,
      uid: allocatedUid,
      name: safeName,
      bio: 'Hey there! I am using NexChat.',
      avatarUrl: safeAvatar,
      online: true,
      lastSeen: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (!existingPrivate) {
    batch.set(doc(db, 'usersPrivate', userId), {
      id: userId,
      email: safeEmail,
      uid: allocatedUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const idxSnap = await getDoc(doc(db, 'uidIndex', allocatedUid));
  if (!idxSnap.exists()) {
    batch.set(doc(db, 'uidIndex', allocatedUid), {
      uid: allocatedUid,
      userId,
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    if (emailKey) pendingSignupNames.delete(emailKey);
  } catch (err) {
    // Recover cleanly if a concurrent tab/window just finished creating the profile
    try {
      const [retryPub, retryPriv] = await Promise.all([
        getDoc(doc(db, 'usersPublic', userId)),
        getDoc(doc(db, 'usersPrivate', userId)),
      ]);
      if (retryPub.exists() && retryPriv.exists()) {
        const pub = retryPub.data() as FirestoreUserPublicDoc;
        const priv = retryPriv.data() as { id: string; email: string; uid: string };
        if (emailKey) pendingSignupNames.delete(emailKey);
        return {
          ...docToUserPublic({ ...pub, online: true, lastSeen: nowMs }),
          email: priv.email || safeEmail,
          createdAt: nowMs,
        };
      }
    } catch {
      // Fall through to structured error
    }
    handleFirestoreError(err, OperationType.WRITE, `${publicPath} + ${privatePath}`);
  }

  return {
    id: userId,
    uid: allocatedUid,
    name: existingPublic?.name || safeName,
    bio: existingPublic?.bio || 'Hey there! I am using NexChat.',
    avatarUrl: (existingPublic?.avatarUrl || safeAvatar) || null,
    online: true,
    lastSeen: nowMs,
    email: existingPrivate?.email || safeEmail,
    createdAt: nowMs,
  };
}

export async function updateUserPresence(userId: string, online: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'usersPublic', userId), {
      online,
      lastSeen: Date.now(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal background presence write
  }
}

export async function updateUserProfileDoc(
  userId: string,
  updates: { name: string; bio: string; avatarUrl?: string | null }
): Promise<void> {
  const safeName = clip(updates.name.trim(), 60);
  if (safeName.length < 2) {
    throw new Error('Name must be between 2 and 60 characters.');
  }
  const safeBio = clip((updates.bio || 'Hey there! I am using NexChat.').trim(), 140);
  const payload: Record<string, unknown> = {
    name: safeName,
    bio: safeBio,
    updatedAt: serverTimestamp(),
  };
  if (updates.avatarUrl !== undefined) {
    payload.avatarUrl = clip(updates.avatarUrl || '', 512);
  }
  try {
    await updateDoc(doc(db, 'usersPublic', userId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `usersPublic/${userId}`);
  }
}

export async function getUserPublicById(userId: string): Promise<UserPublic | null> {
  try {
    const snap = await getDoc(doc(db, 'usersPublic', userId));
    if (!snap.exists()) return null;
    return docToUserPublic(snap.data() as FirestoreUserPublicDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `usersPublic/${userId}`);
  }
}

export async function lookupUserByNxUid(nxUid: string): Promise<UserPublic | null> {
  const cleaned = normalizeNxUid(nxUid);
  if (!isValidNxUid(cleaned)) {
    return null;
  }
  try {
    const idxSnap = await getDoc(doc(db, 'uidIndex', cleaned));
    if (!idxSnap.exists()) return null;
    const { userId } = idxSnap.data() as { userId: string };
    return await getUserPublicById(userId);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `uidIndex/${cleaned}`);
  }
}

export async function addContactAndEnsureChat(
  myUserId: string,
  target: UserPublic,
  nickname?: string
): Promise<void> {
  const contactRef = doc(db, 'usersPrivate', myUserId, 'contacts', target.id);
  const chatId = getChatId(myUserId, target.id);
  const chatRef = doc(db, 'chats', chatId);
  const [partA, partB] = getSortedPair(myUserId, target.id);

  try {
    const [existingContact, existingChat] = await Promise.all([
      getDoc(contactRef),
      getDoc(chatRef),
    ]);

    const batch = writeBatch(db);
    if (!existingContact.exists()) {
      batch.set(contactRef, {
        id: target.id,
        contactId: target.id,
        uid: target.uid,
        name: clip(target.name || 'NexChat User', 60),
        nickname: clip(nickname?.trim() || '', 60),
        bio: clip(target.bio || '', 140),
        avatarUrl: clip(target.avatarUrl || '', 512),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(contactRef, {
        name: clip(target.name || 'NexChat User', 60),
        nickname: clip(nickname?.trim() || '', 60),
        bio: clip(target.bio || '', 140),
        avatarUrl: clip(target.avatarUrl || '', 512),
        updatedAt: serverTimestamp(),
      });
    }

    if (!existingChat.exists()) {
      batch.set(chatRef, {
        id: chatId,
        participantA: partA,
        participantB: partB,
        participants: [partA, partB],
        lastMessageId: '',
        lastMessageSenderId: '',
        lastMessageType: 'none',
        lastMessageContent: '',
        lastMessageFileName: '',
        lastMessageStatus: 'sent',
        lastMessageDeleted: false,
        lastMessageAtMs: 0,
        unreadA: 0,
        unreadB: 0,
        typingA: false,
        typingB: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `usersPrivate/${myUserId}/contacts/${target.id}`);
  }
}

export async function removeContactDoc(myUserId: string, contactId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'usersPrivate', myUserId, 'contacts', contactId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `usersPrivate/${myUserId}/contacts/${contactId}`);
  }
}

// --- Real-Time Listeners with Unlimited Cursor Pagination ---

const PAGE_BATCH_SIZE = 250;
const MESSAGE_PAGE_SIZE = 100;

export function subscribeToContacts(
  myUserId: string,
  onData: (contacts: FirestoreContactDoc[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = `usersPrivate/${myUserId}/contacts`;
  const colRef = collection(db, 'usersPrivate', myUserId, 'contacts');
  const firstPageQ = query(colRef, limit(PAGE_BATCH_SIZE));
  let disposed = false;

  return onSnapshot(
    firstPageQ,
    async (snap) => {
      if (disposed) return;
      const byId = new Map<string, FirestoreContactDoc>();
      for (const d of snap.docs) {
        const data = d.data() as FirestoreContactDoc;
        byId.set(data.id, data);
      }
      onData(Array.from(byId.values()));

      // Seamlessly page through remaining contacts if user has > 250 contacts (no limit)
      let cursor: QueryDocumentSnapshot | null =
        snap.docs.length >= PAGE_BATCH_SIZE ? snap.docs[snap.docs.length - 1] : null;
      while (cursor && !disposed) {
        try {
          const nextSnap = await getDocs(
            query(colRef, startAfter(cursor), limit(PAGE_BATCH_SIZE))
          );
          if (disposed || nextSnap.empty) break;
          for (const d of nextSnap.docs) {
            const data = d.data() as FirestoreContactDoc;
            byId.set(data.id, data);
          }
          onData(Array.from(byId.values()));
          cursor =
            nextSnap.docs.length >= PAGE_BATCH_SIZE
              ? nextSnap.docs[nextSnap.docs.length - 1]
              : null;
        } catch {
          break;
        }
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export function subscribeToChats(
  myUserId: string,
  onData: (chats: FirestoreChatDoc[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const colRef = collection(db, 'chats');
  const firstPageQ = query(
    colRef,
    where('participants', 'array-contains', myUserId),
    limit(PAGE_BATCH_SIZE)
  );
  let disposed = false;

  return onSnapshot(
    firstPageQ,
    async (snap) => {
      if (disposed) return;
      const byId = new Map<string, FirestoreChatDoc>();
      for (const d of snap.docs) {
        const data = d.data() as FirestoreChatDoc;
        byId.set(data.id, data);
      }
      onData(Array.from(byId.values()));

      let cursor: QueryDocumentSnapshot | null =
        snap.docs.length >= PAGE_BATCH_SIZE ? snap.docs[snap.docs.length - 1] : null;
      while (cursor && !disposed) {
        try {
          const nextSnap = await getDocs(
            query(
              colRef,
              where('participants', 'array-contains', myUserId),
              startAfter(cursor),
              limit(PAGE_BATCH_SIZE)
            )
          );
          if (disposed || nextSnap.empty) break;
          for (const d of nextSnap.docs) {
            const data = d.data() as FirestoreChatDoc;
            byId.set(data.id, data);
          }
          onData(Array.from(byId.values()));
          cursor =
            nextSnap.docs.length >= PAGE_BATCH_SIZE
              ? nextSnap.docs[nextSnap.docs.length - 1]
              : null;
        } catch {
          break;
        }
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'chats');
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export function subscribeToPeerProfile(
  peerId: string,
  onData: (user: UserPublic) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'usersPublic', peerId),
    (snap) => {
      if (snap.exists()) {
        onData(docToUserPublic(snap.data() as FirestoreUserPublicDoc));
      }
    },
    () => {
      // Non-fatal profile listen fallback
    }
  );
}

export interface MessagePageMeta {
  oldestDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
}

export function subscribeToMessages(
  chatId: string,
  myUserId: string,
  onData: (messages: ChatMessage[], rawDocs: FirestoreMessageDoc[], meta: MessagePageMeta) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = `chats/${chatId}/messages`;
  const q = query(
    collection(db, 'chats', chatId, 'messages'),
    orderBy('createdAtMs', 'asc'),
    limitToLast(MESSAGE_PAGE_SIZE)
  );
  return onSnapshot(
    q,
    (snap) => {
      const raws: FirestoreMessageDoc[] = [];
      const visible: ChatMessage[] = [];
      for (const d of snap.docs) {
        const data = d.data() as FirestoreMessageDoc;
        raws.push(data);
        if (!Array.isArray(data.deletedBy) || !data.deletedBy.includes(myUserId)) {
          visible.push(docToChatMessage(data, myUserId));
        }
      }
      onData(visible, raws, {
        oldestDoc: snap.docs[0] || null,
        hasMore: snap.docs.length >= MESSAGE_PAGE_SIZE,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function loadOlderMessages(
  chatId: string,
  oldestDoc: QueryDocumentSnapshot,
  myUserId: string
): Promise<{
  visible: ChatMessage[];
  raws: FirestoreMessageDoc[];
  oldestDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
}> {
  const path = `chats/${chatId}/messages`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'chats', chatId, 'messages'),
        orderBy('createdAtMs', 'asc'),
        endBefore(oldestDoc),
        limitToLast(MESSAGE_PAGE_SIZE)
      )
    );
    const raws: FirestoreMessageDoc[] = [];
    const visible: ChatMessage[] = [];
    for (const d of snap.docs) {
      const data = d.data() as FirestoreMessageDoc;
      raws.push(data);
      if (!Array.isArray(data.deletedBy) || !data.deletedBy.includes(myUserId)) {
        visible.push(docToChatMessage(data, myUserId));
      }
    }
    return {
      visible,
      raws,
      oldestDoc: snap.docs[0] || null,
      hasMore: snap.docs.length >= MESSAGE_PAGE_SIZE,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// --- Message Sending & Chat Mutations (Atomic Batch Sync) ---

export async function sendMessageDoc(params: {
  senderId: string;
  receiverId: string;
  type: 'text' | 'file' | 'voice' | 'call';
  content: string;
  fileId?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  fileMime?: string | null;
  fileTicket?: string | null;
  voiceDuration?: number | null;
  replyTo?: ChatMessage | null;
}): Promise<ChatMessage> {
  const { senderId, receiverId, type } = params;
  const chatId = getChatId(senderId, receiverId);
  const [partA, partB] = getSortedPair(senderId, receiverId);
  const chatRef = doc(db, 'chats', chatId);
  const msgId = generateSafeId('msg');
  const msgRef = doc(db, 'chats', chatId, 'messages', msgId);
  const nowMs = Date.now();

  const safeContent = clip(params.content || '', 4000);
  const safeFileId = clip(params.fileId || '', 128);
  const safeFileName = clip(params.fileName || '', 260);
  const safeFileSize = Math.max(0, Number(params.fileSize) || 0);
  const safeFileMime = clip(params.fileMime || '', 180);
  const safeFileTicket = clip(params.fileTicket || '', 512);
  const safeVoiceDuration = Math.max(0, Number(params.voiceDuration) || 0);

  const replyPreview = params.replyTo
    ? clip(
        params.replyTo.deletedForEveryone
          ? 'This message was deleted'
          : params.replyTo.fileName
            ? `File: ${params.replyTo.fileName}`
            : params.replyTo.type === 'voice'
              ? 'Voice message'
              : params.replyTo.content,
        240
      )
    : '';
  const safeReplyToId = clip(params.replyTo?.id || '', 128);
  const safeReplySenderId = clip(params.replyTo?.senderId || '', 128);

  try {
    const chatSnap = await getDoc(chatRef);
    const prevData = chatSnap.exists() ? (chatSnap.data() as FirestoreChatDoc) : null;
    const isReceiverA = receiverId === partA;
    const nextUnreadA = isReceiverA ? (prevData?.unreadA || 0) + 1 : 0;
    const nextUnreadB = !isReceiverA ? (prevData?.unreadB || 0) + 1 : 0;

    const batch = writeBatch(db);
    const threadSummary = {
      lastMessageId: msgId,
      lastMessageSenderId: senderId,
      lastMessageType: type,
      lastMessageContent: clip(safeContent, 300),
      lastMessageFileName: safeFileName,
      lastMessageStatus: 'sent' as const,
      lastMessageDeleted: false,
      lastMessageAtMs: nowMs,
      unreadA: nextUnreadA,
      unreadB: nextUnreadB,
      updatedAt: serverTimestamp(),
    };

    if (!chatSnap.exists()) {
      batch.set(chatRef, {
        id: chatId,
        participantA: partA,
        participantB: partB,
        participants: [partA, partB],
        typingA: false,
        typingB: false,
        createdAt: serverTimestamp(),
        ...threadSummary,
      });
    } else {
      batch.update(chatRef, threadSummary);
    }

    const msgDoc: Omit<FirestoreMessageDoc, 'createdAt' | 'updatedAt'> & {
      createdAt: ReturnType<typeof serverTimestamp>;
      updatedAt: ReturnType<typeof serverTimestamp>;
    } = {
      id: msgId,
      chatId,
      senderId,
      receiverId,
      type,
      content: safeContent,
      fileId: safeFileId,
      fileName: safeFileName,
      fileSize: safeFileSize,
      fileMime: safeFileMime,
      fileTicket: safeFileTicket,
      voiceDuration: safeVoiceDuration,
      replyToId: safeReplyToId,
      replyPreview,
      replySenderId: safeReplySenderId,
      status: 'sent',
      deletedForEveryone: false,
      deletedBy: [],
      starredBy: [],
      reactions: {},
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    batch.set(msgRef, msgDoc);
    await batch.commit();

    return docToChatMessage(
      {
        ...msgDoc,
        createdAtMs: nowMs,
      },
      senderId
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `chats/${chatId}/messages/${msgId}`);
  }
}

export async function markChatMessagesRead(
  chatDoc: FirestoreChatDoc,
  myUserId: string,
  incomingUnreadIds: string[]
): Promise<void> {
  const isA = chatDoc.participantA === myUserId;
  const unreadMine = isA ? chatDoc.unreadA : chatDoc.unreadB;
  if (unreadMine === 0 && incomingUnreadIds.length === 0) return;

  try {
    const batch = writeBatch(db);
    const chatRef = doc(db, 'chats', chatDoc.id);
    batch.update(chatRef, {
      unreadA: isA ? 0 : chatDoc.unreadA,
      unreadB: !isA ? 0 : chatDoc.unreadB,
      updatedAt: serverTimestamp(),
    });
    for (const msgId of incomingUnreadIds.slice(0, 40)) {
      batch.update(doc(db, 'chats', chatDoc.id, 'messages', msgId), {
        status: 'read',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch {
    // Non-fatal read receipt update
  }
}

export async function markIncomingMessagesDelivered(
  chatId: string,
  sentIds: string[]
): Promise<void> {
  if (sentIds.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const msgId of sentIds.slice(0, 25)) {
      batch.update(doc(db, 'chats', chatId, 'messages', msgId), {
        status: 'delivered',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch {
    // Non-fatal delivery receipt
  }
}

export async function setChatTyping(
  chatDoc: FirestoreChatDoc,
  myUserId: string,
  isTyping: boolean
): Promise<void> {
  const isA = chatDoc.participantA === myUserId;
  const currentTyping = isA ? chatDoc.typingA : chatDoc.typingB;
  if (currentTyping === isTyping) return;
  try {
    await updateDoc(doc(db, 'chats', chatDoc.id), {
      typingA: isA ? isTyping : chatDoc.typingA,
      typingB: !isA ? isTyping : chatDoc.typingB,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal typing indicator
  }
}

export async function reactToMessageDoc(
  chatId: string,
  msg: ChatMessage,
  myUserId: string,
  emoji: string
): Promise<void> {
  const nextReactions = { ...msg.reactions };
  if (!emoji || nextReactions[myUserId] === emoji) {
    delete nextReactions[myUserId];
  } else {
    nextReactions[myUserId] = clip(emoji, 8);
  }
  try {
    await updateDoc(doc(db, 'chats', chatId, 'messages', msg.id), {
      reactions: nextReactions,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}/messages/${msg.id}`);
  }
}

export async function toggleStarMessageDoc(
  chatId: string,
  rawStarredBy: string[],
  msgId: string,
  myUserId: string
): Promise<void> {
  const set = new Set(rawStarredBy);
  if (set.has(myUserId)) {
    set.delete(myUserId);
  } else {
    set.add(myUserId);
  }
  try {
    await updateDoc(doc(db, 'chats', chatId, 'messages', msgId), {
      starredBy: Array.from(set).slice(0, 2),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}/messages/${msgId}`);
  }
}

export async function deleteMessageDoc(
  chatDoc: FirestoreChatDoc | undefined,
  chatId: string,
  rawDeletedBy: string[],
  msg: ChatMessage,
  myUserId: string,
  scope: 'me' | 'everyone'
): Promise<void> {
  const msgRef = doc(db, 'chats', chatId, 'messages', msg.id);
  try {
    if (scope === 'everyone' && msg.senderId === myUserId) {
      const batch = writeBatch(db);
      batch.update(msgRef, {
        deletedForEveryone: true,
        content: 'This message was deleted',
        fileId: '',
        fileName: '',
        fileTicket: '',
        reactions: {},
        updatedAt: serverTimestamp(),
      });
      if (chatDoc && chatDoc.lastMessageId === msg.id) {
        batch.update(doc(db, 'chats', chatId), {
          lastMessageId: chatDoc.lastMessageId,
          lastMessageSenderId: chatDoc.lastMessageSenderId,
          lastMessageType: chatDoc.lastMessageType,
          lastMessageContent: 'This message was deleted',
          lastMessageFileName: '',
          lastMessageStatus: chatDoc.lastMessageStatus,
          lastMessageDeleted: true,
          lastMessageAtMs: chatDoc.lastMessageAtMs,
          unreadA: chatDoc.unreadA,
          unreadB: chatDoc.unreadB,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      return;
    }

    const nextDeleted = Array.from(new Set([...rawDeletedBy, myUserId])).slice(0, 2);
    await updateDoc(msgRef, {
      deletedBy: nextDeleted,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `chats/${chatId}/messages/${msg.id}`);
  }
}

// --- 24h Status Updates ---

export interface FirestoreStatusDoc {
  id: string;
  authorId: string;
  authorUid: string;
  authorName: string;
  authorAvatarUrl: string;
  type: 'text' | 'image';
  textContent: string;
  bgColor: string;
  fileId: string;
  fileTicket: string;
  allowedViewerIds: string[];
  viewedBy: string[];
  createdAtMs: number;
  expiresAtMs: number;
}

export function subscribeToStatuses(
  myUserId: string,
  onData: (items: StatusItem[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'statuses'),
    where('allowedViewerIds', 'array-contains', myUserId),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const now = Date.now();
      const items: StatusItem[] = snap.docs
        .map((d) => d.data() as FirestoreStatusDoc)
        .filter((s) => s.expiresAtMs > now)
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .map((s) => ({
          id: s.id,
          userId: s.authorId,
          userName: s.authorName,
          userUid: s.authorUid,
          userAvatarUrl: s.authorAvatarUrl || null,
          type: s.type,
          textContent: s.textContent,
          bgColor: s.bgColor,
          fileId: s.fileId || null,
          fileTicket: s.fileTicket || null,
          viewers: (s.viewedBy || []).map((uid) => ({ userId: uid, viewedAt: s.createdAtMs })),
          createdAt: s.createdAtMs,
          expiresAt: s.expiresAtMs,
        }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'statuses');
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function createStatusDoc(params: {
  author: AuthUser;
  peerIds: string[];
  type: 'text' | 'image';
  textContent: string;
  bgColor: string;
  fileId?: string | null;
  fileTicket?: string | null;
}): Promise<void> {
  const statusId = generateSafeId('st');
  const nowMs = Date.now();
  const expiresAtMs = nowMs + 24 * 60 * 60 * 1000;
  const viewerSet = Array.from(new Set([params.author.id, ...params.peerIds])).slice(0, 200);

  try {
    await setDoc(doc(db, 'statuses', statusId), {
      id: statusId,
      authorId: params.author.id,
      authorUid: params.author.uid,
      authorName: clip(params.author.name || 'User', 60),
      authorAvatarUrl: clip(params.author.avatarUrl || '', 512),
      type: params.type,
      textContent: clip(params.textContent || '', 300),
      bgColor: /^#[0-9a-fA-F]{6}$/.test(params.bgColor) ? params.bgColor : '#075E54',
      fileId: clip(params.fileId || '', 128),
      fileTicket: clip(params.fileTicket || '', 512),
      allowedViewerIds: viewerSet,
      viewedBy: [],
      createdAtMs: nowMs,
      expiresAtMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `statuses/${statusId}`);
  }
}

export async function markStatusViewedDoc(item: StatusItem, viewerId: string): Promise<void> {
  if (item.userId === viewerId || item.viewers.some((v) => v.userId === viewerId)) return;
  const nextViewed = Array.from(new Set([...item.viewers.map((v) => v.userId), viewerId])).slice(
    0,
    200
  );
  try {
    await updateDoc(doc(db, 'statuses', item.id), {
      viewedBy: nextViewed,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal view ack
  }
}

// --- WebRTC Audio & Video Call Signaling Over Firestore ---

export function subscribeToActiveCalls(
  myUserId: string,
  onData: (calls: FirestoreCallDoc[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'calls'),
    where('participants', 'array-contains', myUserId),
    limit(15)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as FirestoreCallDoc));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'calls');
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export function subscribeToCallCandidates(
  callId: string,
  onCandidate: (cand: FirestoreCandidateDoc) => void
): Unsubscribe {
  const q = query(collection(db, 'calls', callId, 'candidates'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      for (const change of snap.docChanges()) {
        if (change.type === 'added') {
          onCandidate(change.doc.data() as FirestoreCandidateDoc);
        }
      }
    },
    () => {
      // Non-fatal ICE listener error
    }
  );
}

export async function createCallOfferDoc(params: {
  callId: string;
  caller: AuthUser;
  calleeId: string;
  mode: 'audio' | 'video';
  offerSdp: string;
}): Promise<void> {
  try {
    await setDoc(doc(db, 'calls', params.callId), {
      id: params.callId,
      callerId: params.caller.id,
      calleeId: params.calleeId,
      callerName: clip(params.caller.name || 'Caller', 60),
      callerUid: params.caller.uid,
      callerAvatarUrl: clip(params.caller.avatarUrl || '', 512),
      participants: [params.caller.id, params.calleeId],
      mode: params.mode,
      status: 'ringing',
      offerSdp: clip(params.offerSdp, 24000),
      answerSdp: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `calls/${params.callId}`);
  }
}

export async function answerCallOfferDoc(callId: string, answerSdp: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'calls', callId), {
      status: 'answered',
      answerSdp: clip(answerSdp, 24000),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `calls/${callId}`);
  }
}

export async function updateCallTerminalStatus(
  callId: string,
  status: 'ended' | 'rejected'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'calls', callId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if call already ended/rejected
  }
}

export async function addCallCandidateDoc(
  callId: string,
  senderId: string,
  candidateInit: RTCIceCandidateInit
): Promise<void> {
  if (!candidateInit.candidate) return;
  const candId = generateSafeId('ice');
  try {
    await setDoc(doc(db, 'calls', callId, 'candidates', candId), {
      id: candId,
      callId,
      senderId,
      candidate: clip(candidateInit.candidate, 2048),
      sdpMid: clip(candidateInit.sdpMid || '', 64),
      sdpMLineIndex: Number(candidateInit.sdpMLineIndex ?? 0),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal ICE trickle write
  }
}

// --- Multi-Member Group Chats (Unlimited Members & Messages) ---

export interface FirestoreGroupDoc {
  id: string;
  name: string;
  description: string;
  avatarUrl: string;
  ownerId: string;
  memberCount: number;
  lastMessageId: string;
  lastMessageSenderId: string;
  lastMessageSenderName: string;
  lastMessageType: 'none' | 'text' | 'file' | 'voice';
  lastMessageContent: string;
  lastMessageFileName: string;
  lastMessageAtMs: number;
}

export interface FirestoreGroupMemberDoc {
  id: string;
  groupId: string;
  userId: string;
  uid: string;
  name: string;
  avatarUrl: string;
  role: 'admin' | 'member';
  joinedAtMs: number;
}

export interface FirestoreGroupMessageDoc {
  id: string;
  groupId: string;
  senderId: string;
  senderName: string;
  senderUid: string;
  type: 'text' | 'file' | 'voice';
  content: string;
  fileId: string;
  fileName: string;
  fileSize: number;
  fileMime: string;
  fileTicket: string;
  voiceDuration: number;
  replyToId: string;
  replyPreview: string;
  replySenderName: string;
  deletedForEveryone: boolean;
  deletedBy: string[];
  starredBy: string[];
  reactions: Record<string, string>;
  createdAtMs: number;
}

export function docToGroupMessage(data: FirestoreGroupMessageDoc, viewerId: string): ChatMessage {
  const deleted = Boolean(data.deletedForEveryone);
  const replyTo: ReplySnippet | null = data.replyToId
    ? {
        id: data.replyToId,
        senderId: '',
        senderName: data.replySenderName || '',
        type: 'text',
        content: data.replyPreview || '',
        fileName: null,
        deletedForEveryone: false,
      }
    : null;

  return {
    id: data.id,
    senderId: data.senderId,
    senderName: data.senderName,
    senderUid: data.senderUid,
    receiverId: data.groupId,
    type: data.type,
    content: deleted ? 'This message was deleted' : data.content,
    fileId: deleted || !data.fileId ? null : data.fileId,
    fileName: deleted || !data.fileName ? null : data.fileName,
    fileSize: deleted || !data.fileId ? null : Number(data.fileSize) || 0,
    fileMime: deleted || !data.fileMime ? null : data.fileMime,
    fileTicket: deleted || !data.fileTicket ? null : data.fileTicket,
    voiceDuration: deleted || data.type !== 'voice' ? null : Number(data.voiceDuration) || 0,
    replyToId: data.replyToId || null,
    replyTo,
    status: 'delivered',
    deletedForEveryone: deleted,
    starred: Array.isArray(data.starredBy) ? data.starredBy.includes(viewerId) : false,
    reactions: deleted ? {} : data.reactions || {},
    createdAt: Number(data.createdAtMs) || Date.now(),
  };
}

export async function addGroupMembersChunked(
  groupId: string,
  members: UserPublic[]
): Promise<number> {
  const unique = members.filter((m, idx, arr) => arr.findIndex((x) => x.id === m.id) === idx);
  if (unique.length === 0) return 0;

  let added = 0;
  // Chunks of 4 keep batch rule evaluation count safely under Firestore's 20-call batch cap
  for (let i = 0; i < unique.length; i += 4) {
    const chunk = unique.slice(i, i + 4);
    const batch = writeBatch(db);
    const nowMs = Date.now();

    for (const member of chunk) {
      batch.set(doc(db, 'groups', groupId, 'members', member.id), {
        id: member.id,
        groupId,
        userId: member.id,
        uid: member.uid,
        name: clip(member.name || 'User', 60),
        avatarUrl: clip(member.avatarUrl || '', 512),
        role: 'member',
        joinedAtMs: nowMs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'usersPrivate', member.id, 'groupMemberships', groupId), {
        id: groupId,
        groupId,
        userId: member.id,
        role: 'member',
        joinedAtMs: nowMs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(doc(db, 'groups', groupId), {
      memberCount: increment(chunk.length),
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
      added += chunk.length;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `groups/${groupId}/members`);
    }
  }
  return added;
}

export async function createGroupDoc(params: {
  owner: AuthUser;
  name: string;
  description?: string;
  initialMembers: UserPublic[];
}): Promise<GroupInfo> {
  const groupId = generateSafeId('grp');
  const safeName = clip(params.name.trim(), 60);
  if (!safeName) {
    throw new Error('Group name is required.');
  }
  const safeDesc = clip((params.description || '').trim(), 200);
  const nowMs = Date.now();

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'groups', groupId), {
      id: groupId,
      name: safeName,
      description: safeDesc,
      avatarUrl: '',
      ownerId: params.owner.id,
      memberCount: 1,
      lastMessageId: '',
      lastMessageSenderId: '',
      lastMessageSenderName: '',
      lastMessageType: 'none',
      lastMessageContent: '',
      lastMessageFileName: '',
      lastMessageAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'groups', groupId, 'members', params.owner.id), {
      id: params.owner.id,
      groupId,
      userId: params.owner.id,
      uid: params.owner.uid,
      name: clip(params.owner.name || 'Owner', 60),
      avatarUrl: clip(params.owner.avatarUrl || '', 512),
      role: 'admin',
      joinedAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'usersPrivate', params.owner.id, 'groupMemberships', groupId), {
      id: groupId,
      groupId,
      userId: params.owner.id,
      role: 'admin',
      joinedAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `groups/${groupId}`);
  }

  const others = params.initialMembers.filter((m) => m.id !== params.owner.id);
  let extraCount = 0;
  if (others.length > 0) {
    extraCount = await addGroupMembersChunked(groupId, others);
  }

  return {
    id: groupId,
    name: safeName,
    description: safeDesc,
    avatarUrl: null,
    ownerId: params.owner.id,
    memberCount: 1 + extraCount,
    lastMessageId: '',
    lastMessageSenderId: '',
    lastMessageSenderName: '',
    lastMessageType: 'none',
    lastMessageContent: '',
    lastMessageFileName: '',
    lastMessageAtMs: nowMs,
    myRole: 'admin',
  };
}

export function subscribeToMyGroups(
  myUserId: string,
  onData: (groups: GroupInfo[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = `usersPrivate/${myUserId}/groupMemberships`;
  const colRef = collection(db, 'usersPrivate', myUserId, 'groupMemberships');
  const firstPageQ = query(colRef, limit(PAGE_BATCH_SIZE));

  let disposed = false;
  const groupUnsubs = new Map<string, Unsubscribe>();
  const groupMap = new Map<string, GroupInfo>();
  const roleMap = new Map<string, 'admin' | 'member'>();

  const emitSorted = () => {
    if (disposed) return;
    const list = Array.from(groupMap.values()).sort(
      (a, b) => b.lastMessageAtMs - a.lastMessageAtMs
    );
    onData(list);
  };

  const syncGroupDocs = async (memberships: Array<{ groupId: string; role: 'admin' | 'member' }>) => {
    const activeIds = new Set(memberships.map((m) => m.groupId));
    for (const m of memberships) {
      roleMap.set(m.groupId, m.role);
    }

    // Tear down removed groups
    for (const [gid, unsub] of groupUnsubs.entries()) {
      if (!activeIds.has(gid)) {
        unsub();
        groupUnsubs.delete(gid);
        groupMap.delete(gid);
      }
    }

    // Live-listen to top 40 groups; fetch any additional groups via getDoc for quota efficiency
    const liveIds = memberships.slice(0, 40);
    const staticIds = memberships.slice(40);

    for (const m of liveIds) {
      if (!groupUnsubs.has(m.groupId)) {
        const unsub = onSnapshot(
          doc(db, 'groups', m.groupId),
          (snap) => {
            if (disposed || !snap.exists()) return;
            const d = snap.data() as FirestoreGroupDoc;
            groupMap.set(d.id, {
              ...d,
              avatarUrl: d.avatarUrl || null,
              myRole: roleMap.get(d.id) || 'member',
            });
            emitSorted();
          },
          () => {
            // Non-fatal individual group listener
          }
        );
        groupUnsubs.set(m.groupId, unsub);
      }
    }

    for (const m of staticIds) {
      if (!groupMap.has(m.groupId)) {
        try {
          const snap = await getDoc(doc(db, 'groups', m.groupId));
          if (!disposed && snap.exists()) {
            const d = snap.data() as FirestoreGroupDoc;
            groupMap.set(d.id, {
              ...d,
              avatarUrl: d.avatarUrl || null,
              myRole: roleMap.get(d.id) || 'member',
            });
          }
        } catch {
          // Ignore deleted/inaccessible group
        }
      }
    }
    emitSorted();
  };

  const unsubMemberships = onSnapshot(
    firstPageQ,
    async (snap) => {
      if (disposed) return;
      const allMemberships = snap.docs.map(
        (d) => d.data() as { groupId: string; role: 'admin' | 'member' }
      );

      let cursor: QueryDocumentSnapshot | null =
        snap.docs.length >= PAGE_BATCH_SIZE ? snap.docs[snap.docs.length - 1] : null;
      while (cursor && !disposed) {
        try {
          const nextSnap = await getDocs(
            query(colRef, startAfter(cursor), limit(PAGE_BATCH_SIZE))
          );
          if (disposed || nextSnap.empty) break;
          for (const d of nextSnap.docs) {
            allMemberships.push(d.data() as { groupId: string; role: 'admin' | 'member' });
          }
          cursor =
            nextSnap.docs.length >= PAGE_BATCH_SIZE
              ? nextSnap.docs[nextSnap.docs.length - 1]
              : null;
        } catch {
          break;
        }
      }

      await syncGroupDocs(allMemberships);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );

  return () => {
    disposed = true;
    unsubMemberships();
    for (const u of groupUnsubs.values()) u();
    groupUnsubs.clear();
  };
}

export async function fetchGroupMembers(groupId: string): Promise<GroupMember[]> {
  const colRef = collection(db, 'groups', groupId, 'members');
  const members: GroupMember[] = [];
  let cursor: QueryDocumentSnapshot | null = null;

  try {
    do {
      const q: Query = cursor
        ? query(colRef, startAfter(cursor), limit(PAGE_BATCH_SIZE))
        : query(colRef, limit(PAGE_BATCH_SIZE));
      const snap: QuerySnapshot = await getDocs(q);
      for (const d of snap.docs) {
        const data = d.data() as FirestoreGroupMemberDoc;
        members.push({
          ...data,
          avatarUrl: data.avatarUrl || null,
        });
      }
      cursor =
        snap.docs.length >= PAGE_BATCH_SIZE ? snap.docs[snap.docs.length - 1] : null;
    } while (cursor);
    return members;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `groups/${groupId}/members`);
  }
}

export async function removeOrLeaveGroupDoc(
  groupId: string,
  targetUserId: string,
  currentMemberCount: number
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'groups', groupId, 'members', targetUserId));
    batch.delete(doc(db, 'usersPrivate', targetUserId, 'groupMemberships', groupId));
    if (currentMemberCount > 1) {
      batch.update(doc(db, 'groups', groupId), {
        memberCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `groups/${groupId}/members/${targetUserId}`);
  }
}

export function subscribeToGroupMessages(
  groupId: string,
  myUserId: string,
  onData: (messages: ChatMessage[], rawDocs: FirestoreGroupMessageDoc[], meta: MessagePageMeta) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = `groups/${groupId}/messages`;
  const q = query(
    collection(db, 'groups', groupId, 'messages'),
    orderBy('createdAtMs', 'asc'),
    limitToLast(MESSAGE_PAGE_SIZE)
  );
  return onSnapshot(
    q,
    (snap) => {
      const raws: FirestoreGroupMessageDoc[] = [];
      const visible: ChatMessage[] = [];
      for (const d of snap.docs) {
        const data = d.data() as FirestoreGroupMessageDoc;
        raws.push(data);
        if (!Array.isArray(data.deletedBy) || !data.deletedBy.includes(myUserId)) {
          visible.push(docToGroupMessage(data, myUserId));
        }
      }
      onData(visible, raws, {
        oldestDoc: snap.docs[0] || null,
        hasMore: snap.docs.length >= MESSAGE_PAGE_SIZE,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function loadOlderGroupMessages(
  groupId: string,
  oldestDoc: QueryDocumentSnapshot,
  myUserId: string
): Promise<{
  visible: ChatMessage[];
  raws: FirestoreGroupMessageDoc[];
  oldestDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
}> {
  const path = `groups/${groupId}/messages`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'groups', groupId, 'messages'),
        orderBy('createdAtMs', 'asc'),
        endBefore(oldestDoc),
        limitToLast(MESSAGE_PAGE_SIZE)
      )
    );
    const raws: FirestoreGroupMessageDoc[] = [];
    const visible: ChatMessage[] = [];
    for (const d of snap.docs) {
      const data = d.data() as FirestoreGroupMessageDoc;
      raws.push(data);
      if (!Array.isArray(data.deletedBy) || !data.deletedBy.includes(myUserId)) {
        visible.push(docToGroupMessage(data, myUserId));
      }
    }
    return {
      visible,
      raws,
      oldestDoc: snap.docs[0] || null,
      hasMore: snap.docs.length >= MESSAGE_PAGE_SIZE,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function sendGroupMessageDoc(params: {
  groupId: string;
  sender: AuthUser;
  type: 'text' | 'file' | 'voice';
  content: string;
  fileId?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  fileMime?: string | null;
  fileTicket?: string | null;
  voiceDuration?: number | null;
  replyTo?: ChatMessage | null;
}): Promise<void> {
  const { groupId, sender, type } = params;
  const msgId = generateSafeId('gmsg');
  const nowMs = Date.now();

  const safeContent = clip(params.content || '', 4000);
  const safeFileId = clip(params.fileId || '', 128);
  const safeFileName = clip(params.fileName || '', 260);
  const safeFileSize = Math.max(0, Number(params.fileSize) || 0);
  const safeFileMime = clip(params.fileMime || '', 180);
  const safeFileTicket = clip(params.fileTicket || '', 512);
  const safeVoiceDuration = Math.max(0, Number(params.voiceDuration) || 0);
  const safeSenderName = clip(sender.name || 'User', 60);

  const replyPreview = params.replyTo
    ? clip(
        params.replyTo.deletedForEveryone
          ? 'This message was deleted'
          : params.replyTo.fileName
            ? `File: ${params.replyTo.fileName}`
            : params.replyTo.type === 'voice'
              ? 'Voice message'
              : params.replyTo.content,
        240
      )
    : '';

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'groups', groupId), {
      lastMessageId: msgId,
      lastMessageSenderId: sender.id,
      lastMessageSenderName: safeSenderName,
      lastMessageType: type,
      lastMessageContent: clip(safeContent, 300),
      lastMessageFileName: safeFileName,
      lastMessageAtMs: nowMs,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'groups', groupId, 'messages', msgId), {
      id: msgId,
      groupId,
      senderId: sender.id,
      senderName: safeSenderName,
      senderUid: sender.uid,
      type,
      content: safeContent,
      fileId: safeFileId,
      fileName: safeFileName,
      fileSize: safeFileSize,
      fileMime: safeFileMime,
      fileTicket: safeFileTicket,
      voiceDuration: safeVoiceDuration,
      replyToId: clip(params.replyTo?.id || '', 128),
      replyPreview,
      replySenderName: clip(params.replyTo?.senderName || '', 60),
      deletedForEveryone: false,
      deletedBy: [],
      starredBy: [],
      reactions: {},
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `groups/${groupId}/messages/${msgId}`);
  }
}

export async function reactToGroupMessageDoc(
  groupId: string,
  msg: ChatMessage,
  myUserId: string,
  emoji: string
): Promise<void> {
  const nextReactions = { ...msg.reactions };
  if (!emoji || nextReactions[myUserId] === emoji) {
    delete nextReactions[myUserId];
  } else {
    nextReactions[myUserId] = clip(emoji, 8);
  }
  try {
    await updateDoc(doc(db, 'groups', groupId, 'messages', msg.id), {
      reactions: nextReactions,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `groups/${groupId}/messages/${msg.id}`);
  }
}

export async function toggleStarGroupMessageDoc(
  groupId: string,
  rawStarredBy: string[],
  msgId: string,
  myUserId: string
): Promise<void> {
  const set = new Set(rawStarredBy);
  if (set.has(myUserId)) {
    set.delete(myUserId);
  } else {
    set.add(myUserId);
  }
  try {
    await updateDoc(doc(db, 'groups', groupId, 'messages', msgId), {
      starredBy: Array.from(set).slice(0, 100),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `groups/${groupId}/messages/${msgId}`);
  }
}

export async function deleteGroupMessageDoc(
  group: GroupInfo | undefined,
  groupId: string,
  rawDeletedBy: string[],
  msg: ChatMessage,
  myUserId: string,
  scope: 'me' | 'everyone'
): Promise<void> {
  const msgRef = doc(db, 'groups', groupId, 'messages', msg.id);
  try {
    if (scope === 'everyone' && msg.senderId === myUserId) {
      const batch = writeBatch(db);
      batch.update(msgRef, {
        deletedForEveryone: true,
        content: 'This message was deleted',
        fileId: '',
        fileName: '',
        fileTicket: '',
        reactions: {},
        updatedAt: serverTimestamp(),
      });
      if (group && group.lastMessageId === msg.id) {
        batch.update(doc(db, 'groups', groupId), {
          lastMessageContent: 'This message was deleted',
          lastMessageFileName: '',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      return;
    }

    const nextDeleted = Array.from(new Set([...rawDeletedBy, myUserId])).slice(0, 100);
    await updateDoc(msgRef, {
      deletedBy: nextDeleted,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `groups/${groupId}/messages/${msg.id}`);
  }
}

// --- Broadcast Channels inside Status Section (Unlimited Followers & Posts) ---

export interface FirestoreChannelDoc {
  id: string;
  handle: string;
  name: string;
  description: string;
  avatarUrl: string;
  ownerId: string;
  ownerUid: string;
  ownerName: string;
  isPublic: boolean;
  followerCount: number;
  lastPostAtMs: number;
  lastPostPreview: string;
}

export interface FirestoreChannelPostDoc {
  id: string;
  channelId: string;
  authorId: string;
  authorName: string;
  type: 'text' | 'file' | 'voice';
  content: string;
  fileId: string;
  fileName: string;
  fileSize: number;
  fileMime: string;
  fileTicket: string;
  voiceDuration: number;
  deletedForEveryone: boolean;
  reactions: Record<string, number>;
  createdAtMs: number;
}

export async function createChannelDoc(params: {
  owner: AuthUser;
  name: string;
  description?: string;
  isPublic?: boolean;
}): Promise<ChannelInfo> {
  const channelId = generateSafeId('ch');
  const safeName = clip(params.name.trim(), 60);
  if (safeName.length < 2) {
    throw new Error('Channel name must be at least 2 characters.');
  }
  const slugBase = safeName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 22);
  const randSuffix = Math.random().toString(36).slice(2, 6);
  const handle = clip(`${slugBase || 'channel'}_${randSuffix}`, 40);
  const safeDesc = clip((params.description || '').trim(), 240);
  const nowMs = Date.now();
  const isPublic = params.isPublic !== false;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'channels', channelId), {
      id: channelId,
      handle,
      name: safeName,
      description: safeDesc,
      avatarUrl: '',
      ownerId: params.owner.id,
      ownerUid: params.owner.uid,
      ownerName: clip(params.owner.name || 'Owner', 60),
      isPublic,
      followerCount: 1,
      lastPostAtMs: nowMs,
      lastPostPreview: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'channels', channelId, 'followers', params.owner.id), {
      id: params.owner.id,
      channelId,
      userId: params.owner.id,
      joinedAtMs: nowMs,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'usersPrivate', params.owner.id, 'channelFollows', channelId), {
      id: channelId,
      channelId,
      userId: params.owner.id,
      joinedAtMs: nowMs,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `channels/${channelId}`);
  }

  return {
    id: channelId,
    handle,
    name: safeName,
    description: safeDesc,
    avatarUrl: null,
    ownerId: params.owner.id,
    ownerUid: params.owner.uid,
    ownerName: clip(params.owner.name || 'Owner', 60),
    isPublic,
    followerCount: 1,
    lastPostAtMs: nowMs,
    lastPostPreview: '',
    isFollowed: true,
  };
}

export function subscribeToChannels(
  myUserId: string,
  onData: (channels: ChannelInfo[]) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const publicMap = new Map<string, FirestoreChannelDoc>();
  const ownedMap = new Map<string, FirestoreChannelDoc>();
  const followedIds = new Set<string>();
  let disposed = false;

  const emitMerged = () => {
    if (disposed) return;
    const merged = new Map<string, ChannelInfo>();
    for (const c of publicMap.values()) {
      merged.set(c.id, {
        ...c,
        avatarUrl: c.avatarUrl || null,
        isFollowed: followedIds.has(c.id) || c.ownerId === myUserId,
      });
    }
    for (const c of ownedMap.values()) {
      merged.set(c.id, {
        ...c,
        avatarUrl: c.avatarUrl || null,
        isFollowed: true,
      });
    }
    const list = Array.from(merged.values()).sort((a, b) => {
      const scoreA = (a.isFollowed ? 1 : 0);
      const scoreB = (b.isFollowed ? 1 : 0);
      if (scoreA !== scoreB) return scoreB - scoreA;
      return b.lastPostAtMs - a.lastPostAtMs;
    });
    onData(list);
  };

  const unsubPublic = onSnapshot(
    query(collection(db, 'channels'), where('isPublic', '==', true), limit(PAGE_BATCH_SIZE)),
    (snap) => {
      publicMap.clear();
      for (const d of snap.docs) {
        const ch = d.data() as FirestoreChannelDoc;
        publicMap.set(ch.id, ch);
      }
      emitMerged();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'channels');
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );

  const unsubOwned = onSnapshot(
    query(collection(db, 'channels'), where('ownerId', '==', myUserId), limit(100)),
    (snap) => {
      ownedMap.clear();
      for (const d of snap.docs) {
        const ch = d.data() as FirestoreChannelDoc;
        ownedMap.set(ch.id, ch);
      }
      emitMerged();
    },
    () => {
      // Non-fatal
    }
  );

  const unsubFollows = onSnapshot(
    query(collection(db, 'usersPrivate', myUserId, 'channelFollows'), limit(PAGE_BATCH_SIZE)),
    (snap) => {
      followedIds.clear();
      for (const d of snap.docs) {
        const f = d.data() as { channelId: string };
        followedIds.add(f.channelId);
      }
      emitMerged();
    },
    () => {
      // Non-fatal
    }
  );

  return () => {
    disposed = true;
    unsubPublic();
    unsubOwned();
    unsubFollows();
  };
}

export async function followChannelDoc(channelId: string, myUserId: string): Promise<void> {
  const followerRef = doc(db, 'channels', channelId, 'followers', myUserId);
  const userFollowRef = doc(db, 'usersPrivate', myUserId, 'channelFollows', channelId);
  const nowMs = Date.now();
  try {
    const snap = await getDoc(followerRef);
    if (snap.exists()) return;
    const batch = writeBatch(db);
    batch.set(followerRef, {
      id: myUserId,
      channelId,
      userId: myUserId,
      joinedAtMs: nowMs,
      createdAt: serverTimestamp(),
    });
    batch.set(userFollowRef, {
      id: channelId,
      channelId,
      userId: myUserId,
      joinedAtMs: nowMs,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'channels', channelId), {
      followerCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `channels/${channelId}/followers/${myUserId}`);
  }
}

export async function unfollowChannelDoc(channelId: string, myUserId: string): Promise<void> {
  const followerRef = doc(db, 'channels', channelId, 'followers', myUserId);
  const userFollowRef = doc(db, 'usersPrivate', myUserId, 'channelFollows', channelId);
  try {
    const snap = await getDoc(followerRef);
    if (!snap.exists()) return;
    const batch = writeBatch(db);
    batch.delete(followerRef);
    batch.delete(userFollowRef);
    batch.update(doc(db, 'channels', channelId), {
      followerCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `channels/${channelId}/followers/${myUserId}`);
  }
}

export function subscribeToChannelPosts(
  channelId: string,
  onData: (posts: ChannelPost[], meta: MessagePageMeta) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const path = `channels/${channelId}/posts`;
  const q = query(
    collection(db, 'channels', channelId, 'posts'),
    orderBy('createdAtMs', 'asc'),
    limitToLast(MESSAGE_PAGE_SIZE)
  );
  return onSnapshot(
    q,
    (snap) => {
      const posts: ChannelPost[] = snap.docs.map((d) => {
        const p = d.data() as FirestoreChannelPostDoc;
        return {
          id: p.id,
          channelId: p.channelId,
          authorId: p.authorId,
          authorName: p.authorName,
          type: p.type,
          content: p.deletedForEveryone ? 'This post was deleted' : p.content,
          fileId: p.deletedForEveryone || !p.fileId ? null : p.fileId,
          fileName: p.deletedForEveryone || !p.fileName ? null : p.fileName,
          fileSize: p.deletedForEveryone || !p.fileId ? null : Number(p.fileSize) || 0,
          fileMime: p.deletedForEveryone || !p.fileMime ? null : p.fileMime,
          fileTicket: p.deletedForEveryone || !p.fileTicket ? null : p.fileTicket,
          voiceDuration: p.deletedForEveryone || p.type !== 'voice' ? null : Number(p.voiceDuration) || 0,
          deletedForEveryone: Boolean(p.deletedForEveryone),
          reactions: p.reactions || {},
          createdAt: Number(p.createdAtMs) || Date.now(),
        };
      });
      onData(posts, {
        oldestDoc: snap.docs[0] || null,
        hasMore: snap.docs.length >= MESSAGE_PAGE_SIZE,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function loadOlderChannelPosts(
  channelId: string,
  oldestDoc: QueryDocumentSnapshot
): Promise<{
  posts: ChannelPost[];
  oldestDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
}> {
  const path = `channels/${channelId}/posts`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'channels', channelId, 'posts'),
        orderBy('createdAtMs', 'asc'),
        endBefore(oldestDoc),
        limitToLast(MESSAGE_PAGE_SIZE)
      )
    );
    const posts: ChannelPost[] = snap.docs.map((d) => {
      const p = d.data() as FirestoreChannelPostDoc;
      return {
        id: p.id,
        channelId: p.channelId,
        authorId: p.authorId,
        authorName: p.authorName,
        type: p.type,
        content: p.deletedForEveryone ? 'This post was deleted' : p.content,
        fileId: p.deletedForEveryone || !p.fileId ? null : p.fileId,
        fileName: p.deletedForEveryone || !p.fileName ? null : p.fileName,
        fileSize: p.deletedForEveryone || !p.fileId ? null : Number(p.fileSize) || 0,
        fileMime: p.deletedForEveryone || !p.fileMime ? null : p.fileMime,
        fileTicket: p.deletedForEveryone || !p.fileTicket ? null : p.fileTicket,
        voiceDuration: p.deletedForEveryone || p.type !== 'voice' ? null : Number(p.voiceDuration) || 0,
        deletedForEveryone: Boolean(p.deletedForEveryone),
        reactions: p.reactions || {},
        createdAt: Number(p.createdAtMs) || Date.now(),
      };
    });
    return {
      posts,
      oldestDoc: snap.docs[0] || null,
      hasMore: snap.docs.length >= MESSAGE_PAGE_SIZE,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createChannelPostDoc(params: {
  channelId: string;
  author: AuthUser;
  type: 'text' | 'file' | 'voice';
  content: string;
  fileId?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  fileMime?: string | null;
  fileTicket?: string | null;
  voiceDuration?: number | null;
}): Promise<void> {
  const postId = generateSafeId('post');
  const nowMs = Date.now();
  const safeContent = clip(params.content || '', 4000);
  const safeFileName = clip(params.fileName || '', 260);
  const preview = clip(
    safeContent || (safeFileName ? `File: ${safeFileName}` : params.type === 'voice' ? 'Voice update' : ''),
    240
  );

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'channels', params.channelId), {
      lastPostAtMs: nowMs,
      lastPostPreview: preview,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'channels', params.channelId, 'posts', postId), {
      id: postId,
      channelId: params.channelId,
      authorId: params.author.id,
      authorName: clip(params.author.name || 'Owner', 60),
      type: params.type,
      content: safeContent,
      fileId: clip(params.fileId || '', 128),
      fileName: safeFileName,
      fileSize: Math.max(0, Number(params.fileSize) || 0),
      fileMime: clip(params.fileMime || '', 180),
      fileTicket: clip(params.fileTicket || '', 512),
      voiceDuration: Math.max(0, Number(params.voiceDuration) || 0),
      deletedForEveryone: false,
      reactions: {},
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `channels/${params.channelId}/posts/${postId}`);
  }
}

export async function reactToChannelPostDoc(
  channelId: string,
  post: ChannelPost,
  emoji: string,
  delta: 1 | -1
): Promise<void> {
  const nextReactions: Record<string, number> = { ...post.reactions };
  const nextVal = Math.max(0, (Number(nextReactions[emoji]) || 0) + delta);
  if (nextVal === 0) {
    delete nextReactions[emoji];
  } else if (Object.keys(nextReactions).length < 12 || emoji in nextReactions) {
    nextReactions[emoji] = nextVal;
  }
  try {
    await updateDoc(doc(db, 'channels', channelId, 'posts', post.id), {
      reactions: nextReactions,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal reaction update
  }
}
