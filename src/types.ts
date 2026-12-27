export interface UserPublic {
  id: string;
  uid: string;
  name: string;
  bio: string;
  avatarUrl: string | null;
  online: boolean;
  lastSeen: number;
}

export interface AuthUser extends UserPublic {
  email: string;
  createdAt: number;
}

export interface ChatThread {
  peer: UserPublic;
  isContact: boolean;
  nickname: string | null;
  lastMessage: ChatMessage | null;
  unreadCount: number;
}

export interface ReplySnippet {
  id: string;
  senderId: string;
  senderName: string;
  type: 'text' | 'file' | 'voice' | 'call';
  content: string;
  fileName: string | null;
  deletedForEveryone: boolean;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName?: string;
  senderUid?: string;
  receiverId: string;
  type: 'text' | 'file' | 'voice' | 'call';
  content: string;
  fileId: string | null;
  fileName: string | null;
  fileSize: number | null;
  fileMime: string | null;
  fileTicket: string | null;
  voiceDuration: number | null;
  replyToId: string | null;
  replyTo: ReplySnippet | null;
  status: 'queued' | 'sent' | 'delivered' | 'read';
  localClientId?: string;
  deletedForEveryone: boolean;
  starred: boolean;
  reactions: Record<string, string>;
  createdAt: number;
}

export type VaultCategory = 'Media' | 'Videos' | 'Documents' | 'Voice' | 'Data' | 'Obb';

export interface VaultEntry {
  fileId: string;
  fileName: string;
  mimeType: string;
  size: number;
  category: VaultCategory;
  savedAt: number;
}

export interface StatusItem {
  id: string;
  userId: string;
  userName: string;
  userUid: string;
  userAvatarUrl: string | null;
  type: 'text' | 'image';
  textContent: string;
  bgColor: string;
  fileId: string | null;
  fileTicket: string | null;
  viewers: Array<{ userId: string; viewedAt: number }>;
  createdAt: number;
  expiresAt: number;
}

export interface GroupInfo {
  id: string;
  name: string;
  description: string;
  avatarUrl: string | null;
  ownerId: string;
  memberCount: number;
  lastMessageId: string;
  lastMessageSenderId: string;
  lastMessageSenderName: string;
  lastMessageType: 'none' | 'text' | 'file' | 'voice';
  lastMessageContent: string;
  lastMessageFileName: string;
  lastMessageAtMs: number;
  myRole?: 'admin' | 'member';
}

export interface GroupMember {
  id: string;
  groupId: string;
  userId: string;
  uid: string;
  name: string;
  avatarUrl: string | null;
  role: 'admin' | 'member';
  joinedAtMs: number;
}

export interface ChannelInfo {
  id: string;
  handle: string;
  name: string;
  description: string;
  avatarUrl: string | null;
  ownerId: string;
  ownerUid: string;
  ownerName: string;
  isPublic: boolean;
  followerCount: number;
  lastPostAtMs: number;
  lastPostPreview: string;
  isFollowed?: boolean;
}

export interface ChannelPost {
  id: string;
  channelId: string;
  authorId: string;
  authorName: string;
  type: 'text' | 'file' | 'voice';
  content: string;
  fileId: string | null;
  fileName: string | null;
  fileSize: number | null;
  fileMime: string | null;
  fileTicket: string | null;
  voiceDuration: number | null;
  deletedForEveryone: boolean;
  reactions: Record<string, number>;
  createdAt: number;
}

export interface UploadProgress {
  localId: string;
  receiverId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  uploadedBytes: number;
  percent: number;
  status: 'uploading' | 'error' | 'paused';
  errorMessage?: string;
}

export interface CallSessionState {
  callId: string;
  peer: UserPublic;
  mode: 'audio' | 'video';
  direction: 'outgoing' | 'incoming';
  status: 'ringing' | 'connecting' | 'connected' | 'ended';
  startedAt: number | null;
}

export interface SavedAccountSession {
  token: string;
  user: AuthUser;
}
