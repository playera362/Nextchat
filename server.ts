import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { db, resolveUploadPath } from './server/db.ts';
import type {
  AuthUser,
  ChatMessage,
  ChatThread,
  ReplySnippet,
  StatusItem,
  UserPublic,
} from './src/types.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const TOKEN_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const FILE_TICKET_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

function getFirebaseProjectId(): string | null {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (parsed.projectId) return parsed.projectId;
    }
  } catch {
    // Ignore
  }
  return process.env.FIREBASE_PROJECT_ID || null;
}

const FIREBASE_PROJECT_ID = getFirebaseProjectId();
let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Failed to fetch Firebase public keys');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
  const ttlMs = maxAgeMatch ? Math.max(60, parseInt(maxAgeMatch[1], 10)) * 1000 : 300_000;
  cachedGoogleCerts = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

async function verifyFirebaseIdToken(idToken: string): Promise<{ uid: string } | null> {
  if (!FIREBASE_PROJECT_ID) return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const certs = await fetchGooglePublicCerts();
    const pem = certs[header.kid];
    if (!pem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const sigBuf = Buffer.from(sigB64, 'base64url');
    if (!verifier.verify(pem, sigBuf)) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== FIREBASE_PROJECT_ID ||
      payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec ||
      typeof payload.iat !== 'number' ||
      payload.iat > nowSec + 300
    ) {
      return null;
    }
    return { uid: payload.sub };
  } catch {
    return null;
  }
}

// --- Crypto & Token Helpers ---

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signSessionToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, exp: Date.now() + TOKEN_TTL_MS })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): { sub: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub: string;
      exp: number;
    };
    if (!parsed.sub || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    return { sub: parsed.sub };
  } catch {
    return null;
  }
}

function signFileTicket(fileId: string, viewerId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ fid: fileId, uid: viewerId, exp: Date.now() + FILE_TICKET_TTL_MS })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyFileTicket(ticket: string, fileId: string): boolean {
  const parts = ticket.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      fid: string;
      exp: number;
    };
    return parsed.fid === fileId && Date.now() <= parsed.exp;
  } catch {
    return false;
  }
}

