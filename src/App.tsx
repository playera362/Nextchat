import {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  type DragEvent,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import {
  Check,
  CheckCheck,
  Copy,
  File as FileIcon,
  Info,
  MessageSquare,
  Mic,
  Moon,
  Paperclip,
  Phone,
  Search,
  Send,
  Smile,
  Square,
  Star,
  Sun,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
  ArrowLeft,
  CircleDot,
  Download,
  UserCog,
  HardDrive,
  WifiOff,
  Clock,
  Radio,
} from 'lucide-react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import type {
  AuthUser,
  CallSessionState,
  ChannelInfo,
  ChatMessage,
  ChatThread,
  GroupInfo,
  StatusItem,
  UploadProgress,
  UserPublic,
} from './types';
import { auth } from './firebase';
import {
  addCallCandidateDoc,
  answerCallOfferDoc,
  createCallOfferDoc,
  deleteGroupMessageDoc,
  deleteMessageDoc,
  ensureUserProfile,
  getChatId,
  getUserPublicById,
  loadOlderGroupMessages,
  loadOlderMessages,
  markChatMessagesRead,
  markIncomingMessagesDelivered,
  reactToGroupMessageDoc,
  reactToMessageDoc,
  removeContactDoc,
  sendGroupMessageDoc,
  sendMessageDoc,
  setChatTyping,
  subscribeToActiveCalls,
  subscribeToCallCandidates,
  subscribeToChannels,
  subscribeToChats,
  subscribeToContacts,
  subscribeToGroupMessages,
  subscribeToMessages,
  subscribeToMyGroups,
  subscribeToPeerProfile,
  subscribeToStatuses,
  toggleStarGroupMessageDoc,
  toggleStarMessageDoc,
  updateCallTerminalStatus,
  updateUserPresence,
  type FirestoreCallDoc,
  type FirestoreChatDoc,
  type FirestoreContactDoc,
  type FirestoreGroupMessageDoc,
  type FirestoreMessageDoc,
} from './services/firebaseChatService';
import { AuthScreen } from './components/AuthScreen';
import { SplashScreen } from './components/SplashScreen';
import { AddContactModal } from './components/AddContactModal';
import { CreateGroupModal } from './components/CreateGroupModal';
import { GroupInfoDrawer } from './components/GroupInfoDrawer';
import { Avatar } from './components/Avatar';
import { MessageBubble } from './components/MessageBubble';
import { StatusView } from './components/StatusView';
import { CallOverlay } from './components/CallOverlay';
import { ProfileSettingsModal } from './components/ProfileSettingsModal';
import { StorageVaultModal } from './components/StorageVaultModal';
import { OfflineDirectModal } from './components/OfflineDirectModal';
import { uploadFileInChunks } from './utils/fileUploader';
import { apiUrl } from './utils/apiConfig';
import {
  cacheMessages,
  cacheOnlineAccount,
  cacheStatuses,
  cacheThreads,
  getCachedMessages,
  getCachedStatuses,
  getCachedThreads,
  removeOfflineContact,
  saveOfflineContact,
} from './utils/offlineStore';
import {
  downloadAndSaveToDevice,
  saveFileToNexChatVault,
} from './utils/localVault';
import { offlineP2PManager, type P2PPeerConnectionState } from './utils/offlineP2P';
import {
  formatChatListTime,
  formatDuration,
  formatFileSize,
  formatLastSeen,
  playNotificationChime,
} from './utils/format';

type SidebarTab = 'chats' | 'status' | 'starred';

const EMOJI_GRID = [
  '😀', '😂', '🥹', '😍', '🥰', '😎', '🤔', '🙌',
  '👍', '❤️', '🔥', '✨', '🎉', '🙏', '💯', '😮',
  '😢', '🤝', '🚀', '📁', '🎵', '📸', '✅', '⚡',
];

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
  ],
};

function chatDocToLastMessage(chatDoc: FirestoreChatDoc): ChatMessage | null {
  if (!chatDoc.lastMessageId || chatDoc.lastMessageType === 'none') return null;
  const peerId =
    chatDoc.lastMessageSenderId === chatDoc.participantA
      ? chatDoc.participantB
      : chatDoc.participantA;
  return {
    id: chatDoc.lastMessageId,
    senderId: chatDoc.lastMessageSenderId,
    receiverId: peerId,
    type: chatDoc.lastMessageType,
    content: chatDoc.lastMessageDeleted ? 'This message was deleted' : chatDoc.lastMessageContent,
    fileId: null,
    fileName: chatDoc.lastMessageFileName || null,
    fileSize: null,
    fileMime: null,
    fileTicket: null,
    voiceDuration: null,
    replyToId: null,
    replyTo: null,
    status: chatDoc.lastMessageStatus,
    deletedForEveryone: Boolean(chatDoc.lastMessageDeleted),
    starred: false,
    reactions: {},
    createdAt: Number(chatDoc.lastMessageAtMs) || Date.now(),
  };
}

