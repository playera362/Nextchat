import type { AuthUser, ChatMessage, UserPublic } from '../types';
import { saveFileToNexChatVault } from './localVault';

const CHUNK_SIZE = 32 * 1024; // 32 KB safe WebRTC DataChannel chunk size

export interface P2PInvitePayload {
  kind: 'offer' | 'answer';
  sdp: RTCSessionDescriptionInit;
  user: UserPublic;
}

export interface P2PPeerConnectionState {
  peer: UserPublic;
  status: 'connecting' | 'connected' | 'closed';
}

interface IncomingFileBuffer {
  transferId: string;
  senderId: string;
  messageId: string;
  msgType: 'file' | 'voice';
  fileName: string;
  mimeType: string;
  totalSize: number;
  voiceDuration: number | null;
  replyToId: string | null;
  createdAt: number;
  receivedBytes: number;
  parts: ArrayBuffer[];
}

export type P2PEventListener = {
  onPeersChanged?: (peers: P2PPeerConnectionState[]) => void;
  onMessageReceived?: (sender: UserPublic, message: ChatMessage) => void;
  onTransferProgress?: (info: {
    peerId: string;
    fileName: string;
    direction: 'send' | 'receive';
    doneBytes: number;
    totalBytes: number;
  }) => void;
};

function encodePayload(payload: P2PInvitePayload): string {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  const prefix = payload.kind === 'offer' ? 'NC1:' : 'NC2:';
  return prefix + btoa(bin);
}

function decodePayload(code: string): P2PInvitePayload {
  const trimmed = code.trim();
  const raw = trimmed.startsWith('NC1:') || trimmed.startsWith('NC2:') ? trimmed.slice(4) : trimmed;
  const bin = atob(raw);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json) as P2PInvitePayload;
}

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 1600): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    }, timeoutMs);
    function onChange() {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', onChange);
        resolve();
      }
    }
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

function toPublicUser(user: AuthUser): UserPublic {
  return {
    id: user.id,
    uid: user.uid,
    name: user.name,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    online: true,
    lastSeen: Date.now(),
  };
}

class OfflineP2PManager {
  private pendingHostPc: RTCPeerConnection | null = null;
  private pendingHostChannel: RTCDataChannel | null = null;
  private connections = new Map<
    string,
    {
      pc: RTCPeerConnection;
      dc: RTCDataChannel;
      peer: UserPublic;
      status: 'connecting' | 'connected' | 'closed';
      activeBinaryKey: string | null;
    }
  >();
  private incomingFiles = new Map<string, IncomingFileBuffer>();
  private listeners = new Set<P2PEventListener>();

  subscribe(listener: P2PEventListener): () => void {
    this.listeners.add(listener);
    listener.onPeersChanged?.(this.getConnectedPeers());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitPeers() {
    const list = this.getConnectedPeers();
    for (const l of this.listeners) l.onPeersChanged?.(list);
  }

  getConnectedPeers(): P2PPeerConnectionState[] {
    return Array.from(this.connections.values()).map((c) => ({
      peer: c.peer,
      status: c.status,
    }));
  }

  isPeerConnected(peerId: string): boolean {
    const c = this.connections.get(peerId);
    return Boolean(c && c.status === 'connected' && c.dc.readyState === 'open');
  }

  async createHostInvite(selfUser: AuthUser): Promise<string> {
    this.pendingHostChannel?.close();
    this.pendingHostPc?.close();

    // Empty iceServers works completely offline on local Wi-Fi / mobile hotspot
    const pc = new RTCPeerConnection({ iceServers: [] });
    const dc = pc.createDataChannel('nexchat-p2p', { ordered: true });
    dc.binaryType = 'arraybuffer';
    this.pendingHostPc = pc;
    this.pendingHostChannel = dc;

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc);

    if (!pc.localDescription) {
      throw new Error('Could not prepare offline P2P invite.');
    }

    return encodePayload({
      kind: 'offer',
      sdp: pc.localDescription,
      user: toPublicUser(selfUser),
    });
  }