const UID_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateUniqueUid(): string {
  const checkStmt = db.prepare('SELECT 1 FROM users WHERE uid = ?');
  for (let attempt = 0; attempt < 25; attempt++) {
    let raw = '';
    const bytes = crypto.randomBytes(8);
    for (let i = 0; i < 8; i++) {
      raw += UID_CHARS[bytes[i] % UID_CHARS.length];
    }
    const uid = `NX-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    if (!checkStmt.get(uid)) {
      return uid;
    }
  }
  return `NX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function sanitizeFileName(name: string): string {
  const base = path.basename(name || 'file').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim();
  return base || 'untitled_file';
}

// --- Presence & WebSocket Registry ---

const activeSockets = new Map<string, Set<WebSocket>>();

function isUserOnline(userId: string): boolean {
  const set = activeSockets.get(userId);
  if (!set || set.size === 0) return false;
  for (const ws of set) {
    if (ws.readyState === WebSocket.OPEN) return true;
  }
  return false;
}

function sendToUser(userId: string, event: Record<string, unknown>): void {
  const set = activeSockets.get(userId);
  if (!set) return;
  const payload = JSON.stringify(event);
  for (const ws of set) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}

function getPeerIdsForUser(userId: string): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT peer_id FROM (
        SELECT contact_id AS peer_id FROM contacts WHERE owner_id = ?
        UNION
        SELECT owner_id AS peer_id FROM contacts WHERE contact_id = ?
        UNION
        SELECT receiver_id AS peer_id FROM messages WHERE sender_id = ?
        UNION
        SELECT sender_id AS peer_id FROM messages WHERE receiver_id = ?
      )`
    )
    .all(userId, userId, userId, userId) as Array<{ peer_id: string }>;
  return rows.map((r) => r.peer_id).filter((id) => id !== userId);
}

// --- Row Mappers ---

interface UserRow {
  id: string;
  uid: string;
  name: string;
  email: string;
  password_hash: string;
  bio: string;
  avatar_file_id: string | null;
  last_seen: number;
  created_at: number;
}

function toUserPublic(row: UserRow, viewerId: string): UserPublic {
  let avatarUrl: string | null = null;
  if (row.avatar_file_id) {
    const ticket = signFileTicket(row.avatar_file_id, viewerId);
    avatarUrl = `/api/files/${encodeURIComponent(row.avatar_file_id)}/download?inline=1&ticket=${encodeURIComponent(ticket)}`;
  }
  return {
    id: row.id,
    uid: row.uid,
    name: row.name,
    bio: row.bio,
    avatarUrl,
    online: isUserOnline(row.id),
    lastSeen: row.last_seen,
  };
}

function toAuthUser(row: UserRow): AuthUser {
  return {
    ...toUserPublic(row, row.id),
    email: row.email,
    createdAt: row.created_at,
  };
}

interface MessageRow {
  id: string;
  sender_id: string;
  receiver_id: string;
  type: 'text' | 'file' | 'voice' | 'call';
  content: string;
  file_id: string | null;
  file_name: string | null;
  file_size: number | null;
  file_mime: string | null;
  voice_duration: number | null;
  reply_to_id: string | null;
  status: 'sent' | 'delivered' | 'read';
  deleted_for_everyone: number;
  deleted_by: string;
  starred_by: string;
  reactions: string;
  created_at: number;
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function buildReplySnippet(replyToId: string | null): ReplySnippet | null {
  if (!replyToId) return null;
  const row = db
    .prepare(
      `SELECT m.id, m.sender_id, m.type, m.content, m.file_name, m.deleted_for_everyone, u.name AS sender_name
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.id = ?`
    )
    .get(replyToId) as
    | {
        id: string;
        sender_id: string;
        type: 'text' | 'file' | 'voice' | 'call';
        content: string;
        file_name: string | null;
        deleted_for_everyone: number;
        sender_name: string;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    type: row.type,
    content: row.deleted_for_everyone ? 'This message was deleted' : row.content,
    fileName: row.deleted_for_everyone ? null : row.file_name,
    deletedForEveryone: Boolean(row.deleted_for_everyone),
  };
}

function toChatMessage(row: MessageRow, viewerId: string): ChatMessage {
  const starredBy = safeJsonParse<string[]>(row.starred_by, []);
  const reactions = safeJsonParse<Record<string, string>>(row.reactions, {});
  const deletedForAll = Boolean(row.deleted_for_everyone);
  const fileTicket =
    !deletedForAll && row.file_id ? signFileTicket(row.file_id, viewerId) : null;

  return {
    id: row.id,
    senderId: row.sender_id,
    receiverId: row.receiver_id,
    type: row.type,
    content: deletedForAll ? 'This message was deleted' : row.content,
    fileId: deletedForAll ? null : row.file_id,
    fileName: deletedForAll ? null : row.file_name,
    fileSize: deletedForAll ? null : row.file_size,
    fileMime: deletedForAll ? null : row.file_mime,
    fileTicket,
    voiceDuration: deletedForAll ? null : row.voice_duration,
    replyToId: row.reply_to_id,
    replyTo: buildReplySnippet(row.reply_to_id),
    status: row.status,
    deletedForEveryone: deletedForAll,
    starred: starredBy.includes(viewerId),
    reactions: deletedForAll ? {} : reactions,
    createdAt: row.created_at,
  };
}

// --- Express App Setup ---

const app = express();
app.disable('x-powered-by');

const ALLOWED_CORS_ORIGINS = new Set<string>([
  'https://appassets.androidplatform.net',
  'http://localhost',
  'https://localhost',
  'http://localhost:3000',
  'https://localhost:3000',
  'http://127.0.0.1:3000',
  'capacitor://localhost',
]);

if (process.env.APP_URL) {
  try {
    ALLOWED_CORS_ORIGINS.add(new URL(process.env.APP_URL).origin);
  } catch {
    // Ignore malformed APP_URL
  }
}

app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin) {
    const hostHeader = req.headers.host;
    const isSameHost =
      Boolean(hostHeader) &&
      (origin === `https://${hostHeader}` || origin === `http://${hostHeader}`);
    if (ALLOWED_CORS_ORIGINS.has(origin) || isSameHost) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range');
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Content-Range, Content-Length, Accept-Ranges, Content-Disposition'
      );
      res.setHeader('Access-Control-Max-Age', '86400');
    }
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

interface AuthenticatedRequest extends Request {
  authUser?: UserRow;
  fileActorUid?: string;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const verified = verifySessionToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Session expired or invalid' });
    return;
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(verified.sub) as UserRow | undefined;
  if (!user) {
    res.status(401).json({ error: 'User account not found' });
    return;
  }
  req.authUser = user;
  req.fileActorUid = user.id;
  next();
}

async function requireFileAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();

  const fbVerified = await verifyFirebaseIdToken(token);
  if (fbVerified) {
    req.fileActorUid = fbVerified.uid;
    next();
    return;
  }

  const legacyVerified = verifySessionToken(token);
  if (legacyVerified) {
    const user = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(legacyVerified.sub) as UserRow | undefined;
    if (user) {
      req.authUser = user;
      req.fileActorUid = user.id;
      next();
      return;
    }
  }

  res.status(401).json({ error: 'Session expired or invalid' });
}