export default function App() {
  // Boot Splash -> Firebase Auth Auto-Restore -> Main Menu
  const [authReady, setAuthReady] = useState(false);
  const [isBooting, setIsBooting] = useState(true);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);

  // Theme
  const [darkMode, setDarkMode] = useState(false);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Navigation & Modals
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('chats');
  const [chatFilter, setChatFilter] = useState<'all' | 'unread' | 'groups' | 'contacts'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddContact, setShowAddContact] = useState(false);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showStorageVault, setShowStorageVault] = useState(false);
  const [showOfflineDirect, setShowOfflineDirect] = useState(false);
  const [showContactInfo, setShowContactInfo] = useState(false);
  const [copiedOwnUid, setCopiedOwnUid] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [p2pPeers, setP2pPeers] = useState<P2PPeerConnectionState[]>([]);

  // Real-time Firestore Data
  const [contactDocs, setContactDocs] = useState<FirestoreContactDoc[]>([]);
  const [chatDocs, setChatDocs] = useState<FirestoreChatDoc[]>([]);
  const [groups, setGroups] = useState<GroupInfo[]>([]);
  const [channels, setChannels] = useState<ChannelInfo[]>([]);
  const [cachedFallbackThreads, setCachedFallbackThreads] = useState<ChatThread[]>([]);
  const [peerCacheVersion, setPeerCacheVersion] = useState(0);
  const peerCacheRef = useRef<Map<string, UserPublic>>(new Map());
  const fetchingPeersRef = useRef<Set<string>>(new Set());

  const [activePeerId, setActivePeerId] = useState<string | null>(null);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [messagesByPeer, setMessagesByPeer] = useState<Record<string, ChatMessage[]>>({});
  const [groupMessagesById, setGroupMessagesById] = useState<Record<string, ChatMessage[]>>({});
  const rawMessagesRef = useRef<Record<string, FirestoreMessageDoc[]>>({});
  const rawGroupMessagesRef = useRef<Record<string, FirestoreGroupMessageDoc[]>>({});
  const [olderMessagesByKey, setOlderMessagesByKey] = useState<Record<string, ChatMessage[]>>({});
  const oldestDocByKeyRef = useRef<Record<string, QueryDocumentSnapshot | null>>({});
  const [hasMoreByKey, setHasMoreByKey] = useState<Record<string, boolean>>({});
  const [loadingOlder, setLoadingOlder] = useState(false);
  const skipAutoScrollRef = useRef(false);
  const [statuses, setStatuses] = useState<StatusItem[]>([]);

  // Composer State
  const [draftText, setDraftText] = useState('');
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [uploads, setUploads] = useState<UploadProgress[]>([]);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name: string } | null>(null);
  const [toastNotice, setToastNotice] = useState<string | null>(null);

  // Voice Recording State
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const recordingStartRef = useRef<number>(0);
  const recordingCancelledRef = useRef(false);

  // WebRTC Call State (Firestore Signaled)
  const [activeCall, setActiveCall] = useState<CallSessionState | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [callMediaError, setCallMediaError] = useState<string | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const activeCallRef = useRef<CallSessionState | null>(null);
  const incomingCallDocRef = useRef<FirestoreCallDoc | null>(null);
  const remoteAnswerAppliedRef = useRef<boolean>(false);
  const callCandUnsubRef = useRef<(() => void) | null>(null);
  const seenCandIdsRef = useRef<Set<string>>(new Set());
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const lastTypingSentRef = useRef<boolean>(false);

  activeCallRef.current = activeCall;

  // Refs
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadControllersRef = useRef<Map<string, AbortController>>(new Map());
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activePeerIdRef = useRef<string | null>(null);
  const currentUserRef = useRef<AuthUser | null>(null);
  const prevUnreadSumRef = useRef<number>(0);

  activePeerIdRef.current = activePeerId;
  currentUserRef.current = currentUser;

  const showToast = useCallback((msg: string) => {
    setToastNotice(msg);
    setTimeout(() => {
      setToastNotice((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  // --- Network Listeners ---
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // --- Firebase Auth Auto-Login Listener ---
  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;
      if (!fbUser) {
        setCurrentUser(null);
        setAuthReady(true);
        return;
      }

      try {
        const profile = await ensureUserProfile(fbUser);
        if (!active) return;
        setCurrentUser(profile);
        void cacheOnlineAccount(profile);
      } catch {
        // Fallback minimal local session if offline without cached profile doc
        if (!active) return;
        const fallbackUser: AuthUser = {
          id: fbUser.uid,
          uid: 'NX-0000-0000',
          name: fbUser.displayName || fbUser.email?.split('@')[0] || 'NexChat User',
          bio: 'Hey there! I am using NexChat.',
          avatarUrl: fbUser.photoURL || null,
          online: false,
          lastSeen: Date.now(),
          email: fbUser.email || '',
          createdAt: Date.now(),
        };
        setCurrentUser(fallbackUser);
      } finally {
        if (active) setAuthReady(true);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // --- Presence Heartbeat (Online / Offline) ---
  useEffect(() => {
    if (!authReady || !currentUser) return;
    const myId = currentUser.id;
    void updateUserPresence(myId, true);

    const onVisibility = () => {
      void updateUserPresence(myId, document.visibilityState === 'visible');
    };
    const onBeforeUnload = () => {
      void updateUserPresence(myId, false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
      void updateUserPresence(myId, false);
    };
  }, [authReady, currentUser?.id]);

  // --- WebRTC Cleanup ---
  const cleanupCall = useCallback(() => {
    if (callCandUnsubRef.current) {
      callCandUnsubRef.current();
      callCandUnsubRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    setLocalStream((prev) => {
      prev?.getTracks().forEach((t) => t.stop());
      return null;
    });
    setRemoteStream(null);
    setActiveCall(null);
    setCallMediaError(null);
    incomingCallDocRef.current = null;
    remoteAnswerAppliedRef.current = false;
    seenCandIdsRef.current.clear();
    pendingIceRef.current = [];
  }, []);

  // --- Firestore Real-Time Listeners (Contacts, Chats, Statuses, Calls) ---
  useEffect(() => {
    if (!authReady || !currentUser) {
      setContactDocs([]);
      setChatDocs([]);
      setGroups([]);
      setChannels([]);
      setCachedFallbackThreads([]);
      setMessagesByPeer({});
      setGroupMessagesById({});
      setOlderMessagesByKey({});
      setActivePeerId(null);
      setActiveGroupId(null);
      setStatuses([]);
      cleanupCall();
      return;
    }

    const myId = currentUser.id;
    let cancelled = false;

    void getCachedThreads(myId).then((cached) => {
      if (!cancelled && cached.length > 0) {
        setCachedFallbackThreads(cached);
        for (const t of cached) {
          peerCacheRef.current.set(t.peer.id, t.peer);
        }
        setPeerCacheVersion((v) => v + 1);
      }
    });
    void getCachedStatuses().then((cached) => {
      if (!cancelled && cached.length > 0) {
        setStatuses((prev) => (prev.length === 0 ? cached : prev));
      }
    });

    const handleListenerErr = (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
        showToast('Sync permission notice — check Firestore connection');
      }
    };

    const unsubContacts = subscribeToContacts(
      myId,
      (docs) => {
        if (!cancelled) setContactDocs(docs);
      },
      handleListenerErr
    );

    const unsubChats = subscribeToChats(
      myId,
      (docs) => {
        if (cancelled) return;
        setChatDocs(docs);

        // Mark newly arrived 'sent' last messages as 'delivered' when not open
        const unreadSum = docs.reduce((sum, c) => {
          const unread = c.participantA === myId ? c.unreadA : c.unreadB;
          return sum + unread;
        }, 0);
        if (unreadSum > prevUnreadSumRef.current) {
          const activePeer = activePeerIdRef.current;
          const activeHasUnread = docs.some((c) => {
            const pid = c.participantA === myId ? c.participantB : c.participantA;
            return pid === activePeer;
          });
          if (!activePeer || !activeHasUnread) {
            playNotificationChime();
          }
        }
        prevUnreadSumRef.current = unreadSum;
      },
      handleListenerErr
    );

    const unsubStatuses = subscribeToStatuses(
      myId,
      (items) => {
        if (!cancelled) {
          setStatuses(items);
          void cacheStatuses(items);
        }
      },
      handleListenerErr
    );

    const unsubGroups = subscribeToMyGroups(
      myId,
      (groupList) => {
        if (!cancelled) setGroups(groupList);
      },
      handleListenerErr
    );

    const unsubChannels = subscribeToChannels(
      myId,
      (chList) => {
        if (!cancelled) setChannels(chList);
      },
      handleListenerErr
    );

    const unsubCalls = subscribeToActiveCalls(
      myId,
      (calls) => {
        if (cancelled) return;
        const curCall = activeCallRef.current;

        if (curCall) {
          const matching = calls.find((c) => c.id === curCall.callId);
          if (!matching || matching.status === 'ended' || matching.status === 'rejected') {
            cleanupCall();
            if (matching?.status === 'rejected') {
              showToast('Call declined');
            }
            return;
          }

          if (
            curCall.direction === 'outgoing' &&
            matching.status === 'answered' &&
            matching.answerSdp &&
            !remoteAnswerAppliedRef.current &&
            pcRef.current
          ) {
            remoteAnswerAppliedRef.current = true;
            try {
              const answerObj = JSON.parse(matching.answerSdp) as RTCSessionDescriptionInit;
              void pcRef.current
                .setRemoteDescription(new RTCSessionDescription(answerObj))
                .then(() => {
                  for (const cand of pendingIceRef.current) {
                    void pcRef.current?.addIceCandidate(new RTCIceCandidate(cand));
                  }
                  pendingIceRef.current = [];
                });
              setActiveCall((prev) =>
                prev ? { ...prev, status: 'connected', startedAt: Date.now() } : null
              );
            } catch {
              // Ignore malformed SDP
            }
          }
          return;
        }

        // Check for new incoming ringing call
        const incoming = calls.find((c) => c.status === 'ringing' && c.calleeId === myId);
        if (incoming) {
          incomingCallDocRef.current = incoming;
          const cachedPeer = peerCacheRef.current.get(incoming.callerId);
          const callerPeer: UserPublic = cachedPeer || {
            id: incoming.callerId,
            uid: incoming.callerUid,
            name: incoming.callerName,
            bio: '',
            avatarUrl: incoming.callerAvatarUrl || null,
            online: true,
            lastSeen: Date.now(),
          };
          setActiveCall({
            callId: incoming.id,
            peer: callerPeer,
            mode: incoming.mode,
            direction: 'incoming',
            status: 'ringing',
            startedAt: null,
          });
        }
      },
      handleListenerErr
    );

    return () => {
      cancelled = true;
      unsubContacts();
      unsubChats();
      unsubStatuses();
      unsubGroups();
      unsubChannels();
      unsubCalls();
      cleanupCall();
    };
  }, [authReady, currentUser?.id, cleanupCall, showToast]);

  // --- Resolve Missing Peer Public Profiles ---
  useEffect(() => {
    if (!authReady || !currentUser) return;
    const myId = currentUser.id;
    const neededIds = new Set<string>();
    for (const c of contactDocs) {
      if (c.contactId !== myId) neededIds.add(c.contactId);
    }
    for (const ch of chatDocs) {
      const pid = ch.participantA === myId ? ch.participantB : ch.participantA;
      if (pid !== myId) neededIds.add(pid);
    }

    for (const pid of neededIds) {
      if (!peerCacheRef.current.has(pid) && !fetchingPeersRef.current.has(pid)) {
        fetchingPeersRef.current.add(pid);
        void getUserPublicById(pid)
          .then((pub) => {
            if (pub) {
              peerCacheRef.current.set(pid, pub);
              setPeerCacheVersion((v) => v + 1);
            }
          })
          .catch(() => {})
          .finally(() => {
            fetchingPeersRef.current.delete(pid);
          });
      }
    }
  }, [authReady, currentUser, contactDocs, chatDocs]);

  // --- Subscribe to Active Peer's Live Profile (Online / Last Seen) ---
  useEffect(() => {
    if (!authReady || !currentUser || !activePeerId) return;
    return subscribeToPeerProfile(activePeerId, (freshPeer) => {
      peerCacheRef.current.set(freshPeer.id, freshPeer);
      setPeerCacheVersion((v) => v + 1);
    });
  }, [authReady, currentUser, activePeerId]);

  // --- Derive Threads + Typing Map ---
  const { threads, typingPeers } = useMemo(() => {
    if (!currentUser) {
      return { threads: [] as ChatThread[], typingPeers: {} as Record<string, boolean> };
    }
    const myId = currentUser.id;
    const map = new Map<string, ChatThread>();
    const typingMap: Record<string, boolean> = {};

    for (const c of contactDocs) {
      const livePeer = peerCacheRef.current.get(c.contactId);
      const peer: UserPublic = livePeer || {
        id: c.contactId,
        uid: c.uid,
        name: c.name,
        bio: c.bio,
        avatarUrl: c.avatarUrl || null,
        online: false,
        lastSeen: Date.now(),
      };
      map.set(c.contactId, {
        peer,
        isContact: true,
        nickname: c.nickname || null,
        lastMessage: null,
        unreadCount: 0,
      });
    }

    for (const ch of chatDocs) {
      const isA = ch.participantA === myId;
      const peerId = isA ? ch.participantB : ch.participantA;
      typingMap[peerId] = isA ? Boolean(ch.typingB) : Boolean(ch.typingA);
      const unread = isA ? ch.unreadA : ch.unreadB;
      const lastMsg = chatDocToLastMessage(ch);
      const existing = map.get(peerId);
      const livePeer = peerCacheRef.current.get(peerId);

      if (existing) {
        map.set(peerId, {
          ...existing,
          peer: livePeer || existing.peer,
          lastMessage: lastMsg,
          unreadCount: unread,
        });
      } else {
        const fallbackPeer: UserPublic = livePeer || {
          id: peerId,
          uid: 'NX-USER',
          name: 'NexChat User',
          bio: '',
          avatarUrl: null,
          online: false,
          lastSeen: ch.lastMessageAtMs || Date.now(),
        };
        map.set(peerId, {
          peer: fallbackPeer,
          isContact: false,
          nickname: null,
          lastMessage: lastMsg,
          unreadCount: unread,
        });
      }
    }

    const derived = Array.from(map.values()).sort(
      (a, b) => (b.lastMessage?.createdAt || 0) - (a.lastMessage?.createdAt || 0)
    );
    return {
      threads: derived.length > 0 ? derived : cachedFallbackThreads,
      typingPeers: typingMap,
    };
  }, [currentUser, contactDocs, chatDocs, cachedFallbackThreads, peerCacheVersion]);

  const chatDocByPeerId = useMemo(() => {
    const map = new Map<string, FirestoreChatDoc>();
    if (!currentUser) return map;
    for (const ch of chatDocs) {
      const pid = ch.participantA === currentUser.id ? ch.participantB : ch.participantA;
      map.set(pid, ch);
    }
    return map;
  }, [currentUser, chatDocs]);

  const chatDocByPeerIdRef = useRef(chatDocByPeerId);
  chatDocByPeerIdRef.current = chatDocByPeerId;

  useEffect(() => {
    if (currentUser && threads.length > 0) {
      void cacheThreads(currentUser.id, threads);
    }
  }, [currentUser, threads]);

  // --- Active Chat Real-Time Messages Listener (with Pagination Cursor) ---
  useEffect(() => {
    if (!authReady || !currentUser || !activePeerId) return;
    const myId = currentUser.id;
    const chatId = getChatId(myId, activePeerId);
    const key = `peer:${activePeerId}`;
    let cancelled = false;

    void getCachedMessages(myId, activePeerId).then((cached) => {
      if (!cancelled && cached.length > 0) {
        setMessagesByPeer((prev) =>
          prev[activePeerId]?.length ? prev : { ...prev, [activePeerId]: cached }
        );
      }
    });

    const unsub = subscribeToMessages(
      chatId,
      myId,
      (visibleMsgs, raws, meta) => {
        if (cancelled) return;
        rawMessagesRef.current[activePeerId] = raws;
        setMessagesByPeer((prev) => ({
          ...prev,
          [activePeerId]: visibleMsgs,
        }));
        if (!oldestDocByKeyRef.current[key]) {
          oldestDocByKeyRef.current[key] = meta.oldestDoc;
          setHasMoreByKey((prev) => ({ ...prev, [key]: meta.hasMore }));
        }
        void cacheMessages(myId, activePeerId, visibleMsgs);

        const incomingUnreadIds = raws
          .filter((m) => m.receiverId === myId && m.status !== 'read')
          .map((m) => m.id);
        const chatDoc = chatDocByPeerIdRef.current.get(activePeerId);
        if (chatDoc && (incomingUnreadIds.length > 0 || (chatDoc.participantA === myId ? chatDoc.unreadA : chatDoc.unreadB) > 0)) {
          void markChatMessagesRead(chatDoc, myId, incomingUnreadIds);
        }
      },
      () => {
        // Non-fatal offline cache fallback already rendered
      }
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [authReady, currentUser?.id, activePeerId]);

  // --- Active Group Real-Time Messages Listener ---
  useEffect(() => {
    if (!authReady || !currentUser || !activeGroupId) return;
    const myId = currentUser.id;
    const key = `group:${activeGroupId}`;
    let cancelled = false;

    const unsub = subscribeToGroupMessages(
      activeGroupId,
      myId,
      (visibleMsgs, raws, meta) => {
        if (cancelled) return;
        rawGroupMessagesRef.current[activeGroupId] = raws;
        setGroupMessagesById((prev) => ({
          ...prev,
          [activeGroupId]: visibleMsgs,
        }));
        if (!oldestDocByKeyRef.current[key]) {
          oldestDocByKeyRef.current[key] = meta.oldestDoc;
          setHasMoreByKey((prev) => ({ ...prev, [key]: meta.hasMore }));
        }
      },
      () => {
        // Non-fatal
      }
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [authReady, currentUser?.id, activeGroupId]);

  // Mark incoming 'sent' messages as delivered when online
  useEffect(() => {
    if (!currentUser || !isOnline) return;
    for (const [peerId, raws] of Object.entries(rawMessagesRef.current)) {
      if (peerId === activePeerId) continue;
      const sentIds = raws
        .filter((m) => m.receiverId === currentUser.id && m.status === 'sent')
        .map((m) => m.id);
      if (sentIds.length > 0) {
        void markIncomingMessagesDelivered(getChatId(currentUser.id, peerId), sentIds);
      }
    }
  }, [currentUser, activePeerId, isOnline, chatDocs]);

  // --- Offline Direct P2P (WebRTC DataChannel) Listener ---
  useEffect(() => {
    return offlineP2PManager.subscribe({
      onPeersChanged: (next) => {
        setP2pPeers(next);
      },
      onMessageReceived: (sender, msg) => {
        const me = currentUserRef.current;
        const isViewing = activePeerIdRef.current === sender.id;
        peerCacheRef.current.set(sender.id, sender);
        setPeerCacheVersion((v) => v + 1);
        setMessagesByPeer((prev) => {
          const list = prev[sender.id] || [];
          if (list.some((m) => m.id === msg.id)) return prev;
          return { ...prev, [sender.id]: [...list, msg] };
        });
        if (me) {
          void saveOfflineContact(me.id, sender, null);
        }
        if (!isViewing) {
          playNotificationChime();
        }
      },
      onTransferProgress: (info) => {
        setUploads((prev) => {
          const id = `p2p-${info.peerId}-${info.fileName}`;
          if (info.doneBytes >= info.totalBytes) {
            return prev.filter((u) => u.localId !== id);
          }
          const pct = info.totalBytes === 0 ? 100 : Math.round((info.doneBytes / info.totalBytes) * 100);
          const existing = prev.find((u) => u.localId === id);
          if (existing) {
            return prev.map((u) =>
              u.localId === id ? { ...u, uploadedBytes: info.doneBytes, percent: pct } : u
            );
          }
          return [
            ...prev,
            {
              localId: id,
              receiverId: info.peerId,
              fileName: `${info.direction === 'receive' ? 'Receiving' : 'Sending'}: ${info.fileName}`,
              fileSize: info.totalBytes,
              mimeType: 'application/octet-stream',
              uploadedBytes: info.doneBytes,
              percent: pct,
              status: 'uploading',
            },
          ];
        });
      },
    });
  }, []);

  const activeThread = threads.find((t) => t.peer.id === activePeerId) || null;
  const activeGroup = groups.find((g) => g.id === activeGroupId) || null;
  const activeConversationKey = activePeerId
    ? `peer:${activePeerId}`
    : activeGroupId
      ? `group:${activeGroupId}`
      : null;

  const activeMessages = useMemo(() => {
    if (!activeConversationKey) return [] as ChatMessage[];
    const live = activePeerId
      ? messagesByPeer[activePeerId] || []
      : activeGroupId
        ? groupMessagesById[activeGroupId] || []
        : [];
    const older = olderMessagesByKey[activeConversationKey] || [];
    if (older.length === 0) return live;
    const mergedMap = new Map<string, ChatMessage>();
    for (const m of older) mergedMap.set(m.id, m);
    for (const m of live) mergedMap.set(m.id, m);
    return Array.from(mergedMap.values()).sort((a, b) => a.createdAt - b.createdAt);
  }, [activeConversationKey, activePeerId, activeGroupId, messagesByPeer, groupMessagesById, olderMessagesByKey]);

  useEffect(() => {
    if (skipAutoScrollRef.current) {
      skipAutoScrollRef.current = false;
      return;
    }
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activePeerId, activeGroupId, activeMessages.length]);

  // --- Auth & Account Actions ---

  function handleAuthenticated(user: AuthUser) {
    setCurrentUser(user);
    setShowSettings(false);
  }

  async function handleLogoutCurrent() {
    cleanupCall();
    if (currentUser) {
      await updateUserPresence(currentUser.id, false);
    }
    await signOut(auth);
    setCurrentUser(null);
    setShowSettings(false);
  }

  // --- Chat & Group Selection ---

  function selectPeer(peerId: string) {
    setActivePeerId(peerId);
    setActiveGroupId(null);
    setReplyingTo(null);
    setChatSearchOpen(false);
    setChatSearchQuery('');
  }

  function selectGroup(groupId: string) {
    setActiveGroupId(groupId);
    setActivePeerId(null);
    setReplyingTo(null);
    setChatSearchOpen(false);
    setChatSearchQuery('');
  }

  async function handleLoadOlderMessages() {
    if (!currentUser || !activeConversationKey || loadingOlder) return;
    const oldestDoc = oldestDocByKeyRef.current[activeConversationKey];
    if (!oldestDoc) return;
    setLoadingOlder(true);
    try {
      const res = activePeerId
        ? await loadOlderMessages(getChatId(currentUser.id, activePeerId), oldestDoc, currentUser.id)
        : activeGroupId
          ? await loadOlderGroupMessages(activeGroupId, oldestDoc, currentUser.id)
          : null;
      if (res) {
        skipAutoScrollRef.current = true;
        setOlderMessagesByKey((prev) => {
          const existing = prev[activeConversationKey] || [];
          const seen = new Set(existing.map((m) => m.id));
          return {
            ...prev,
            [activeConversationKey]: [
              ...res.visible.filter((m) => !seen.has(m.id)),
              ...existing,
            ],
          };
        });
        oldestDocByKeyRef.current[activeConversationKey] = res.oldestDoc;
        setHasMoreByKey((prev) => ({
          ...prev,
          [activeConversationKey]: res.hasMore,
        }));
      }
    } catch {
      showToast('Could not load older messages.');
    } finally {
      setLoadingOlder(false);
    }
  }

  // --- Send Text Message (1-on-1 or Group) ---

  async function sendTextMessage() {
    if (!currentUser || (!activePeerId && !activeGroupId) || !draftText.trim()) return;
    const content = draftText.trim();
    const replySnapshot = replyingTo;
    const targetPeer = activePeerId;
    const targetGroup = activeGroupId;
    setDraftText('');
    setReplyingTo(null);
    setShowEmojiPicker(false);

    if (targetGroup) {
      try {
        await sendGroupMessageDoc({
          groupId: targetGroup,
          sender: currentUser,
          type: 'text',
          content,
          replyTo: replySnapshot,
        });
      } catch {
        showToast('Could not send group message right now.');
      }
      return;
    }

    if (!targetPeer) return;
    const chatDoc = chatDocByPeerId.get(targetPeer);
    if (chatDoc && lastTypingSentRef.current) {
      lastTypingSentRef.current = false;
      void setChatTyping(chatDoc, currentUser.id, false);
    }

    if (offlineP2PManager.isPeerConnected(targetPeer) && !isOnline) {
      const p2pMsg: ChatMessage = {
        id: `p2p-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        senderId: currentUser.id,
        receiverId: targetPeer,
        type: 'text',
        content,
        fileId: null,
        fileName: null,
        fileSize: null,
        fileMime: null,
        fileTicket: null,
        voiceDuration: null,
        replyToId: replySnapshot?.id || null,
        replyTo: null,
        status: 'delivered',
        deletedForEveryone: false,
        starred: false,
        reactions: {},
        createdAt: Date.now(),
      };
      if (offlineP2PManager.sendTextToPeer(targetPeer, p2pMsg)) {
        setMessagesByPeer((prev) => ({
          ...prev,
          [targetPeer]: [...(prev[targetPeer] || []), p2pMsg],
        }));
        return;
      }
    }

    try {
      await sendMessageDoc({
        senderId: currentUser.id,
        receiverId: targetPeer,
        type: 'text',
        content,
        replyTo: replySnapshot,
      });
    } catch {
      showToast('Could not send message right now. Check connection.');
    }
  }

  function handleDraftChange(val: string) {
    setDraftText(val);
    if (!currentUser || !activePeerId) return;
    const chatDoc = chatDocByPeerId.get(activePeerId);
    if (!chatDoc) return;

    const isTypingNow = val.length > 0;
    if (lastTypingSentRef.current !== isTypingNow) {
      lastTypingSentRef.current = isTypingNow;
      void setChatTyping(chatDoc, currentUser.id, isTypingNow);
    }

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    if (isTypingNow) {
      typingTimeoutRef.current = setTimeout(() => {
        if (lastTypingSentRef.current) {
          lastTypingSentRef.current = false;
          void setChatTyping(chatDoc, currentUser.id, false);
        }
      }, 2000);
    }
  }

  function handleComposerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendTextMessage();
    }
  }

  // --- Unlimited-Size File/Video Upload (Express Chunked Streaming + Local Vault, NO Firebase Storage) ---

  async function sendFiles(fileList: FileList | File[]) {
    if (!currentUser || (!activePeerId && !activeGroupId)) return;
    const targetPeerId = activePeerId;
    const targetGroupId = activeGroupId;
    const uploadTargetKey = targetGroupId || targetPeerId || '';
    const replySnapshot = replyingTo;
    const filesArray = Array.from(fileList);

    for (const file of filesArray) {
      const localId = `file-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const mimeType = file.type || 'application/octet-stream';
      const controller = new AbortController();
      uploadControllersRef.current.set(localId, controller);

      if (file.size <= 350 * 1024 * 1024) {
        void saveFileToNexChatVault(file, file.name, mimeType, localId);
      }

      if (targetPeerId && offlineP2PManager.isPeerConnected(targetPeerId) && !isOnline) {
        const p2pMsg: ChatMessage = {
          id: `p2p-msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          senderId: currentUser.id,
          receiverId: targetPeerId,
          type: 'file',
          content: '',
          fileId: localId,
          fileName: file.name,
          fileSize: file.size,
          fileMime: mimeType,
          fileTicket: 'offline',
          voiceDuration: null,
          replyToId: replySnapshot?.id || null,
          replyTo: null,
          status: 'delivered',
          deletedForEveryone: false,
          starred: false,
          reactions: {},
          createdAt: Date.now(),
        };
        const sent = await offlineP2PManager.sendBlobToPeer(
          targetPeerId,
          p2pMsg,
          file,
          file.name,
          mimeType
        );
        if (sent) {
          setMessagesByPeer((prev) => ({
            ...prev,
            [targetPeerId]: [...(prev[targetPeerId] || []), p2pMsg],
          }));
          setReplyingTo(null);
          uploadControllersRef.current.delete(localId);
          continue;
        }
      }

      setUploads((prev) => [
        ...prev,
        {
          localId,
          receiverId: uploadTargetKey,
          fileName: file.name,
          fileSize: file.size,
          mimeType,
          uploadedBytes: 0,
          percent: 0,
          status: 'uploading',
        },
      ]);

      try {
        const result = await uploadFileInChunks(
          file,
          file.name,
          mimeType,
          undefined,
          (uploadedBytes, totalBytes) => {
            const pct = totalBytes === 0 ? 100 : Math.round((uploadedBytes / totalBytes) * 100);
            setUploads((prev) =>
              prev.map((u) =>
                u.localId === localId ? { ...u, uploadedBytes, percent: pct } : u
              )
            );
          },
          controller.signal
        );

        if (file.size <= 350 * 1024 * 1024) {
          void saveFileToNexChatVault(file, result.originalName, result.mimeType, result.fileId);
        }

        if (targetGroupId) {
          await sendGroupMessageDoc({
            groupId: targetGroupId,
            sender: currentUser,
            type: 'file',
            content: '',
            fileId: result.fileId,
            fileName: result.originalName,
            fileSize: result.totalSize,
            fileMime: result.mimeType,
            fileTicket: result.ticket,
            replyTo: replySnapshot,
          });
        } else if (targetPeerId) {
          await sendMessageDoc({
            senderId: currentUser.id,
            receiverId: targetPeerId,
            type: 'file',
            content: '',
            fileId: result.fileId,
            fileName: result.originalName,
            fileSize: result.totalSize,
            fileMime: result.mimeType,
            fileTicket: result.ticket,
            replyTo: replySnapshot,
          });
        }

        setReplyingTo(null);
        setUploads((prev) => prev.filter((u) => u.localId !== localId));
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          setUploads((prev) => prev.filter((u) => u.localId !== localId));
        } else {
          setUploads((prev) =>
            prev.map((u) =>
              u.localId === localId
                ? {
                    ...u,
                    status: 'error',
                    errorMessage: err instanceof Error ? err.message : 'Upload failed',
                  }
                : u
            )
          );
        }
      } finally {
        uploadControllersRef.current.delete(localId);
      }
    }
  }

  function handleFileInputChange(e: ChangeEvent<HTMLInputElement>) {
    if (e.target.files && e.target.files.length > 0) {
      void sendFiles(e.target.files);
      e.target.value = '';
    }
  }

  function cancelUpload(localId: string) {
    uploadControllersRef.current.get(localId)?.abort();
    setUploads((prev) => prev.filter((u) => u.localId !== localId));
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDraggingFile(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0 && (activePeerId || activeGroupId)) {
      void sendFiles(e.dataTransfer.files);
    }
  }

  // --- Voice Recording ---

  useEffect(() => {
    if (!isRecordingVoice) {
      setRecordingSeconds(0);
      return;
    }
    const id = setInterval(() => {
      setRecordingSeconds(Math.floor((Date.now() - recordingStartRef.current) / 1000));
    }, 250);
    return () => clearInterval(id);
  }, [isRecordingVoice]);

  async function startVoiceRecording() {
    if (!currentUser || (!activePeerId && !activeGroupId)) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
      const recorder = new MediaRecorder(stream, { mimeType });
      voiceChunksRef.current = [];
      recordingCancelledRef.current = false;
      recordingStartRef.current = Date.now();
      const targetPeer = activePeerId;
      const targetGroup = activeGroupId;

      recorder.ondataavailable = (evt) => {
        if (evt.data.size > 0) voiceChunksRef.current.push(evt.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setIsRecordingVoice(false);
        if (recordingCancelledRef.current || voiceChunksRef.current.length === 0) return;

        const durationSec = Math.max(1, (Date.now() - recordingStartRef.current) / 1000);
        const blob = new Blob(voiceChunksRef.current, { type: mimeType });
        const ext = mimeType.includes('webm') ? 'webm' : 'ogg';
        const voiceName = `voice_${Date.now()}.${ext}`;

        try {
          const uploaded = await uploadFileInChunks(blob, voiceName, mimeType);
          void saveFileToNexChatVault(blob, voiceName, mimeType, uploaded.fileId, true);
          if (targetGroup) {
            await sendGroupMessageDoc({
              groupId: targetGroup,
              sender: currentUser,
              type: 'voice',
              content: '',
              fileId: uploaded.fileId,
              fileName: voiceName,
              fileSize: blob.size,
              fileMime: mimeType,
              fileTicket: uploaded.ticket,
              voiceDuration: durationSec,
            });
          } else if (targetPeer) {
            await sendMessageDoc({
              senderId: currentUser.id,
              receiverId: targetPeer,
              type: 'voice',
              content: '',
              fileId: uploaded.fileId,
              fileName: voiceName,
              fileSize: blob.size,
              fileMime: mimeType,
              fileTicket: uploaded.ticket,
              voiceDuration: durationSec,
            });
          }
        } catch {
          showToast('Could not upload voice message. Check your connection.');
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingVoice(true);
    } catch {
      showToast('Microphone permission is required to record voice notes.');
    }
  }

  function stopAndSendVoice() {
    recordingCancelledRef.current = false;
    mediaRecorderRef.current?.stop();
  }

  function cancelVoiceRecording() {
    recordingCancelledRef.current = true;
    mediaRecorderRef.current?.stop();
  }

  // --- Message Actions ---

  async function handleReact(msgId: string, emoji: string) {
    if (!currentUser) return;
    const targetMsg = activeMessages.find((m) => m.id === msgId);
    if (!targetMsg) return;
    try {
      if (activeGroupId) {
        await reactToGroupMessageDoc(activeGroupId, targetMsg, currentUser.id, emoji);
      } else if (activePeerId) {
        await reactToMessageDoc(
          getChatId(currentUser.id, activePeerId),
          targetMsg,
          currentUser.id,
          emoji
        );
      }
    } catch {
      // Non-fatal
    }
  }

  async function handleToggleStar(msgId: string) {
    if (!currentUser) return;
    try {
      if (activeGroupId) {
        const raw = (rawGroupMessagesRef.current[activeGroupId] || []).find((m) => m.id === msgId);
        await toggleStarGroupMessageDoc(
          activeGroupId,
          raw?.starredBy || [],
          msgId,
          currentUser.id
        );
      } else if (activePeerId) {
        const raw = (rawMessagesRef.current[activePeerId] || []).find((m) => m.id === msgId);
        await toggleStarMessageDoc(
          getChatId(currentUser.id, activePeerId),
          raw?.starredBy || [],
          msgId,
          currentUser.id
        );
      }
    } catch {
      // Non-fatal
    }
  }

  async function handleDeleteMessage(msgId: string, scope: 'me' | 'everyone') {
    if (!currentUser) return;
    const msg = activeMessages.find((m) => m.id === msgId);
    if (!msg) return;
    try {
      if (activeGroupId) {
        const raw = (rawGroupMessagesRef.current[activeGroupId] || []).find((m) => m.id === msgId);
        await deleteGroupMessageDoc(
          activeGroup || undefined,
          activeGroupId,
          raw?.deletedBy || [],
          msg,
          currentUser.id,
          scope
        );
      } else if (activePeerId) {
        const raw = (rawMessagesRef.current[activePeerId] || []).find((m) => m.id === msgId);
        await deleteMessageDoc(
          chatDocByPeerId.get(activePeerId),
          getChatId(currentUser.id, activePeerId),
          raw?.deletedBy || [],
          msg,
          currentUser.id,
          scope
        );
      }
    } catch {
      showToast('Could not delete message.');
    }
  }

  // --- WebRTC Audio & Video Calls via Firestore Signaling ---

  function attachRemoteIceSubscription(callId: string, myUserId: string) {
    if (callCandUnsubRef.current) {
      callCandUnsubRef.current();
    }
    callCandUnsubRef.current = subscribeToCallCandidates(callId, (candDoc) => {
      if (candDoc.senderId === myUserId || seenCandIdsRef.current.has(candDoc.id)) return;
      seenCandIdsRef.current.add(candDoc.id);
      const candidateInit: RTCIceCandidateInit = {
        candidate: candDoc.candidate,
        sdpMid: candDoc.sdpMid || null,
        sdpMLineIndex: candDoc.sdpMLineIndex,
      };
      if (pcRef.current && pcRef.current.remoteDescription) {
        void pcRef.current.addIceCandidate(new RTCIceCandidate(candidateInit));
      } else {
        pendingIceRef.current.push(candidateInit);
      }
    });
  }

  async function startCall(mode: 'audio' | 'video') {
    if (!currentUser || !activeThread) return;
    if (!navigator.onLine) {
      showToast('Internet or Wi-Fi connection required to place a call.');
      return;
    }

    const peer = activeThread.peer;
    const callId = `call-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    remoteAnswerAppliedRef.current = false;

    setActiveCall({
      callId,
      peer,
      mode,
      direction: 'outgoing',
      status: 'ringing',
      startedAt: null,
    });

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: mode === 'video',
      });
      setLocalStream(stream);

      const pc = new RTCPeerConnection(ICE_SERVERS);
      pcRef.current = pc;

      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      const remote = new MediaStream();
      setRemoteStream(remote);
      pc.ontrack = (evt) => {
        if (evt.streams[0]) {
          evt.streams[0].getTracks().forEach((t) => remote.addTrack(t));
        } else if (evt.track) {
          remote.addTrack(evt.track);
        }
      };

      pc.onicecandidate = (evt) => {
        if (evt.candidate) {
          void addCallCandidateDoc(callId, currentUser.id, evt.candidate.toJSON());
        }
      };

      attachRemoteIceSubscription(callId, currentUser.id);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      await createCallOfferDoc({
        callId,
        caller: currentUser,
        calleeId: peer.id,
        mode,
        offerSdp: JSON.stringify(offer),
      });

      void sendMessageDoc({
        senderId: currentUser.id,
        receiverId: peer.id,
        type: 'call',
        content: `${mode === 'video' ? 'Video' : 'Voice'} call started`,
      });
    } catch {
      setCallMediaError('Could not access microphone/camera. Please allow device permissions.');
    }
  }

  async function acceptIncomingCall() {
    const incoming = incomingCallDocRef.current;
    if (!currentUser || !incoming) return;

    setActiveCall((prev) => (prev ? { ...prev, status: 'connecting' } : null));
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: incoming.mode === 'video',
      });
      setLocalStream(stream);

      const pc = new RTCPeerConnection(ICE_SERVERS);
      pcRef.current = pc;
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      const remote = new MediaStream();
      setRemoteStream(remote);
      pc.ontrack = (evt) => {
        if (evt.streams[0]) {
          evt.streams[0].getTracks().forEach((t) => remote.addTrack(t));
        } else if (evt.track) {
          remote.addTrack(evt.track);
        }
      };

      pc.onicecandidate = (evt) => {
        if (evt.candidate) {
          void addCallCandidateDoc(incoming.id, currentUser.id, evt.candidate.toJSON());
        }
      };

      attachRemoteIceSubscription(incoming.id, currentUser.id);

      const offerInit = JSON.parse(incoming.offerSdp) as RTCSessionDescriptionInit;
      await pc.setRemoteDescription(new RTCSessionDescription(offerInit));
      for (const cand of pendingIceRef.current) {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      }
      pendingIceRef.current = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      await answerCallOfferDoc(incoming.id, JSON.stringify(answer));

      setActiveCall((prev) =>
        prev ? { ...prev, status: 'connected', startedAt: Date.now() } : null
      );
    } catch {
      setCallMediaError('Could not access microphone/camera.');
    }
  }

  function declineIncomingCall() {
    if (activeCall) {
      void updateCallTerminalStatus(activeCall.callId, 'rejected');
    }
    cleanupCall();
  }

  function endActiveCall() {
    if (activeCall) {
      void updateCallTerminalStatus(activeCall.callId, 'ended');
    }
    cleanupCall();
  }

  // --- Boot Splash -> Persistent Auto-Login Gate -> Main Menu ---

  const handleSplashReady = useCallback(() => {
    setIsBooting(false);
  }, []);

  if (isBooting) {
    return <SplashScreen authReady={authReady} onReady={handleSplashReady} />;
  }

  if (!currentUser) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  // --- Filtered Threads, Groups & Starred ---

  const filteredThreads = threads.filter((t) => {
    if (chatFilter === 'groups') return false;
    if (chatFilter === 'unread' && t.unreadCount === 0) return false;
    if (chatFilter === 'contacts' && !t.isContact) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const displayName = (t.nickname || t.peer.name).toLowerCase();
    return displayName.includes(q) || t.peer.uid.toLowerCase().includes(q);
  });

  const filteredGroups = groups.filter((g) => {
    if (chatFilter === 'unread' || chatFilter === 'contacts') return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return g.name.toLowerCase().includes(q) || g.description.toLowerCase().includes(q);
  });

  type CombinedListItem =
    | { kind: 'thread'; sortTime: number; thread: ChatThread }
    | { kind: 'group'; sortTime: number; group: GroupInfo };

  const combinedSidebarItems: CombinedListItem[] = [
    ...filteredThreads.map((t) => ({
      kind: 'thread' as const,
      sortTime: t.lastMessage?.createdAt || 0,
      thread: t,
    })),
    ...filteredGroups.map((g) => ({
      kind: 'group' as const,
      sortTime: g.lastMessageAtMs || 0,
      group: g,
    })),
  ].sort((a, b) => b.sortTime - a.sortTime);

  const starredMessages = [
    ...Object.entries(messagesByPeer).flatMap(([peerId, list]) => {
      const peerName =
        threads.find((t) => t.peer.id === peerId)?.nickname ||
        threads.find((t) => t.peer.id === peerId)?.peer.name ||
        'Contact';
      return list
        .filter((m) => m.starred && !m.deletedForEveryone)
        .map((m) => ({ ...m, peerId, groupId: undefined as string | undefined, targetName: peerName }));
    }),
    ...Object.entries(groupMessagesById).flatMap(([groupId, list]) => {
      const groupName = groups.find((g) => g.id === groupId)?.name || 'Group';
      return list
        .filter((m) => m.starred && !m.deletedForEveryone)
        .map((m) => ({ ...m, peerId: undefined as string | undefined, groupId, targetName: groupName }));
    }),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const displayedMessages = chatSearchQuery.trim()
    ? activeMessages.filter(
        (m) =>
          m.content.toLowerCase().includes(chatSearchQuery.trim().toLowerCase()) ||
          (m.fileName || '').toLowerCase().includes(chatSearchQuery.trim().toLowerCase())
      )
    : activeMessages;

  const sharedFiles = activeMessages.filter(
    (m) => m.type === 'file' && !m.deletedForEveryone && Boolean(m.fileId)
  );

  const activeUploadTargetId = activeGroupId || activePeerId;
  const activeUploads = uploads.filter((u) => u.receiverId === activeUploadTargetId);
  const contactPeerIds = threads.map((t) => t.peer.id);

  function copyOwnUid() {
    if (!currentUser) return;
    void navigator.clipboard.writeText(currentUser.uid);
    setCopiedOwnUid(true);
    setTimeout(() => setCopiedOwnUid(false), 1800);
  }

  async function removeContact(contactId: string) {
    if (!currentUser) return;
    await removeOfflineContact(currentUser.id, contactId);
    try {
      await removeContactDoc(currentUser.id, contactId);
    } catch {
      showToast('Could not remove contact right now.');
    }
  }

  return (
    <div className="h-dvh w-screen overflow-hidden bg-[#F0F2F5] dark:bg-[#0B141A] flex flex-col md:flex-row">
      {/* Desktop Left Navigation Rail */}
      <aside className="hidden md:flex w-16 shrink-0 flex-col items-center justify-between py-4 bg-[#F0F2F5] dark:bg-[#202C33] border-r border-black/8 dark:border-white/8">
        <div className="flex flex-col items-center gap-2">
          <div
            title="NexChat"
            className="w-10 h-10 rounded-xl bg-[#008069] text-white flex items-center justify-center mb-2 shadow-xs"
          >
            <MessageSquare className="w-5 h-5" />
          </div>

          <button
            type="button"
            onClick={() => setSidebarTab('chats')}
            title="Chats"
            aria-label="Chats"
            className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              sidebarTab === 'chats'
                ? 'bg-[#008069]/15 dark:bg-[#00A884]/20 text-[#008069] dark:text-[#00A884]'
                : 'text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5'
            }`}
          >
            <MessageSquare className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setSidebarTab('status')}
            title="Status"
            aria-label="Status"
            className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              sidebarTab === 'status'
                ? 'bg-[#008069]/15 dark:bg-[#00A884]/20 text-[#008069] dark:text-[#00A884]'
                : 'text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5'
            }`}
          >
            <CircleDot className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setSidebarTab('starred')}
            title="Starred Messages"
            aria-label="Starred Messages"
            className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
              sidebarTab === 'starred'
                ? 'bg-[#008069]/15 dark:bg-[#00A884]/20 text-[#008069] dark:text-[#00A884]'
                : 'text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5'
            }`}
          >
            <Star className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => setShowOfflineDirect(true)}
            title="Nearby Direct P2P Transfer"
            aria-label="Nearby Direct P2P Transfer"
            className="relative w-11 h-11 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
          >
            <Radio className="w-5 h-5" />
            {p2pPeers.some((p) => p.status === 'connected') && (
              <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#00A884]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowStorageVault(true)}
            title="NexChat Folder & Saved Files"
            aria-label="NexChat Folder and Saved Files"
            className="w-11 h-11 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
          >
            <HardDrive className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setShowAddContact(true)}
            title="Add Contact by UID"
            aria-label="Add Contact by UID"
            className="w-11 h-11 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
          >
            <UserPlus className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            aria-label="Toggle theme"
            className="w-11 h-11 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
          >
            {darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>

          <button
            type="button"
            onClick={() => setShowSettings(true)}
            title="Profile & Settings"
            aria-label="Profile and Settings"
            className="mt-1 rounded-full cursor-pointer hover:ring-2 hover:ring-[#00A884] transition-all"
          >
            <Avatar
              name={currentUser.name}
              uid={currentUser.uid}
              avatarUrl={currentUser.avatarUrl}
              online={isOnline}
              showOnlineDot
              size="sm"
            />
          </button>
        </div>
      </aside>

      {/* Left Sidebar Panel (Chats / Status / Starred) */}
      <section
        className={`${
          activePeerId || activeGroupId ? 'hidden md:flex' : 'flex'
        } w-full md:w-[360px] lg:w-[390px] shrink-0 flex-col bg-white dark:bg-[#111B21] border-r border-black/8 dark:border-white/8 flex-1 md:flex-none min-h-0 h-full overflow-hidden`}
      >
        {/* Sidebar Header */}
        <header className="px-4 py-3 flex items-center justify-between gap-2 border-b border-black/6 dark:border-white/8 shrink-0">
          <div className="min-w-0">
            <h1 className="text-lg font-bold tracking-tight text-[#111B21] dark:text-[#E9EDEF] truncate">
              {sidebarTab === 'chats'
                ? 'Chats'
                : sidebarTab === 'status'
                  ? 'Status & Channels'
                  : 'Starred'}
            </h1>
            <div className="flex items-center gap-1.5 text-[11px] text-[#667781] dark:text-[#8696A0]">
              <span className="font-mono font-semibold text-[#008069] dark:text-[#00A884]">
                {currentUser.uid}
              </span>
              <button
                type="button"
                onClick={copyOwnUid}
                title="Copy your UID"
                className="inline-flex items-center gap-1 hover:text-[#111B21] dark:hover:text-[#E9EDEF] cursor-pointer"
              >
                {copiedOwnUid ? (
                  <Check className="w-3 h-3 text-[#00A884]" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setShowOfflineDirect(true)}
              aria-label="Nearby Direct P2P"
              title="Nearby Direct P2P"
              className="relative w-9 h-9 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <Radio className="w-4 h-4" />
              {p2pPeers.some((p) => p.status === 'connected') && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#00A884]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowStorageVault(true)}
              aria-label="NexChat Folder and Saved Files"
              title="NexChat Folder (Media, Videos, Data, Obb)"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <HardDrive className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowCreateGroup(true)}
              title="New Group"
              aria-label="Create New Group"
              className="h-9 px-2.5 rounded-xl bg-[#008069]/12 dark:bg-[#00A884]/15 text-[#008069] dark:text-[#00A884] text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap hover:bg-[#008069]/20"
            >
              <Users className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Group</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddContact(true)}
              className="h-9 px-2.5 rounded-xl bg-[#008069] hover:bg-[#016B57] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Add</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              aria-label="Profile and Settings"
              title="Profile & Settings"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <UserCog className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Connection Banner */}
        {!isOnline && (
          <div className="px-4 py-2 bg-amber-500/12 dark:bg-amber-400/12 border-b border-amber-500/20 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300 shrink-0">
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate font-medium">
              Waiting for Wi-Fi or mobile internet — cached chats stay available
            </span>
          </div>
        )}

        {sidebarTab === 'chats' && (
          <>
            {/* Search & Filter Bar */}
            <div className="p-3 space-y-2.5 border-b border-black/6 dark:border-white/8 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-[#667781] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search chats, groups, or UID..."
                  className="w-full h-10 pl-10 pr-3 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] placeholder:text-[#667781] focus:outline-none focus:ring-2 focus:ring-[#00A884]/40"
                />
              </div>

              <div className="grid grid-cols-4 gap-1 p-1 bg-[#F0F2F5] dark:bg-[#202C33] rounded-xl">
                {(['all', 'unread', 'groups', 'contacts'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setChatFilter(tab)}
                    className={`py-1.5 text-xs font-semibold rounded-lg capitalize transition-colors cursor-pointer ${
                      chatFilter === tab
                        ? 'bg-white dark:bg-[#111B21] text-[#111B21] dark:text-[#E9EDEF] shadow-xs'
                        : 'text-[#667781] dark:text-[#8696A0] hover:text-[#111B21] dark:hover:text-[#E9EDEF]'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            {/* Thread & Group List */}
            <div className="flex-1 min-h-0 overflow-y-auto touch-pan-y overscroll-y-contain divide-y divide-black/5 dark:divide-white/5">
              {combinedSidebarItems.length === 0 ? (
                <div className="p-8 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-[#008069]/10 dark:bg-[#00A884]/15 text-[#008069] dark:text-[#00A884] flex items-center justify-center mx-auto">
                    <Users className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                    {chatFilter === 'groups'
                      ? 'No groups yet'
                      : threads.length === 0 && groups.length === 0
                        ? 'No contacts, groups, or chats yet'
                        : 'No matching conversations'}
                  </p>
                  <p className="text-xs text-[#667781] dark:text-[#8696A0] max-w-xs mx-auto leading-relaxed">
                    {chatFilter === 'groups'
                      ? 'Create a group to chat and share unlimited files with friends together.'
                      : (
                        <>
                          Tap <strong>Add Contact</strong> and enter someone&apos;s UID (like{' '}
                          <span className="font-mono">{currentUser.uid}</span>) or create a group.
                        </>
                      )}
                  </p>
                  <div className="flex items-center justify-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setShowCreateGroup(true)}
                      className="h-10 px-4 rounded-xl bg-[#008069]/12 dark:bg-[#00A884]/15 text-[#008069] dark:text-[#00A884] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Users className="w-4 h-4" />
                      <span>New Group</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddContact(true)}
                      className="h-10 px-4 rounded-xl bg-[#008069] hover:bg-[#016B57] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>Add Contact by UID</span>
                    </button>
                  </div>
                </div>
              ) : (
                combinedSidebarItems.map((item) => {
                  if (item.kind === 'group') {
                    const g = item.group;
                    const isActive = g.id === activeGroupId;
                    const preview =
                      g.lastMessageType === 'none'
                        ? `${g.memberCount} member${g.memberCount === 1 ? '' : 's'}`
                        : g.lastMessageType === 'file'
                          ? `${g.lastMessageSenderName}: File: ${g.lastMessageFileName}`
                          : g.lastMessageType === 'voice'
                            ? `${g.lastMessageSenderName}: Voice note`
                            : `${g.lastMessageSenderName}: ${g.lastMessageContent}`;

                    return (
                      <button
                        key={`grp-${g.id}`}
                        type="button"
                        onClick={() => selectGroup(g.id)}
                        className={`w-full px-4 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer min-h-[68px] ${
                          isActive
                            ? 'bg-[#F0F2F5] dark:bg-[#2A3942]'
                            : 'hover:bg-[#F8F9FA] dark:hover:bg-[#202C33]/70'
                        }`}
                      >
                        <div className="w-11 h-11 rounded-full bg-[#008069] text-white flex items-center justify-center shrink-0">
                          <Users className="w-5 h-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                              {g.name}
                            </p>
                            {g.lastMessageAtMs > 0 && (
                              <span className="text-[11px] font-mono text-[#667781] dark:text-[#8696A0] shrink-0">
                                {formatChatListTime(g.lastMessageAtMs)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate flex-1">
                              {preview}
                            </p>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 text-[#54656F] dark:text-[#8696A0] shrink-0">
                              {g.memberCount}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  }

                  const thread = item.thread;
                  const isActive = thread.peer.id === activePeerId;
                  const isTyping = Boolean(typingPeers[thread.peer.id]);
                  const last = thread.lastMessage;
                  const displayName = thread.nickname || thread.peer.name;

                  return (
                    <button
                      key={thread.peer.id}
                      type="button"
                      onClick={() => selectPeer(thread.peer.id)}
                      className={`w-full px-4 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer min-h-[68px] ${
                        isActive
                          ? 'bg-[#F0F2F5] dark:bg-[#2A3942]'
                          : 'hover:bg-[#F8F9FA] dark:hover:bg-[#202C33]/70'
                      }`}
                    >
                      <Avatar
                        name={displayName}
                        uid={thread.peer.uid}
                        avatarUrl={thread.peer.avatarUrl}
                        online={thread.peer.online}
                        showOnlineDot
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                            {displayName}
                          </p>
                          {last && (
                            <span
                              className={`text-[11px] font-mono shrink-0 ${
                                thread.unreadCount > 0
                                  ? 'text-[#008069] dark:text-[#00A884] font-semibold'
                                  : 'text-[#667781] dark:text-[#8696A0]'
                              }`}
                            >
                              {formatChatListTime(last.createdAt)}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <div className="flex items-center gap-1 min-w-0 flex-1">
                            {!isTyping && last && last.senderId === currentUser.id && !last.deletedForEveryone && (
                              <span className="shrink-0">
                                {last.status === 'queued' ? (
                                  <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                                ) : last.status === 'read' ? (
                                  <CheckCheck className="w-3.5 h-3.5 text-[#0284C7] dark:text-[#53BDEB]" />
                                ) : last.status === 'delivered' ? (
                                  <CheckCheck className="w-3.5 h-3.5 text-[#667781]" />
                                ) : (
                                  <Check className="w-3.5 h-3.5 text-[#667781]" />
                                )}
                              </span>
                            )}
                            <p
                              className={`text-xs truncate ${
                                isTyping
                                  ? 'text-[#008069] dark:text-[#00A884] font-semibold'
                                  : 'text-[#667781] dark:text-[#8696A0]'
                              }`}
                            >
                              {isTyping
                                ? 'typing...'
                                : !last
                                  ? `UID: ${thread.peer.uid}`
                                  : last.deletedForEveryone
                                    ? 'This message was deleted'
                                    : last.type === 'file'
                                      ? `File: ${last.fileName}`
                                      : last.type === 'voice'
                                        ? `Voice message (${formatDuration(last.voiceDuration)})`
                                        : last.content}
                            </p>
                          </div>

                          {thread.unreadCount > 0 && (
                            <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#00A884] text-white text-[11px] font-mono font-bold flex items-center justify-center shrink-0">
                              {thread.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </>
        )}

        {sidebarTab === 'status' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <StatusView
              currentUser={currentUser}
              peerIds={contactPeerIds}
              statuses={statuses}
              channels={channels}
            />
          </div>
        )}

        {sidebarTab === 'starred' && (
          <div className="flex-1 min-h-0 overflow-y-auto touch-pan-y overscroll-y-contain p-4 space-y-2.5">
            {starredMessages.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <Star className="w-8 h-8 text-[#667781] mx-auto" />
                <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                  No starred messages
                </p>
                <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                  Star important messages in any chat to keep them handy here.
                </p>
              </div>
            ) : (
              starredMessages.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.groupId) {
                      selectGroup(item.groupId);
                    } else if (item.peerId) {
                      selectPeer(item.peerId);
                    }
                    setSidebarTab('chats');
                  }}
                  className="w-full p-3 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] hover:bg-black/8 dark:hover:bg-white/10 text-left space-y-1 cursor-pointer"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#008069] dark:text-[#00A884]">
                      {item.targetName}
                    </span>
                    <span className="font-mono text-[#667781]">
                      {formatChatListTime(item.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-[#111B21] dark:text-[#E9EDEF] line-clamp-2">
                    {item.fileName ? `File: ${item.fileName}` : item.content || 'Voice message'}
                  </p>
                </button>
              ))
            )}
          </div>
        )}

        {/* Mobile Bottom Tab Bar */}
        <nav className="md:hidden shrink-0 h-14 bg-white/95 dark:bg-[#111B21]/95 backdrop-blur-md border-t border-black/8 dark:border-white/10 grid grid-cols-4 items-center">
          <button
            type="button"
            onClick={() => setSidebarTab('chats')}
            className={`flex flex-col items-center justify-center h-full ${
              sidebarTab === 'chats' ? 'text-[#008069] dark:text-[#00A884]' : 'text-[#667781]'
            }`}
          >
            <MessageSquare className="w-5 h-5" />
            <span className="text-[10px] font-semibold mt-0.5">Chats</span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarTab('status')}
            className={`flex flex-col items-center justify-center h-full ${
              sidebarTab === 'status' ? 'text-[#008069] dark:text-[#00A884]' : 'text-[#667781]'
            }`}
          >
            <CircleDot className="w-5 h-5" />
            <span className="text-[10px] font-semibold mt-0.5">Status</span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarTab('starred')}
            className={`flex flex-col items-center justify-center h-full ${
              sidebarTab === 'starred' ? 'text-[#008069] dark:text-[#00A884]' : 'text-[#667781]'
            }`}
          >
            <Star className="w-5 h-5" />
            <span className="text-[10px] font-semibold mt-0.5">Starred</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="flex flex-col items-center justify-center h-full text-[#667781]"
          >
            <UserCog className="w-5 h-5" />
            <span className="text-[10px] font-semibold mt-0.5">Profile</span>
          </button>
        </nav>
      </section>

      {/* Main Active Conversation Area */}
      <main
        onDragOver={(e) => {
          e.preventDefault();
          if (activeThread || activeGroup) setIsDraggingFile(true);
        }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={handleDrop}
        className={`${
          activePeerId || activeGroupId ? 'flex' : 'hidden md:flex'
        } flex-1 min-h-0 flex-col h-full relative overflow-hidden`}
      >
        {!activeThread && !activeGroup ? (
          /* Welcome Empty Chat Screen */
          <div className="flex-1 min-h-0 overflow-y-auto touch-pan-y overscroll-y-contain bg-[#F8F9FA] dark:bg-[#222E35]">
            <div className="min-h-full flex flex-col items-center justify-center p-8 text-center">
              <div className="max-w-md w-full space-y-6">
                <div className="rounded-2xl overflow-hidden border border-black/8 dark:border-white/10 shadow-md aspect-video">
                  <img
                    src="/src/assets/images/welcome_chat_hero_1796455665435.jpg"
                    alt="Modern NexChat architectural glass backdrop"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="space-y-2">
                  <h2 className="text-2xl font-bold tracking-tight text-[#111B21] dark:text-[#E9EDEF]">
                    NexChat
                  </h2>
                  <p className="text-sm text-[#54656F] dark:text-[#8696A0] leading-relaxed">
                    Chat 1-on-1 or in Groups, create broadcast Channels in Status, place audio &amp;
                    video calls, and send files of any size with zero contact or message limits.
                  </p>
                </div>
                <div className="p-4 rounded-2xl bg-white dark:bg-[#111B21] border border-black/8 dark:border-white/10 flex items-center justify-between gap-3 flex-wrap">
                  <div className="text-left min-w-0">
                    <p className="text-xs text-[#667781] dark:text-[#8696A0]">Your Shareable UID</p>
                    <p className="text-sm font-mono font-bold text-[#008069] dark:text-[#00A884] truncate">
                      {currentUser.uid}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={copyOwnUid}
                      className="h-9 px-3 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF] flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedOwnUid ? (
                        <Check className="w-3.5 h-3.5 text-[#00A884]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedOwnUid ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCreateGroup(true)}
                      className="h-9 px-3 rounded-xl bg-[#008069]/12 dark:bg-[#00A884]/15 text-[#008069] dark:text-[#00A884] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>New Group</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddContact(true)}
                      className="h-9 px-3.5 rounded-xl bg-[#008069] hover:bg-[#016B57] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Add Contact</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Conversation Top Bar (1-on-1 or Group) */}
            <header className="px-3 sm:px-5 py-2.5 bg-[#F0F2F5] dark:bg-[#202C33] border-b border-black/8 dark:border-white/8 flex items-center justify-between gap-3 shrink-0 z-10">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => {
                    setActivePeerId(null);
                    setActiveGroupId(null);
                  }}
                  aria-label="Back to chats"
                  className="md:hidden w-10 h-10 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 shrink-0"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                {activeGroup ? (
                  <button
                    type="button"
                    onClick={() => setShowContactInfo((v) => !v)}
                    className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                  >
                    <div className="w-10 h-10 rounded-full bg-[#008069] text-white flex items-center justify-center shrink-0">
                      <Users className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm sm:text-base font-bold text-[#111B21] dark:text-[#E9EDEF] truncate">
                        {activeGroup.name}
                      </p>
                      <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate">
                        {activeGroup.memberCount} member{activeGroup.memberCount === 1 ? '' : 's'} · Tap for group info
                      </p>
                    </div>
                  </button>
                ) : activeThread ? (
                  <button
                    type="button"
                    onClick={() => setShowContactInfo((v) => !v)}
                    className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                  >
                    <Avatar
                      name={activeThread.nickname || activeThread.peer.name}
                      uid={activeThread.peer.uid}
                      avatarUrl={activeThread.peer.avatarUrl}
                      online={activeThread.peer.online}
                      showOnlineDot
                      size="md"
                    />
                    <div className="min-w-0">
                      <p className="text-sm sm:text-base font-bold text-[#111B21] dark:text-[#E9EDEF] truncate">
                        {activeThread.nickname || activeThread.peer.name}
                      </p>
                      <p
                        className={`text-xs truncate ${
                          typingPeers[activeThread.peer.id]
                            ? 'text-[#008069] dark:text-[#00A884] font-semibold'
                            : 'text-[#667781] dark:text-[#8696A0]'
                        }`}
                      >
                        {typingPeers[activeThread.peer.id]
                          ? 'typing...'
                          : formatLastSeen(activeThread.peer.lastSeen, activeThread.peer.online)}
                      </p>
                    </div>
                  </button>
                ) : null}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {activeThread && (
                  <>
                    <button
                      type="button"
                      onClick={() => void startCall('audio')}
                      title="Voice Call"
                      aria-label="Voice Call"
                      className="w-10 h-10 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                    >
                      <Phone className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void startCall('video')}
                      title="Video Call"
                      aria-label="Video Call"
                      className="w-10 h-10 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                    >
                      <Video className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setChatSearchOpen((v) => !v);
                    setChatSearchQuery('');
                  }}
                  title="Search in Chat"
                  aria-label="Search in Chat"
                  className="w-10 h-10 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowContactInfo((v) => !v)}
                  title={activeGroup ? 'Group Info' : 'Contact Info'}
                  aria-label={activeGroup ? 'Group Info' : 'Contact Info'}
                  className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                    showContactInfo
                      ? 'bg-[#008069]/15 text-[#008069] dark:text-[#00A884]'
                      : 'text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <Info className="w-4 h-4" />
                </button>
              </div>
            </header>

            {!isOnline && (
              <div className="md:hidden px-4 py-1.5 bg-amber-500/12 dark:bg-amber-400/12 border-b border-amber-500/20 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300 shrink-0">
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate font-medium">
                  Offline — messages queue until Wi-Fi or mobile internet returns
                </span>
              </div>
            )}

            {/* Optional In-Chat Search Bar */}
            {chatSearchOpen && (
              <div className="px-4 py-2 bg-white dark:bg-[#111B21] border-b border-black/8 dark:border-white/8 flex items-center gap-2 shrink-0">
                <Search className="w-4 h-4 text-[#667781]" />
                <input
                  type="text"
                  autoFocus
                  value={chatSearchQuery}
                  onChange={(e) => setChatSearchQuery(e.target.value)}
                  placeholder="Search messages or filenames..."
                  className="flex-1 h-8 bg-transparent text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setChatSearchOpen(false);
                    setChatSearchQuery('');
                  }}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[#667781] hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Chat Messages Canvas */}
            <div className="flex-1 min-h-0 overflow-y-auto touch-pan-y overscroll-y-contain chat-canvas-pattern px-3 sm:px-6 lg:px-10 py-4">
              {activeConversationKey && hasMoreByKey[activeConversationKey] && (
                <div className="flex justify-center mb-3">
                  <button
                    type="button"
                    disabled={loadingOlder}
                    onClick={() => void handleLoadOlderMessages()}
                    className="px-4 py-1.5 rounded-xl bg-white/90 dark:bg-[#182229] border border-black/10 dark:border-white/10 text-xs font-semibold text-[#008069] dark:text-[#00A884] shadow-xs cursor-pointer"
                  >
                    {loadingOlder ? 'Loading older messages...' : 'Load older messages'}
                  </button>
                </div>
              )}

              {displayedMessages.length === 0 ? (
                <div className="h-full flex items-center justify-center">
                  <div className="max-w-sm text-center p-5 rounded-2xl bg-white/90 dark:bg-[#182229]/90 border border-black/5 dark:border-white/10 shadow-xs">
                    <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                      {activeGroup
                        ? `Welcome to ${activeGroup.name}`
                        : `Say hello to ${activeThread?.nickname || activeThread?.peer.name}`}
                    </p>
                    <p className="text-xs text-[#667781] dark:text-[#8696A0] mt-1">
                      Send text messages, voice notes, or any file of any MB or GB size.
                    </p>
                  </div>
                </div>
              ) : (
                displayedMessages.map((msg, idx) => {
                  const prevMsg = idx > 0 ? displayedMessages[idx - 1] : null;
                  const msgDay = new Date(msg.createdAt).toDateString();
                  const prevDay = prevMsg ? new Date(prevMsg.createdAt).toDateString() : null;
                  const showDayDivider = msgDay !== prevDay;

                  return (
                    <div key={msg.id}>
                      {showDayDivider && (
                        <div className="flex justify-center my-3">
                          <span className="px-3 py-1 rounded-lg bg-white/85 dark:bg-[#182229] text-[11px] font-medium text-[#54656F] dark:text-[#8696A0] shadow-xs border border-black/5 dark:border-white/5">
                            {formatChatListTime(msg.createdAt) === 'Yesterday'
                              ? 'Yesterday'
                              : new Date(msg.createdAt).toDateString() === new Date().toDateString()
                                ? 'Today'
                                : new Date(msg.createdAt).toLocaleDateString([], {
                                    month: 'short',
                                    day: 'numeric',
                                    year: 'numeric',
                                  })}
                          </span>
                        </div>
                      )}

                      <MessageBubble
                        message={msg}
                        isMine={msg.senderId === currentUser.id}
                        peerName={
                          activeGroup
                            ? msg.senderName || activeGroup.name
                            : activeThread?.nickname || activeThread?.peer.name || 'User'
                        }
                        myId={currentUser.id}
                        showSenderName={Boolean(activeGroup)}
                        onReply={(m) => setReplyingTo(m)}
                        onReact={(id, emoji) => void handleReact(id, emoji)}
                        onToggleStar={(id) => void handleToggleStar(id)}
                        onDelete={(id, scope) => void handleDeleteMessage(id, scope)}
                        onPreviewImage={(url, name) => setLightboxImage({ url, name })}
                        onJumpToMessage={(id) => {
                          document
                            .getElementById(`msg-${id}`)
                            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }}
                      />
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Active Chunked Upload Progress Bar(s) */}
            {activeUploads.length > 0 && (
              <div className="px-4 py-2.5 bg-white dark:bg-[#182229] border-t border-black/8 dark:border-white/10 space-y-2 shrink-0">
                {activeUploads.map((up) => (
                  <div key={up.localId} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileIcon className="w-3.5 h-3.5 text-[#008069] dark:text-[#00A884] shrink-0" />
                        <span className="font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                          {up.fileName}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] text-[#54656F] dark:text-[#8696A0]">
                        <span>
                          {formatFileSize(up.uploadedBytes)} / {formatFileSize(up.fileSize)} ({up.percent}%)
                        </span>
                        <button
                          type="button"
                          onClick={() => cancelUpload(up.localId)}
                          className="text-red-500 hover:underline cursor-pointer font-sans font-semibold"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                    <div className="h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          up.status === 'error' ? 'bg-red-500' : 'bg-[#00A884]'
                        }`}
                        style={{ width: `${up.percent}%` }}
                      />
                    </div>
                    {up.errorMessage && (
                      <p className="text-[11px] text-red-500">{up.errorMessage}</p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Reply Preview Strip */}
            {replyingTo && (
              <div className="px-4 py-2.5 bg-[#F0F2F5] dark:bg-[#202C33] border-t border-black/8 dark:border-white/10 flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0 flex-1 pl-2 py-0.5 rounded-lg bg-black/5 dark:bg-black/25 px-3">
                  <p className="text-xs font-bold text-[#008069] dark:text-[#00A884]">
                    Replying to{' '}
                    {replyingTo.senderId === currentUser.id
                      ? 'yourself'
                      : replyingTo.senderName || activeThread?.nickname || activeThread?.peer.name || 'User'}
                  </p>
                  <p className="text-xs text-[#54656F] dark:text-[#8696A0] truncate">
                    {replyingTo.fileName
                      ? `File: ${replyingTo.fileName}`
                      : replyingTo.type === 'voice'
                        ? 'Voice message'
                        : replyingTo.content}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[#667781] hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Message Composer Bar */}
            <footer className="relative px-3 sm:px-4 py-2.5 bg-[#F0F2F5] dark:bg-[#202C33] border-t border-black/8 dark:border-white/8 flex items-end gap-2 shrink-0">
              {showEmojiPicker && (
                <div className="absolute bottom-16 left-3 z-30 p-2.5 rounded-2xl bg-white dark:bg-[#233138] border border-black/10 dark:border-white/10 shadow-xl grid grid-cols-8 gap-1">
                  {EMOJI_GRID.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => setDraftText((t) => t + emoji)}
                      className="w-9 h-9 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-lg flex items-center justify-center cursor-pointer"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}

              {isRecordingVoice ? (
                <div className="flex-1 flex items-center justify-between gap-3 h-11 px-4 rounded-xl bg-white dark:bg-[#2A3942]">
                  <div className="flex items-center gap-2.5 text-red-600 dark:text-red-400">
                    <Mic className="w-4 h-4 animate-pulse" />
                    <span className="text-sm font-mono font-semibold">
                      Recording {formatDuration(recordingSeconds)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={cancelVoiceRecording}
                      className="h-8 px-3 rounded-lg text-xs font-semibold text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/10 flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </button>
                    <button
                      type="button"
                      onClick={stopAndSendVoice}
                      className="h-8 px-3 rounded-lg bg-[#008069] hover:bg-[#016B57] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Square className="w-3 h-3 fill-white" />
                      <span>Send Voice</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setShowEmojiPicker((v) => !v)}
                    aria-label="Emoji picker"
                    className="w-11 h-11 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 shrink-0 cursor-pointer"
                  >
                    <Smile className="w-5 h-5" />
                  </button>

                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    onChange={handleFileInputChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach any file (any name, any MB or GB size)"
                    aria-label="Attach any file"
                    className="w-11 h-11 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 shrink-0 cursor-pointer"
                  >
                    <Paperclip className="w-5 h-5" />
                  </button>

                  <textarea
                    rows={1}
                    value={draftText}
                    onChange={(e) => handleDraftChange(e.target.value)}
                    onKeyDown={handleComposerKeyDown}
                    placeholder="Type a message..."
                    className="flex-1 min-h-[44px] max-h-32 py-2.5 px-4 rounded-xl bg-white dark:bg-[#2A3942] text-sm text-[#111B21] dark:text-[#E9EDEF] placeholder:text-[#667781] focus:outline-none resize-none"
                  />

                  {draftText.trim().length > 0 ? (
                    <button
                      type="button"
                      onClick={() => void sendTextMessage()}
                      aria-label="Send message"
                      className="w-11 h-11 rounded-xl bg-[#008069] hover:bg-[#016B57] text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void startVoiceRecording()}
                      aria-label="Record voice note"
                      title="Record Voice Note"
                      className="w-11 h-11 rounded-xl bg-[#008069] hover:bg-[#016B57] text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                    >
                      <Mic className="w-5 h-5" />
                    </button>
                  )}
                </>
              )}
            </footer>
          </>
        )}

        {/* Drag-and-Drop Overlay */}
        {isDraggingFile && (
          <div className="absolute inset-0 z-40 bg-[#008069]/15 backdrop-blur-xs border-2 border-dashed border-[#00A884] flex items-center justify-center p-6 pointer-events-none">
            <div className="bg-white dark:bg-[#111B21] rounded-2xl p-6 shadow-2xl text-center max-w-sm">
              <Paperclip className="w-10 h-10 text-[#008069] dark:text-[#00A884] mx-auto mb-2" />
              <p className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF]">
                Drop files to send
              </p>
              <p className="text-xs text-[#667781] dark:text-[#8696A0] mt-1">
                Any file type, exact filename, MB or GB size supported via chunked streaming.
              </p>
            </div>
          </div>
        )}
      </main>

      {/* Right Group Info Drawer */}
      {showContactInfo && activeGroup && (
        <GroupInfoDrawer
          group={activeGroup}
          currentUser={currentUser}
          threads={threads}
          sharedFiles={sharedFiles}
          onClose={() => setShowContactInfo(false)}
          onLeftGroup={(leftId) => {
            if (activeGroupId === leftId) setActiveGroupId(null);
            showToast('Left group');
          }}
          onNotice={showToast}
        />
      )}

      {/* Right Contact Info Drawer */}
      {showContactInfo && activeThread && !activeGroup && (
        <aside className="fixed inset-0 z-30 lg:static lg:w-80 shrink-0 bg-white dark:bg-[#111B21] border-l border-black/8 dark:border-white/8 flex flex-col overflow-hidden">
          <div className="px-4 py-3.5 border-b border-black/8 dark:border-white/8 flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#111B21] dark:text-[#E9EDEF]">
              Contact Info
            </h2>
            <button
              type="button"
              onClick={() => setShowContactInfo(false)}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-[#667781] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto touch-pan-y overscroll-y-contain p-5 space-y-6">
            <div className="flex flex-col items-center text-center">
              <Avatar
                name={activeThread.nickname || activeThread.peer.name}
                uid={activeThread.peer.uid}
                avatarUrl={activeThread.peer.avatarUrl}
                online={activeThread.peer.online}
                showOnlineDot
                size="xl"
              />
              <h3 className="text-lg font-bold text-[#111B21] dark:text-[#E9EDEF] mt-3">
                {activeThread.nickname || activeThread.peer.name}
              </h3>
              <p className="text-xs font-mono text-[#008069] dark:text-[#00A884] mt-0.5">
                {activeThread.peer.uid}
              </p>
              <p className="text-xs text-[#667781] dark:text-[#8696A0] mt-2">
                {activeThread.peer.bio}
              </p>
            </div>

            <div className="pt-4 border-t border-black/8 dark:border-white/8 space-y-2.5">
              <p className="text-xs font-semibold text-[#54656F] dark:text-[#8696A0]">
                Shared Files ({sharedFiles.length})
              </p>
              {sharedFiles.length === 0 ? (
                <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                  No files shared in this conversation yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {sharedFiles.slice(-8).reverse().map((fileMsg) => {
                    const fileUrl =
                      fileMsg.fileTicket && fileMsg.fileTicket !== 'offline'
                        ? apiUrl(
                            `/api/files/${encodeURIComponent(fileMsg.fileId!)}/download?ticket=${encodeURIComponent(fileMsg.fileTicket)}`
                          )
                        : null;
                    return (
                      <button
                        key={fileMsg.id}
                        type="button"
                        onClick={() =>
                          void downloadAndSaveToDevice(
                            fileUrl,
                            fileMsg.fileName || 'file',
                            fileMsg.fileMime || 'application/octet-stream',
                            fileMsg.fileId!,
                            fileMsg.fileSize
                          )
                        }
                        className="w-full text-left p-2.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] hover:bg-black/8 dark:hover:bg-white/10 flex items-center justify-between gap-2.5 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                            {fileMsg.fileName}
                          </p>
                          <p className="text-[11px] font-mono text-[#667781]">
                            {formatFileSize(fileMsg.fileSize)}
                          </p>
                        </div>
                        <Download className="w-4 h-4 text-[#008069] dark:text-[#00A884] shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {activeThread.isContact && (
              <div className="pt-4 border-t border-black/8 dark:border-white/8">
                <button
                  type="button"
                  onClick={() => void removeContact(activeThread.peer.id)}
                  className="w-full h-10 rounded-xl border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                >
                  Remove from Contacts
                </button>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Modals & Overlays */}
      {showCreateGroup && (
        <CreateGroupModal
          currentUser={currentUser}
          threads={threads}
          onClose={() => setShowCreateGroup(false)}
          onGroupCreated={(grp) => {
            setSidebarTab('chats');
            selectGroup(grp.id);
            showToast(`Group "${grp.name}" created`);
          }}
        />
      )}

      {showAddContact && (
        <AddContactModal
          currentUserId={currentUser.id}
          myUid={currentUser.uid}
          onClose={() => setShowAddContact(false)}
          onContactAdded={(contact) => {
            peerCacheRef.current.set(contact.id, contact);
            setPeerCacheVersion((v) => v + 1);
            setSidebarTab('chats');
            selectPeer(contact.id);
          }}
        />
      )}

      {showSettings && (
        <ProfileSettingsModal
          currentUser={currentUser}
          darkMode={darkMode}
          onToggleDark={() => setDarkMode((d) => !d)}
          onUserUpdated={(updated) => setCurrentUser(updated)}
          onOpenVault={() => setShowStorageVault(true)}
          onLogout={() => void handleLogoutCurrent()}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showStorageVault && (
        <StorageVaultModal onClose={() => setShowStorageVault(false)} />
      )}

      {showOfflineDirect && (
        <OfflineDirectModal
          currentUser={currentUser}
          onPeerConnected={(peer) => {
            void saveOfflineContact(currentUser.id, peer, null);
            peerCacheRef.current.set(peer.id, peer);
            setPeerCacheVersion((v) => v + 1);
            selectPeer(peer.id);
          }}
          onClose={() => setShowOfflineDirect(false)}
        />
      )}

      {activeCall && (
        <CallOverlay
          call={activeCall}
          localStream={localStream}
          remoteStream={remoteStream}
          mediaError={callMediaError}
          onAccept={() => void acceptIncomingCall()}
          onDecline={declineIncomingCall}
          onEnd={endActiveCall}
        />
      )}

      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex flex-col items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div className="w-full max-w-4xl flex items-center justify-between text-white mb-3">
            <span className="text-sm font-medium truncate">{lightboxImage.name}</span>
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-white/10"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <img
            src={lightboxImage.url}
            alt={lightboxImage.name}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82vh] w-auto object-contain rounded-xl"
          />
        </div>
      )}

      {toastNotice && (
        <div
          role="status"
          className="fixed bottom-16 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-[#111B21] dark:bg-[#233138] text-white text-xs font-medium shadow-xl border border-white/10"
        >
          {toastNotice}
        </div>
      )}
    </div>
  );
}