  async acceptInviteAndCreateReply(
    offerCode: string,
    selfUser: AuthUser
  ): Promise<{ answerCode: string; peer: UserPublic }> {
    const parsed = decodePayload(offerCode);
    if (parsed.kind !== 'offer') {
      throw new Error('Please paste an Offer Invite Code (starts with NC1:).');
    }

    const pc = new RTCPeerConnection({ iceServers: [] });
    const peer = { ...parsed.user, online: true, lastSeen: Date.now() };

    pc.ondatachannel = (evt) => {
      const dc = evt.channel;
      dc.binaryType = 'arraybuffer';
      this.attachChannel(pc, dc, peer);
    };

    await pc.setRemoteDescription(new RTCSessionDescription(parsed.sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIceGathering(pc);

    if (!pc.localDescription) {
      throw new Error('Could not generate reply code.');
    }

    return {
      answerCode: encodePayload({
        kind: 'answer',
        sdp: pc.localDescription,
        user: toPublicUser(selfUser),
      }),
      peer,
    };
  }

  async completeHostConnection(answerCode: string): Promise<UserPublic> {
    if (!this.pendingHostPc || !this.pendingHostChannel) {
      throw new Error('Generate an Invite Code first before pasting the Reply Code.');
    }
    const parsed = decodePayload(answerCode);
    if (parsed.kind !== 'answer') {
      throw new Error('Please paste a Reply Code (starts with NC2:).');
    }

    const pc = this.pendingHostPc;
    const dc = this.pendingHostChannel;
    const peer = { ...parsed.user, online: true, lastSeen: Date.now() };
    this.pendingHostPc = null;
    this.pendingHostChannel = null;

    this.attachChannel(pc, dc, peer);
    await pc.setRemoteDescription(new RTCSessionDescription(parsed.sdp));
    return peer;
  }

  private attachChannel(pc: RTCPeerConnection, dc: RTCDataChannel, peer: UserPublic) {
    const entry = {
      pc,
      dc,
      peer,
      status: 'connecting' as 'connecting' | 'connected' | 'closed',
      activeBinaryKey: null as string | null,
    };
    this.connections.set(peer.id, entry);
    this.emitPeers();

    dc.onopen = () => {
      entry.status = 'connected';
      this.emitPeers();
    };

    dc.onclose = () => {
      entry.status = 'closed';
      this.connections.delete(peer.id);
      this.emitPeers();
    };

    dc.onerror = () => {
      entry.status = 'closed';
      this.connections.delete(peer.id);
      this.emitPeers();
    };

    dc.onmessage = (evt) => {
      void this.handleDataMessage(peer, evt.data);
    };
  }

  private async handleDataMessage(peer: UserPublic, data: string | ArrayBuffer | Blob) {
    if (typeof data === 'string') {
      const msg = JSON.parse(data) as Record<string, unknown>;
      if (msg.type === 'p2p:text') {
        const chatMsg: ChatMessage = {
          id: msg.id as string,
          senderId: peer.id,
          receiverId: msg.receiverId as string,
          type: 'text',
          content: msg.content as string,
          fileId: null,
          fileName: null,
          fileSize: null,
          fileMime: null,
          fileTicket: null,
          voiceDuration: null,
          replyToId: (msg.replyToId as string) || null,
          replyTo: null,
          status: 'delivered',
          deletedForEveryone: false,
          starred: false,
          reactions: {},
          createdAt: Number(msg.createdAt) || Date.now(),
        };
        for (const l of this.listeners) l.onMessageReceived?.(peer, chatMsg);
        return;
      }

      if (msg.type === 'p2p:file-meta') {
        const transferId = msg.transferId as string;
        const conn = this.connections.get(peer.id);
        if (conn) conn.activeBinaryKey = transferId;
        this.incomingFiles.set(transferId, {
          transferId,
          senderId: peer.id,
          messageId: msg.messageId as string,
          msgType: msg.msgType === 'voice' ? 'voice' : 'file',
          fileName: msg.fileName as string,
          mimeType: (msg.mimeType as string) || 'application/octet-stream',
          totalSize: Number(msg.totalSize) || 0,
          voiceDuration: typeof msg.voiceDuration === 'number' ? msg.voiceDuration : null,
          replyToId: (msg.replyToId as string) || null,
          createdAt: Number(msg.createdAt) || Date.now(),
          receivedBytes: 0,
          parts: [],
        });
        return;
      }

      if (msg.type === 'p2p:file-done') {
        const transferId = msg.transferId as string;
        const buf = this.incomingFiles.get(transferId);
        this.incomingFiles.delete(transferId);
        const conn = this.connections.get(peer.id);
        if (conn && conn.activeBinaryKey === transferId) {
          conn.activeBinaryKey = null;
        }
        if (!buf) return;

        const blob = new Blob(buf.parts, { type: buf.mimeType });
        const localFileId = `p2p-${transferId}`;
        await saveFileToNexChatVault(
          blob,
          buf.fileName,
          buf.mimeType,
          localFileId,
          buf.msgType === 'voice'
        );

        const chatMsg: ChatMessage = {
          id: buf.messageId,
          senderId: peer.id,
          receiverId: msg.receiverId as string,
          type: buf.msgType,
          content: '',
          fileId: localFileId,
          fileName: buf.fileName,
          fileSize: blob.size,
          fileMime: buf.mimeType,
          fileTicket: 'offline',
          voiceDuration: buf.voiceDuration,
          replyToId: buf.replyToId,
          replyTo: null,
          status: 'delivered',
          deletedForEveryone: false,
          starred: false,
          reactions: {},
          createdAt: buf.createdAt,
        };

        for (const l of this.listeners) l.onMessageReceived?.(peer, chatMsg);
      }
      return;
    }

    // Binary file chunk (scoped to this peer's connection)
    const key = this.connections.get(peer.id)?.activeBinaryKey;
    if (!key) return;
    const buf = this.incomingFiles.get(key);
    if (!buf) return;
    const arr = data instanceof ArrayBuffer ? data : await (data as Blob).arrayBuffer();
    buf.parts.push(arr);
    buf.receivedBytes += arr.byteLength;
    for (const l of this.listeners) {
      l.onTransferProgress?.({
        peerId: peer.id,
        fileName: buf.fileName,
        direction: 'receive',
        doneBytes: buf.receivedBytes,
        totalBytes: buf.totalSize,
      });
    }
  }

  sendTextToPeer(peerId: string, message: ChatMessage): boolean {
    const conn = this.connections.get(peerId);
    if (!conn || conn.dc.readyState !== 'open') return false;
    conn.dc.send(
      JSON.stringify({
        type: 'p2p:text',
        id: message.id,
        receiverId: message.receiverId,
        content: message.content,
        replyToId: message.replyToId,
        createdAt: message.createdAt,
      })
    );
    return true;
  }

  async sendBlobToPeer(
    peerId: string,
    message: ChatMessage,
    blob: Blob,
    fileName: string,
    mimeType: string
  ): Promise<boolean> {
    const conn = this.connections.get(peerId);
    if (!conn || conn.dc.readyState !== 'open') return false;
    const dc = conn.dc;
    const transferId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    dc.send(
      JSON.stringify({
        type: 'p2p:file-meta',
        transferId,
        messageId: message.id,
        msgType: message.type === 'voice' ? 'voice' : 'file',
        fileName,
        mimeType,
        totalSize: blob.size,
        voiceDuration: message.voiceDuration,
        replyToId: message.replyToId,
        createdAt: message.createdAt,
      })
    );

    let offset = 0;
    while (offset < blob.size) {
      // Backpressure guard
      while (dc.bufferedAmount > 1024 * 1024) {
        await new Promise((r) => setTimeout(r, 25));
        if (dc.readyState !== 'open') return false;
      }
      const slice = blob.slice(offset, offset + CHUNK_SIZE);
      const ab = await slice.arrayBuffer();
      dc.send(ab);
      offset += ab.byteLength;
      for (const l of this.listeners) {
        l.onTransferProgress?.({
          peerId,
          fileName,
          direction: 'send',
          doneBytes: offset,
          totalBytes: blob.size,
        });
      }
    }

    dc.send(
      JSON.stringify({
        type: 'p2p:file-done',
        transferId,
        receiverId: message.receiverId,
      })
    );
    return true;
  }

  disconnectPeer(peerId: string) {
    const conn = this.connections.get(peerId);
    if (conn) {
      conn.dc.close();
      conn.pc.close();
      this.connections.delete(peerId);
      this.emitPeers();
    }
  }
}

export const offlineP2PManager = new OfflineP2PManager();