// Raw octet-stream parser strictly for chunked file uploads BEFORE JSON parser
app.put(
  '/api/files/:fileId/chunk',
  requireFileAuth,
  express.raw({ type: 'application/octet-stream', limit: '16mb' }),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const actorUid = req.fileActorUid!;
      const fileId = String(req.params.fileId);
      const offset = Number(req.query.offset);
      if (!Number.isFinite(offset) || offset < 0 || !Number.isInteger(offset)) {
        res.status(400).json({ error: 'Invalid chunk byte offset' });
        return;
      }

      const fileRecord = db
        .prepare(
          `SELECT id, uploader_uid, total_size, status, storage_name, 'media_files' AS tbl
           FROM media_files WHERE id = ?
           UNION ALL
           SELECT id, uploader_id AS uploader_uid, total_size, status, storage_name, 'files' AS tbl
           FROM files WHERE id = ?`
        )
        .get(fileId, fileId) as
        | {
            id: string;
            uploader_uid: string;
            total_size: number;
            status: string;
            storage_name: string;
            tbl: 'media_files' | 'files';
          }
        | undefined;

      if (!fileRecord) {
        res.status(404).json({ error: 'Upload session not found' });
        return;
      }
      if (fileRecord.uploader_uid !== actorUid) {
        res.status(403).json({ error: 'Access denied' });
        return;
      }
      if (fileRecord.status !== 'uploading') {
        res.status(400).json({ error: 'Upload already finalized' });
        return;
      }
      if (!Buffer.isBuffer(req.body)) {
        res.status(400).json({ error: 'Binary octet-stream chunk body required' });
        return;
      }

      const chunkBuf: Buffer = req.body;
      if (offset + chunkBuf.length > fileRecord.total_size) {
        res.status(400).json({ error: 'Chunk exceeds declared file size' });
        return;
      }

      const resolvedPath = resolveUploadPath(fileRecord.storage_name);
      const fh = await fs.promises.open(resolvedPath, 'r+');
      try {
        await fh.write(chunkBuf, 0, chunkBuf.length, offset);
      } finally {
        await fh.close();
      }

      const newUploaded = Math.min(fileRecord.total_size, offset + chunkBuf.length);
      if (fileRecord.tbl === 'media_files') {
        db.prepare(
          `UPDATE media_files
           SET uploaded_bytes = MAX(uploaded_bytes, ?),
               received_chunks = received_chunks + 1
           WHERE id = ?`
        ).run(newUploaded, fileId);
      } else {
        db.prepare(
          `UPDATE files
           SET uploaded_bytes = MAX(uploaded_bytes, ?),
               received_chunks = received_chunks + 1
           WHERE id = ?`
        ).run(newUploaded, fileId);
      }

      res.json({ ok: true, uploadedBytes: newUploaded });
    } catch (err) {
      console.error('Chunk upload error:', err);
      res.status(500).json({ error: 'Failed to write file chunk' });
    }
  }
);

app.use(express.json({ limit: '1mb' }));

// --- Health Route ---

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, timestamp: Date.now() });
});

// --- Auth Routes ---

app.post('/api/auth/register', (req: Request, res: Response) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const confirmPassword =
    typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';

  if (name.length < 2 || name.length > 60) {
    res.status(400).json({ error: 'Please enter a valid name (2-60 characters).' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    return;
  }
  if (password !== confirmPassword) {
    res.status(400).json({ error: 'Password and Re-password do not match.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as
    | UserRow
    | undefined;
  if (existing) {
    if (verifyPassword(password, existing.password_hash)) {
      const token = signSessionToken(existing.id);
      res.status(200).json({ token, user: toAuthUser(existing), restored: true });
      return;
    }
    res.status(409).json({
      error: 'An account with this email already exists. Please Sign In with your password.',
    });
    return;
  }

  const preferredUidRaw =
    typeof req.body?.preferredUid === 'string' ? req.body.preferredUid.trim().toUpperCase() : '';
  const validPreferredUid = /^NX-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/.test(
    preferredUidRaw
  ) && !db.prepare('SELECT 1 FROM users WHERE uid = ?').get(preferredUidRaw);

  const id = crypto.randomUUID();
  const uid = validPreferredUid ? preferredUidRaw : generateUniqueUid();
  const passwordHash = hashPassword(password);
  const now = Date.now();

  db.prepare(
    `INSERT INTO users (id, uid, name, email, password_hash, bio, last_seen, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, uid, name, email, passwordHash, 'Hey there! I am using NexChat.', now, now);

  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow;
  const token = signSessionToken(id);
  res.status(201).json({ token, user: toAuthUser(userRow) });
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (!userRow || !verifyPassword(password, userRow.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const token = signSessionToken(userRow.id);
  res.json({ token, user: toAuthUser(userRow) });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({ user: toAuthUser(req.authUser!) });
});

app.patch('/api/profile', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : user.name;
  const bio = typeof req.body?.bio === 'string' ? req.body.bio.trim().slice(0, 140) : user.bio;
  const avatarFileId =
    req.body?.avatarFileId === null
      ? null
      : typeof req.body?.avatarFileId === 'string'
        ? req.body.avatarFileId
        : user.avatar_file_id;

  if (name.length < 2 || name.length > 60) {
    res.status(400).json({ error: 'Name must be between 2 and 60 characters.' });
    return;
  }

  if (avatarFileId && avatarFileId !== user.avatar_file_id) {
    const fileRow = db
      .prepare('SELECT id, uploader_id, status FROM files WHERE id = ?')
      .get(avatarFileId) as { id: string; uploader_id: string; status: string } | undefined;
    if (!fileRow || fileRow.uploader_id !== user.id || fileRow.status !== 'completed') {
      res.status(400).json({ error: 'Invalid avatar image file.' });
      return;
    }
  }

  db.prepare('UPDATE users SET name = ?, bio = ?, avatar_file_id = ? WHERE id = ?').run(
    name,
    bio || 'Hey there! I am using NexChat.',
    avatarFileId,
    user.id
  );

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as UserRow;
  const peers = getPeerIdsForUser(user.id);
  for (const peerId of peers) {
    sendToUser(peerId, {
      type: 'user:updated',
      user: toUserPublic(updated, peerId),
    });
  }

  res.json({ user: toAuthUser(updated) });
});

// --- UID Contact Lookup & Management ---

app.get('/api/users/lookup', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const uid = typeof req.query.uid === 'string' ? req.query.uid.trim().toUpperCase() : '';
  if (!uid) {
    res.status(400).json({ error: 'Please enter a UID.' });
    return;
  }

  const target = db.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as UserRow | undefined;
  if (!target) {
    res.status(404).json({ error: 'No account found with that UID.' });
    return;
  }

  res.json({
    user: toUserPublic(target, user.id),
    isSelf: target.id === user.id,
  });
});

app.post('/api/contacts', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const uid = typeof req.body?.uid === 'string' ? req.body.uid.trim().toUpperCase() : '';
  const nickname =
    typeof req.body?.nickname === 'string' && req.body.nickname.trim()
      ? req.body.nickname.trim().slice(0, 60)
      : null;

  if (!uid) {
    res.status(400).json({ error: 'UID is required.' });
    return;
  }

  const target = db.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as UserRow | undefined;
  if (!target) {
    res.status(404).json({ error: 'No account found with that UID.' });
    return;
  }
  if (target.id === user.id) {
    res.status(400).json({ error: 'You cannot add your own UID as a contact.' });
    return;
  }

  db.prepare(
    `INSERT INTO contacts (owner_id, contact_id, nickname, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(owner_id, contact_id) DO UPDATE SET nickname = COALESCE(excluded.nickname, contacts.nickname)`
  ).run(user.id, target.id, nickname, Date.now());

  res.status(201).json({
    contact: toUserPublic(target, user.id),
    nickname,
  });
});

app.delete('/api/contacts/:contactId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const contactId = String(req.params.contactId);
  db.prepare('DELETE FROM contacts WHERE owner_id = ? AND contact_id = ?').run(user.id, contactId);
  res.json({ ok: true });
});

// --- Chat Threads & Messages ---

app.get('/api/chats', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;

  const peers = db
    .prepare(
      `SELECT u.*, c.nickname,
         CASE WHEN c.contact_id IS NOT NULL THEN 1 ELSE 0 END AS is_contact
       FROM users u
       LEFT JOIN contacts c ON c.owner_id = ? AND c.contact_id = u.id
       WHERE u.id != ?
         AND (
           c.contact_id IS NOT NULL
           OR EXISTS (
             SELECT 1 FROM messages m
             WHERE (m.sender_id = ? AND m.receiver_id = u.id)
                OR (m.sender_id = u.id AND m.receiver_id = ?)
           )
         )`
    )
    .all(user.id, user.id, user.id, user.id) as unknown as Array<
    UserRow & { nickname: string | null; is_contact: number }
  >;

  const lastMsgStmt = db.prepare(
    `SELECT * FROM messages
     WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
     ORDER BY created_at DESC
     LIMIT 15`
  );

  const unreadStmt = db.prepare(
    `SELECT COUNT(*) AS cnt FROM messages
     WHERE sender_id = ? AND receiver_id = ? AND status != 'read' AND deleted_for_everyone = 0`
  );

  const threads: ChatThread[] = peers.map((peerRow) => {
    const recentRows = lastMsgStmt.all(user.id, peerRow.id, peerRow.id, user.id) as unknown as MessageRow[];
    let lastVisible: MessageRow | null = null;
    for (const r of recentRows) {
      const deletedBy = safeJsonParse<string[]>(r.deleted_by, []);
      if (!deletedBy.includes(user.id)) {
        lastVisible = r;
        break;
      }
    }
    const unreadRow = unreadStmt.get(peerRow.id, user.id) as { cnt: number };

    return {
      peer: toUserPublic(peerRow, user.id),
      isContact: Boolean(peerRow.is_contact),
      nickname: peerRow.nickname,
      lastMessage: lastVisible ? toChatMessage(lastVisible, user.id) : null,
      unreadCount: unreadRow?.cnt ?? 0,
    };
  });

  threads.sort((a, b) => {
    const timeA = a.lastMessage?.createdAt ?? 0;
    const timeB = b.lastMessage?.createdAt ?? 0;
    if (timeB !== timeA) return timeB - timeA;
    return a.peer.name.localeCompare(b.peer.name);
  });

  res.json({ threads });
});

app.get('/api/messages/:peerId', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const peerId = String(req.params.peerId);

  const peer = db.prepare('SELECT * FROM users WHERE id = ?').get(peerId) as UserRow | undefined;
  if (!peer) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  // Mark incoming messages from peer as read
  const updatedRows = db
    .prepare(
      `UPDATE messages
       SET status = 'read'
       WHERE sender_id = ? AND receiver_id = ? AND status != 'read'
       RETURNING id`
    )
    .all(peerId, user.id) as Array<{ id: string }>;

  if (updatedRows.length > 0) {
    sendToUser(peerId, {
      type: 'message:status',
      chatUserId: user.id,
      messageIds: updatedRows.map((r) => r.id),
      status: 'read',
    });
  }

  const rows = db
    .prepare(
      `SELECT * FROM messages
       WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
       ORDER BY created_at ASC`
    )
    .all(user.id, peerId, peerId, user.id) as unknown as MessageRow[];

  const visibleMessages: ChatMessage[] = [];
  for (const row of rows) {
    const deletedBy = safeJsonParse<string[]>(row.deleted_by, []);
    if (!deletedBy.includes(user.id)) {
      visibleMessages.push(toChatMessage(row, user.id));
    }
  }

  res.json({
    peer: toUserPublic(peer, user.id),
    messages: visibleMessages,
  });
});

app.post('/api/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const receiverId = typeof req.body?.receiverId === 'string' ? req.body.receiverId : '';
  const type = req.body?.type;
  const content = typeof req.body?.content === 'string' ? req.body.content : '';
  const fileId = typeof req.body?.fileId === 'string' ? req.body.fileId : null;
  const voiceDuration =
    typeof req.body?.voiceDuration === 'number' ? req.body.voiceDuration : null;
  const replyToId = typeof req.body?.replyToId === 'string' ? req.body.replyToId : null;

  if (!['text', 'file', 'voice', 'call'].includes(type)) {
    res.status(400).json({ error: 'Invalid message type' });
    return;
  }

  const receiver = db.prepare('SELECT * FROM users WHERE id = ?').get(receiverId) as UserRow | undefined;
  if (!receiver) {
    res.status(404).json({ error: 'Recipient not found' });
    return;
  }

  let fileName: string | null = null;
  let fileSize: number | null = null;
  let fileMime: string | null = null;

  if (fileId) {
    const fileRow = db.prepare('SELECT * FROM files WHERE id = ?').get(fileId) as
      | {
          id: string;
          uploader_id: string;
          original_name: string;
          mime_type: string;
          total_size: number;
          status: string;
        }
      | undefined;

    if (!fileRow || fileRow.uploader_id !== user.id || fileRow.status !== 'completed') {
      res.status(400).json({ error: 'Attached file is invalid or incomplete' });
      return;
    }
    fileName = fileRow.original_name;
    fileSize = fileRow.total_size;
    fileMime = fileRow.mime_type;
  } else if (type === 'text' && !content.trim()) {
    res.status(400).json({ error: 'Message content cannot be empty' });
    return;
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  const initialStatus = isUserOnline(receiverId) ? 'delivered' : 'sent';

  db.prepare(
    `INSERT INTO messages (
       id, sender_id, receiver_id, type, content,
       file_id, file_name, file_size, file_mime, voice_duration,
       reply_to_id, status, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    user.id,
    receiverId,
    type,
    content,
    fileId,
    fileName,
    fileSize,
    fileMime,
    voiceDuration,
    replyToId,
    initialStatus,
    now
  );

  const inserted = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as unknown as MessageRow;
  const senderDto = toChatMessage(inserted, user.id);
  const receiverDto = toChatMessage(inserted, receiverId);

  sendToUser(receiverId, {
    type: 'message:new',
    message: receiverDto,
    sender: toUserPublic(user, receiverId),
  });

  sendToUser(user.id, {
    type: 'message:new',
    message: senderDto,
    sender: toUserPublic(user, user.id),
  });

  res.status(201).json({ message: senderDto });
});

app.post('/api/chats/:peerId/read', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const peerId = String(req.params.peerId);
  const updated = db
    .prepare(
      `UPDATE messages
       SET status = 'read'
       WHERE sender_id = ? AND receiver_id = ? AND status != 'read'
       RETURNING id`
    )
    .all(peerId, user.id) as Array<{ id: string }>;

  if (updated.length > 0) {
    sendToUser(peerId, {
      type: 'message:status',
      chatUserId: user.id,
      messageIds: updated.map((r) => r.id),
      status: 'read',
    });
  }
  res.json({ ok: true, count: updated.length });
});

app.post('/api/messages/:id/react', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const msgId = String(req.params.id);
  const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.slice(0, 8) : '';

  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId) as unknown as
    | MessageRow
    | undefined;
  if (!row || (row.sender_id !== user.id && row.receiver_id !== user.id)) {
    res.status(404).json({ error: 'Message not found' });
    return;
  }

  const reactions = safeJsonParse<Record<string, string>>(row.reactions, {});
  if (!emoji || reactions[user.id] === emoji) {
    delete reactions[user.id];
  } else {
    reactions[user.id] = emoji;
  }

  db.prepare('UPDATE messages SET reactions = ? WHERE id = ?').run(
    JSON.stringify(reactions),
    msgId
  );

  const event = { type: 'message:reaction', messageId: msgId, reactions };
  sendToUser(row.sender_id, event);
  sendToUser(row.receiver_id, event);
  res.json({ reactions });
});

app.post('/api/messages/:id/star', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const msgId = String(req.params.id);
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId) as unknown as
    | MessageRow
    | undefined;
  if (!row || (row.sender_id !== user.id && row.receiver_id !== user.id)) {
    res.status(404).json({ error: 'Message not found' });
    return;
  }

  const starredBy = new Set(safeJsonParse<string[]>(row.starred_by, []));
  if (starredBy.has(user.id)) {
    starredBy.delete(user.id);
  } else {
    starredBy.add(user.id);
  }

  db.prepare('UPDATE messages SET starred_by = ? WHERE id = ?').run(
    JSON.stringify(Array.from(starredBy)),
    msgId
  );

  res.json({ starred: starredBy.has(user.id) });
});

app.delete('/api/messages/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const msgId = String(req.params.id);
  const scope = req.query.scope === 'everyone' ? 'everyone' : 'me';

  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId) as unknown as
    | MessageRow
    | undefined;
  if (!row || (row.sender_id !== user.id && row.receiver_id !== user.id)) {
    res.status(404).json({ error: 'Message not found' });
    return;
  }

  if (scope === 'everyone') {
    if (row.sender_id !== user.id) {
      res.status(403).json({ error: 'Only the sender can delete for everyone' });
      return;
    }
    db.prepare('UPDATE messages SET deleted_for_everyone = 1 WHERE id = ?').run(msgId);
    const event = { type: 'message:delete', messageId: msgId, scope: 'everyone' };
    sendToUser(row.sender_id, event);
    sendToUser(row.receiver_id, event);
    res.json({ ok: true, scope: 'everyone' });
    return;
  }

  const deletedBy = new Set(safeJsonParse<string[]>(row.deleted_by, []));
  deletedBy.add(user.id);
  db.prepare('UPDATE messages SET deleted_by = ? WHERE id = ?').run(
    JSON.stringify(Array.from(deletedBy)),
    msgId
  );
  res.json({ ok: true, scope: 'me' });
});

// --- Chunked Streaming File Uploads & Range Downloads ---

app.post('/api/files/init', requireFileAuth, (req: AuthenticatedRequest, res: Response) => {
  const actorUid = req.fileActorUid!;
  const originalName = sanitizeFileName(
    typeof req.body?.originalName === 'string' ? req.body.originalName : 'file'
  );
  const mimeType =
    typeof req.body?.mimeType === 'string' && req.body.mimeType.trim()
      ? req.body.mimeType.trim().slice(0, 180)
      : 'application/octet-stream';
  const totalSize = Number(req.body?.totalSize);
  const totalChunks = Number(req.body?.totalChunks);

  if (!Number.isFinite(totalSize) || totalSize < 0 || !Number.isInteger(totalSize)) {
    res.status(400).json({ error: 'Invalid file size' });
    return;
  }
  if (!Number.isFinite(totalChunks) || totalChunks < 0 || !Number.isInteger(totalChunks)) {
    res.status(400).json({ error: 'Invalid chunk count' });
    return;
  }

  const fileId = crypto.randomUUID();
  const storageName = `${fileId}.bin`;
  const resolvedPath = resolveUploadPath(storageName);
  fs.closeSync(fs.openSync(resolvedPath, 'w'));

  db.prepare(
    `INSERT INTO media_files (
       id, uploader_uid, original_name, mime_type, total_size,
       uploaded_bytes, total_chunks, received_chunks, status, storage_name, created_at
     ) VALUES (?, ?, ?, ?, ?, 0, ?, 0, 'uploading', ?, ?)`
  ).run(fileId, actorUid, originalName, mimeType, totalSize, totalChunks, storageName, Date.now());

  res.status(201).json({ fileId, originalName });
});

app.post('/api/files/:fileId/complete', requireFileAuth, (req: AuthenticatedRequest, res: Response) => {
  const actorUid = req.fileActorUid!;
  const fileId = String(req.params.fileId);
  const fileRow = db
    .prepare(
      `SELECT id, uploader_uid, original_name, mime_type, total_size, uploaded_bytes, status, storage_name, 'media_files' AS tbl
       FROM media_files WHERE id = ?
       UNION ALL
       SELECT id, uploader_id AS uploader_uid, original_name, mime_type, total_size, uploaded_bytes, status, storage_name, 'files' AS tbl
       FROM files WHERE id = ?`
    )
    .get(fileId, fileId) as
    | {
        id: string;
        uploader_uid: string;
        original_name: string;
        mime_type: string;
        total_size: number;
        uploaded_bytes: number;
        status: string;
        storage_name: string;
        tbl: 'media_files' | 'files';
      }
    | undefined;

  if (!fileRow || fileRow.uploader_uid !== actorUid) {
    res.status(404).json({ error: 'File upload not found' });
    return;
  }

  const resolvedPath = resolveUploadPath(fileRow.storage_name);
  if (!fs.existsSync(resolvedPath)) {
    res.status(400).json({ error: 'Uploaded file missing on disk' });
    return;
  }

  if (fileRow.tbl === 'media_files') {
    db.prepare(`UPDATE media_files SET status = 'completed' WHERE id = ?`).run(fileId);
  } else {
    db.prepare(`UPDATE files SET status = 'completed' WHERE id = ?`).run(fileId);
  }
  const ticket = signFileTicket(fileId, actorUid);

  res.json({
    file: {
      id: fileRow.id,
      originalName: fileRow.original_name,
      mimeType: fileRow.mime_type,
      totalSize: fileRow.total_size,
      ticket,
    },
  });
});

app.get('/api/files/:fileId/ticket', requireFileAuth, (req: AuthenticatedRequest, res: Response) => {
  const actorUid = req.fileActorUid!;
  const fileId = String(req.params.fileId);
  const fileRow = db
    .prepare(
      `SELECT id FROM media_files WHERE id = ? AND status = 'completed'
       UNION ALL
       SELECT id FROM files WHERE id = ? AND status = 'completed'`
    )
    .get(fileId, fileId) as { id: string } | undefined;
  if (!fileRow) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  res.json({ ticket: signFileTicket(fileId, actorUid) });
});

app.get('/api/files/:fileId/download', async (req: Request, res: Response) => {
  const fileId = String(req.params.fileId);
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
  const authHeader = req.headers.authorization;
  let authorized = false;

  if (ticket && verifyFileTicket(ticket, fileId)) {
    authorized = true;
  } else if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    const fbVerified = await verifyFirebaseIdToken(token);
    if (fbVerified) {
      authorized = true;
    } else {
      const verified = verifySessionToken(token);
      if (verified) {
        const uid = verified.sub;
        const access = db
          .prepare(
            `SELECT 1 FROM files WHERE id = ? AND uploader_id = ?
             UNION
             SELECT 1 FROM messages WHERE file_id = ? AND (sender_id = ? OR receiver_id = ?)
             UNION
             SELECT 1 FROM users WHERE avatar_file_id = ?
             UNION
             SELECT 1 FROM statuses WHERE file_id = ?`
          )
          .get(fileId, uid, fileId, uid, uid, fileId, fileId);
        if (access) authorized = true;
      }
    }
  }

  if (!authorized) {
    res.status(403).json({ error: 'Invalid or expired file download authorization' });
    return;
  }

  const fileRow = db
    .prepare(
      `SELECT id, original_name, mime_type, total_size, status, storage_name
       FROM media_files WHERE id = ?
       UNION ALL
       SELECT id, original_name, mime_type, total_size, status, storage_name
       FROM files WHERE id = ?`
    )
    .get(fileId, fileId) as
    | {
        id: string;
        original_name: string;
        mime_type: string;
        total_size: number;
        status: string;
        storage_name: string;
      }
    | undefined;

  if (!fileRow || fileRow.status !== 'completed') {
    res.status(404).json({ error: 'File not found' });
    return;
  }

  const resolvedPath = resolveUploadPath(fileRow.storage_name);
  if (!fs.existsSync(resolvedPath)) {
    res.status(404).json({ error: 'File missing on storage' });
    return;
  }

  const stat = fs.statSync(resolvedPath);
  const fileSize = stat.size;
  const inline = req.query.inline === '1';
  const dispositionType = inline ? 'inline' : 'attachment';
  const asciiFallback = fileRow.original_name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'");
  const encodedName = encodeURIComponent(fileRow.original_name);

  res.setHeader(
    'Content-Disposition',
    `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
  );
  res.setHeader('Content-Type', fileRow.mime_type || 'application/octet-stream');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const rangeHeader = req.headers.range;
  if (rangeHeader && fileSize > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? parseInt(match[2], 10) : fileSize - 1;
      if (start >= fileSize || end >= fileSize || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      const chunkSize = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', String(chunkSize));
      const stream = fs.createReadStream(resolvedPath, { start, end });
      stream.pipe(res);
      return;
    }
  }

  res.setHeader('Content-Length', String(fileSize));
  const stream = fs.createReadStream(resolvedPath);
  stream.pipe(res);
});

// --- 24h Status Updates ---

app.get('/api/statuses', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const now = Date.now();
  const peerIds = getPeerIdsForUser(user.id);
  const allowedIds = [user.id, ...peerIds];
  const placeholders = allowedIds.map(() => '?').join(',');

  const rows = db
    .prepare(
      `SELECT s.*, u.name AS user_name, u.uid AS user_uid, u.avatar_file_id
       FROM statuses s
       JOIN users u ON u.id = s.user_id
       WHERE s.expires_at > ? AND s.user_id IN (${placeholders})
       ORDER BY s.created_at DESC`
    )
    .all(now, ...allowedIds) as Array<{
    id: string;
    user_id: string;
    type: 'text' | 'image';
    text_content: string;
    bg_color: string;
    file_id: string | null;
    viewers: string;
    created_at: number;
    expires_at: number;
    user_name: string;
    user_uid: string;
    avatar_file_id: string | null;
  }>;

  const statuses: StatusItem[] = rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    userName: r.user_name,
    userUid: r.user_uid,
    userAvatarUrl: r.avatar_file_id
      ? `/api/files/${encodeURIComponent(r.avatar_file_id)}/download?inline=1&ticket=${encodeURIComponent(
          signFileTicket(r.avatar_file_id, user.id)
        )}`
      : null,
    type: r.type,
    textContent: r.text_content,
    bgColor: r.bg_color,
    fileId: r.file_id,
    fileTicket: r.file_id ? signFileTicket(r.file_id, user.id) : null,
    viewers: safeJsonParse<Array<{ userId: string; viewedAt: number }>>(r.viewers, []),
    createdAt: r.created_at,
    expiresAt: r.expires_at,
  }));

  res.json({ statuses });
});

app.post('/api/statuses', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const type = req.body?.type === 'image' ? 'image' : 'text';
  const textContent =
    typeof req.body?.textContent === 'string' ? req.body.textContent.trim().slice(0, 300) : '';
  const bgColor =
    typeof req.body?.bgColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.bgColor)
      ? req.body.bgColor
      : '#075E54';
  const fileId = typeof req.body?.fileId === 'string' ? req.body.fileId : null;

  if (type === 'text' && !textContent) {
    res.status(400).json({ error: 'Status text cannot be empty.' });
    return;
  }
  if (type === 'image' && !fileId) {
    res.status(400).json({ error: 'Image file is required.' });
    return;
  }
  if (fileId) {
    const fileRow = db
      .prepare('SELECT id, uploader_id, status FROM files WHERE id = ?')
      .get(fileId) as { id: string; uploader_id: string; status: string } | undefined;
    if (!fileRow || fileRow.uploader_id !== user.id || fileRow.status !== 'completed') {
      res.status(400).json({ error: 'Invalid status image file.' });
      return;
    }
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  const expiresAt = now + 1000 * 60 * 60 * 24;

  db.prepare(
    `INSERT INTO statuses (id, user_id, type, text_content, bg_color, file_id, viewers, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?)`
  ).run(id, user.id, type, textContent, bgColor, fileId, now, expiresAt);

  const peerIds = getPeerIdsForUser(user.id);
  for (const peerId of peerIds) {
    sendToUser(peerId, { type: 'status:new', userId: user.id });
  }

  res.status(201).json({ id, createdAt: now, expiresAt });
});

app.post('/api/statuses/:id/view', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const user = req.authUser!;
  const statusId = String(req.params.id);
  const row = db.prepare('SELECT * FROM statuses WHERE id = ?').get(statusId) as
    | { id: string; user_id: string; viewers: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Status not found' });
    return;
  }

  const viewers = safeJsonParse<Array<{ userId: string; viewedAt: number }>>(row.viewers, []);
  if (row.user_id !== user.id && !viewers.some((v) => v.userId === user.id)) {
    viewers.push({ userId: user.id, viewedAt: Date.now() });
    db.prepare('UPDATE statuses SET viewers = ? WHERE id = ?').run(
      JSON.stringify(viewers),
      statusId
    );
  }
  res.json({ ok: true });
});

// --- HTTP + WebSocket Server + Vite Middleware ---

async function startServer() {
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
      const pathname = new URL(req.url || '/', 'http://localhost').pathname;
      if (pathname === '/ws') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket) => {
    let authedUserId: string | null = null;

    const heartbeat = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }, 30000);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          const verified = verifySessionToken(msg.token);
          if (!verified) {
            ws.send(JSON.stringify({ type: 'auth:error', error: 'Invalid token' }));
            ws.close();
            return;
          }
          authedUserId = verified.sub;
          let set = activeSockets.get(authedUserId);
          if (!set) {
            set = new Set();
            activeSockets.set(authedUserId, set);
          }
          set.add(ws);

          const now = Date.now();
          db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(now, authedUserId);

          // Mark pending 'sent' messages to this user as 'delivered'
          const delivered = db
            .prepare(
              `UPDATE messages
               SET status = 'delivered'
               WHERE receiver_id = ? AND status = 'sent'
               RETURNING id, sender_id`
            )
            .all(authedUserId) as Array<{ id: string; sender_id: string }>;

          const bySender = new Map<string, string[]>();
          for (const d of delivered) {
            const arr = bySender.get(d.sender_id) || [];
            arr.push(d.id);
            bySender.set(d.sender_id, arr);
          }
          for (const [senderId, msgIds] of bySender.entries()) {
            sendToUser(senderId, {
              type: 'message:status',
              chatUserId: authedUserId,
              messageIds: msgIds,
              status: 'delivered',
            });
          }

          // Broadcast online presence to peers
          const peerIds = getPeerIdsForUser(authedUserId);
          for (const peerId of peerIds) {
            sendToUser(peerId, {
              type: 'presence',
              userId: authedUserId,
              online: true,
              lastSeen: now,
            });
          }

          ws.send(JSON.stringify({ type: 'auth:ok', userId: authedUserId }));
          return;
        }

        if (!authedUserId) return;

        if (msg.type === 'typing' && typeof msg.toUserId === 'string') {
          sendToUser(msg.toUserId, {
            type: 'typing',
            fromUserId: authedUserId,
            isTyping: Boolean(msg.isTyping),
          });
          return;
        }

        // WebRTC Call Signaling Relay
        if (
          typeof msg.type === 'string' &&
          msg.type.startsWith('call:') &&
          typeof msg.toUserId === 'string'
        ) {
          const senderRow = db
            .prepare('SELECT * FROM users WHERE id = ?')
            .get(authedUserId) as UserRow | undefined;
          if (!senderRow) return;
          sendToUser(msg.toUserId, {
            ...msg,
            fromUserId: authedUserId,
            fromUser: toUserPublic(senderRow, msg.toUserId),
          });
        }
      } catch {
        // Ignore malformed payloads
      }
    });

    ws.on('close', () => {
      clearInterval(heartbeat);
      if (!authedUserId) return;
      const set = activeSockets.get(authedUserId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          activeSockets.delete(authedUserId);
          const now = Date.now();
          db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(now, authedUserId);
          const peerIds = getPeerIdsForUser(authedUserId);
          for (const peerId of peerIds) {
            sendToUser(peerId, {
              type: 'presence',
              userId: authedUserId,
              online: false,
              lastSeen: now,
            });
          }
        }
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
        ws: { server },
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NexChat server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
