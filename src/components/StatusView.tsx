import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  Eye,
  File as FileIcon,
  Globe,
  Image as ImageIcon,
  Loader2,
  Lock,
  Megaphone,
  Paperclip,
  Plus,
  Search,
  Send,
  Type,
  Users,
  X,
} from 'lucide-react';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import type { AuthUser, ChannelInfo, ChannelPost, StatusItem } from '../types';
import { Avatar } from './Avatar';
import { formatChatListTime, formatFileSize, formatMessageTime } from '../utils/format';
import { uploadFileInChunks } from '../utils/fileUploader';
import {
  createChannelDoc,
  createChannelPostDoc,
  createStatusDoc,
  followChannelDoc,
  loadOlderChannelPosts,
  markStatusViewedDoc,
  reactToChannelPostDoc,
  subscribeToChannelPosts,
  unfollowChannelDoc,
} from '../services/firebaseChatService';
import { downloadAndSaveToDevice, getVaultFileBlobById, saveFileToNexChatVault } from '../utils/localVault';
import { apiUrl } from '../utils/apiConfig';

interface StatusViewProps {
  currentUser: AuthUser;
  peerIds: string[];
  statuses: StatusItem[];
  channels: ChannelInfo[];
}

const BG_COLORS = ['#075E54', '#0F766E', '#1E3A8A', '#7C2D12', '#4C1D95', '#1F2937'];
const CHANNEL_REACTIONS = ['👍', '❤️', '🔥', '🎉'];

export function StatusView({
  currentUser,
  peerIds,
  statuses,
  channels,
}: StatusViewProps) {
  // Status state
  const [composerOpen, setComposerOpen] = useState(false);
  const [composeType, setComposeType] = useState<'text' | 'image'>('text');
  const [textContent, setTextContent] = useState('');
  const [bgColor, setBgColor] = useState(BG_COLORS[0]);
  const [posting, setPosting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [viewingStatus, setViewingStatus] = useState<StatusItem | null>(null);
  const [offlineImgUrl, setOfflineImgUrl] = useState<string | null>(null);

  // Channel state
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [newChName, setNewChName] = useState('');
  const [newChDesc, setNewChDesc] = useState('');
  const [newChPublic, setNewChPublic] = useState(true);
  const [creatingCh, setCreatingCh] = useState(false);
  const [chError, setChError] = useState<string | null>(null);
  const [channelSearch, setChannelSearch] = useState('');
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [channelPosts, setChannelPosts] = useState<ChannelPost[]>([]);
  const [olderChannelPosts, setOlderChannelPosts] = useState<ChannelPost[]>([]);
  const [oldestChannelDoc, setOldestChannelDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMoreChannelPosts, setHasMoreChannelPosts] = useState(false);
  const [loadingOlderCh, setLoadingOlderCh] = useState(false);
  const [chDraft, setChDraft] = useState('');
  const [sendingChPost, setSendingChPost] = useState(false);
  const [myLocalReactions, setMyLocalReactions] = useState<Record<string, string[]>>({});
  const channelFileInputRef = useRef<HTMLInputElement | null>(null);

  const myStatuses = statuses.filter((s) => s.userId === currentUser.id);
  const peerStatuses = statuses.filter((s) => s.userId !== currentUser.id);

  const activeChannel = channels.find((c) => c.id === activeChannelId) || null;

  useEffect(() => {
    let revokedUrl: string | null = null;
    setOfflineImgUrl(null);
    if (viewingStatus?.type === 'image' && viewingStatus.fileId) {
      void getVaultFileBlobById(viewingStatus.fileId).then((blob) => {
        if (blob) {
          revokedUrl = URL.createObjectURL(blob);
          setOfflineImgUrl(revokedUrl);
        }
      });
    }
    return () => {
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [viewingStatus]);

  useEffect(() => {
    if (!activeChannelId) {
      setChannelPosts([]);
      setOlderChannelPosts([]);
      setOldestChannelDoc(null);
      setHasMoreChannelPosts(false);
      return;
    }
    setOlderChannelPosts([]);
    setOldestChannelDoc(null);
    setHasMoreChannelPosts(false);

    return subscribeToChannelPosts(
      activeChannelId,
      (livePosts, meta) => {
        setChannelPosts(livePosts);
        setOldestChannelDoc((prev) => prev || meta.oldestDoc);
        setHasMoreChannelPosts((prev) => prev || meta.hasMore);
      },
      () => {
        // Non-fatal channel post error
      }
    );
  }, [activeChannelId]);

  async function handlePostTextStatus() {
    if (!textContent.trim()) return;
    setPosting(true);
    setErrorMsg(null);
    try {
      await createStatusDoc({
        author: currentUser,
        peerIds,
        type: 'text',
        textContent: textContent.trim(),
        bgColor,
      });
      setTextContent('');
      setComposerOpen(false);
    } catch {
      setErrorMsg('Failed to post status. Please check your connection.');
    } finally {
      setPosting(false);
    }
  }

  async function handleImageSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPosting(true);
    setErrorMsg(null);
    try {
      const uploaded = await uploadFileInChunks(file, file.name, file.type);
      void saveFileToNexChatVault(file, file.name, file.type || 'image/jpeg', uploaded.fileId);
      await createStatusDoc({
        author: currentUser,
        peerIds,
        type: 'image',
        textContent: textContent.trim(),
        bgColor,
        fileId: uploaded.fileId,
        fileTicket: uploaded.ticket,
      });
      setTextContent('');
      setComposerOpen(false);
    } catch {
      setErrorMsg('Could not upload photo status right now.');
    } finally {
      setPosting(false);
      e.target.value = '';
    }
  }

  function openStatus(item: StatusItem) {
    setViewingStatus(item);
    void markStatusViewedDoc(item, currentUser.id);
  }

  async function handleCreateChannel(e: FormEvent) {
    e.preventDefault();
    if (newChName.trim().length < 2) {
      setChError('Channel name must be at least 2 characters.');
      return;
    }
    setCreatingCh(true);
    setChError(null);
    try {
      const created = await createChannelDoc({
        owner: currentUser,
        name: newChName.trim(),
        description: newChDesc.trim(),
        isPublic: newChPublic,
      });
      setNewChName('');
      setNewChDesc('');
      setNewChPublic(true);
      setChannelModalOpen(false);
      setActiveChannelId(created.id);
    } catch (err) {
      setChError(err instanceof Error ? err.message : 'Could not create channel.');
    } finally {
      setCreatingCh(false);
    }
  }

  async function handleToggleFollow(ch: ChannelInfo) {
    if (ch.ownerId === currentUser.id) return;
    try {
      if (ch.isFollowed) {
        await unfollowChannelDoc(ch.id, currentUser.id);
      } else {
        await followChannelDoc(ch.id, currentUser.id);
      }
    } catch {
      // Non-fatal follow error
    }
  }

  async function handleSendChannelPost() {
    if (!activeChannel || !chDraft.trim() || sendingChPost) return;
    const text = chDraft.trim();
    setChDraft('');
    setSendingChPost(true);
    try {
      await createChannelPostDoc({
        channelId: activeChannel.id,
        author: currentUser,
        type: 'text',
        content: text,
      });
    } catch {
      setChDraft(text);
    } finally {
      setSendingChPost(false);
    }
  }

  async function handleChannelFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !activeChannel) return;
    setSendingChPost(true);
    try {
      const mimeType = file.type || 'application/octet-stream';
      const uploaded = await uploadFileInChunks(file, file.name, mimeType);
      if (file.size <= 350 * 1024 * 1024) {
        void saveFileToNexChatVault(file, uploaded.originalName, mimeType, uploaded.fileId);
      }
      await createChannelPostDoc({
        channelId: activeChannel.id,
        author: currentUser,
        type: 'file',
        content: chDraft.trim(),
        fileId: uploaded.fileId,
        fileName: uploaded.originalName,
        fileSize: uploaded.totalSize,
        fileMime: mimeType,
        fileTicket: uploaded.ticket,
      });
      setChDraft('');
    } catch {
      // Ignore failed upload
    } finally {
      setSendingChPost(false);
      e.target.value = '';
    }
  }

  async function handleLoadOlderChannelPosts() {
    if (!activeChannel || !oldestChannelDoc || loadingOlderCh) return;
    setLoadingOlderCh(true);
    try {
      const res = await loadOlderChannelPosts(activeChannel.id, oldestChannelDoc);
      setOlderChannelPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...res.posts.filter((p) => !seen.has(p.id)), ...prev];
      });
      setOldestChannelDoc(res.oldestDoc);
      setHasMoreChannelPosts(res.hasMore);
    } catch {
      // Non-fatal
    } finally {
      setLoadingOlderCh(false);
    }
  }

  async function handleToggleChannelReaction(post: ChannelPost, emoji: string) {
    if (!activeChannel) return;
    const prevList = myLocalReactions[post.id] || [];
    const alreadyReacted = prevList.includes(emoji);
    const nextList = alreadyReacted
      ? prevList.filter((e) => e !== emoji)
      : [...prevList, emoji];
    setMyLocalReactions((prev) => ({ ...prev, [post.id]: nextList }));
    await reactToChannelPostDoc(activeChannel.id, post, emoji, alreadyReacted ? -1 : 1);
  }

  const activeImgSrc =
    offlineImgUrl ||
    (viewingStatus?.fileId && viewingStatus.fileTicket && viewingStatus.fileTicket !== 'offline'
      ? apiUrl(
          `/api/files/${encodeURIComponent(viewingStatus.fileId)}/download?inline=1&ticket=${encodeURIComponent(viewingStatus.fileTicket)}`
        )
      : null);

  const mergedChannelPosts = (() => {
    const map = new Map<string, ChannelPost>();
    for (const p of olderChannelPosts) map.set(p.id, p);
    for (const p of channelPosts) map.set(p.id, p);
    return Array.from(map.values()).sort((a, b) => a.createdAt - b.createdAt);
  })();

  const filteredChannels = channels.filter((c) => {
    const q = channelSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.handle.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q)
    );
  });

  const followedChannels = filteredChannels.filter((c) => c.isFollowed || c.ownerId === currentUser.id);
  const discoverChannels = filteredChannels.filter((c) => !c.isFollowed && c.ownerId !== currentUser.id);

  // Channel Feed View inside Status Tab
  if (activeChannel) {
    const isOwner = activeChannel.ownerId === currentUser.id;
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-[#F8F9FA] dark:bg-[#0B141A]">
        <div className="px-3.5 py-2.5 bg-white dark:bg-[#202C33] border-b border-black/8 dark:border-white/8 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setActiveChannelId(null)}
              aria-label="Back to Status & Channels"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="w-9 h-9 rounded-full bg-[#008069] text-white flex items-center justify-center shrink-0">
              <Megaphone className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#111B21] dark:text-[#E9EDEF] truncate">
                {activeChannel.name}
              </p>
              <p className="text-[11px] font-mono text-[#667781] dark:text-[#8696A0] truncate">
                @{activeChannel.handle} · {activeChannel.followerCount} follower{activeChannel.followerCount === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          {!isOwner && (
            <button
              type="button"
              onClick={() => void handleToggleFollow(activeChannel)}
              className={`h-8 px-3 rounded-lg text-xs font-semibold shrink-0 cursor-pointer ${
                activeChannel.isFollowed
                  ? 'bg-[#F0F2F5] dark:bg-[#2A3942] text-[#111B21] dark:text-[#E9EDEF]'
                  : 'bg-[#008069] text-white hover:bg-[#016B57]'
              }`}
            >
              {activeChannel.isFollowed ? 'Following' : 'Follow'}
            </button>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto touch-pan-y overscroll-y-contain p-3.5 space-y-3">
          {hasMoreChannelPosts && (
            <div className="flex justify-center">
              <button
                type="button"
                disabled={loadingOlderCh}
                onClick={() => void handleLoadOlderChannelPosts()}
                className="px-3.5 py-1.5 rounded-xl bg-white dark:bg-[#202C33] border border-black/10 dark:border-white/10 text-xs font-semibold text-[#008069] dark:text-[#00A884] cursor-pointer"
              >
                {loadingOlderCh ? 'Loading...' : 'Load older updates'}
              </button>
            </div>
          )}

          {activeChannel.description && (
            <div className="p-3 rounded-xl bg-white/80 dark:bg-[#202C33]/80 border border-black/6 dark:border-white/8 text-xs text-[#54656F] dark:text-[#8696A0]">
              {activeChannel.description}
            </div>
          )}

          {mergedChannelPosts.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#667781] dark:text-[#8696A0]">
              {isOwner
                ? 'Broadcast your first message, photo, video, or file to your followers below.'
                : 'No updates posted in this channel yet.'}
            </div>
          ) : (
            mergedChannelPosts.map((post) => {
              const mime = (post.fileMime || '').toLowerCase();
              const isImage = post.type === 'file' && mime.startsWith('image/');
              const isVideo = post.type === 'file' && mime.startsWith('video/');
              const downloadUrl =
                post.fileId && post.fileTicket && post.fileTicket !== 'offline'
                  ? apiUrl(
                      `/api/files/${encodeURIComponent(post.fileId)}/download?ticket=${encodeURIComponent(post.fileTicket)}`
                    )
                  : null;
              const inlineUrl = downloadUrl ? `${downloadUrl}&inline=1` : null;
              const mineList = myLocalReactions[post.id] || [];

              return (
                <article
                  key={post.id}
                  className="p-3.5 rounded-2xl bg-white dark:bg-[#202C33] border border-black/6 dark:border-white/8 shadow-xs space-y-2"
                >
                  {isImage && inlineUrl && (
                    <img
                      src={inlineUrl}
                      alt={post.fileName || 'Channel media'}
                      referrerPolicy="no-referrer"
                      className="max-h-64 w-auto rounded-xl object-cover"
                    />
                  )}
                  {isVideo && inlineUrl && (
                    <video
                      controls
                      preload="metadata"
                      src={inlineUrl}
                      className="w-full max-h-64 rounded-xl bg-black"
                    />
                  )}
                  {post.fileId && !isImage && !isVideo && (
                    <button
                      type="button"
                      onClick={() =>
                        void downloadAndSaveToDevice(
                          downloadUrl,
                          post.fileName || 'file',
                          post.fileMime || 'application/octet-stream',
                          post.fileId!,
                          post.fileSize
                        )
                      }
                      className="w-full p-2.5 rounded-xl bg-[#F0F2F5] dark:bg-[#111B21] flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileIcon className="w-4 h-4 text-[#008069] shrink-0" />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                            {post.fileName}
                          </p>
                          <p className="text-[11px] font-mono text-[#667781]">
                            {formatFileSize(post.fileSize)}
                          </p>
                        </div>
                      </div>
                      <Download className="w-4 h-4 text-[#008069] shrink-0" />
                    </button>
                  )}

                  {post.content && (
                    <p className="text-sm text-[#111B21] dark:text-[#E9EDEF] whitespace-pre-wrap break-words leading-relaxed">
                      {post.content}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-1 flex-wrap">
                      {CHANNEL_REACTIONS.map((emoji) => {
                        const count = post.reactions[emoji] || 0;
                        const active = mineList.includes(emoji);
                        return (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => void handleToggleChannelReaction(post, emoji)}
                            className={`px-2 py-0.5 rounded-lg text-xs border transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#00A884]/15 border-[#00A884]/40 text-[#008069] dark:text-[#00A884]'
                                : 'bg-[#F0F2F5] dark:bg-[#111B21] border-transparent text-[#54656F] dark:text-[#8696A0]'
                            }`}
                          >
                            {emoji} {count > 0 ? count : ''}
                          </button>
                        );
                      })}
                    </div>
                    <span className="text-[10.5px] font-mono text-[#667781] dark:text-[#8696A0] shrink-0">
                      {formatMessageTime(post.createdAt)}
                    </span>
                  </div>
                </article>
              );
            })
          )}
        </div>

        {isOwner && (
          <div className="p-2.5 bg-white dark:bg-[#202C33] border-t border-black/8 dark:border-white/8 flex items-center gap-2 shrink-0">
            <input
              ref={channelFileInputRef}
              type="file"
              onChange={(e) => void handleChannelFileUpload(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={sendingChPost}
              onClick={() => channelFileInputRef.current?.click()}
              title="Attach photo, video, or file"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer shrink-0"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <input
              type="text"
              value={chDraft}
              onChange={(e) => setChDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSendChannelPost();
                }
              }}
              placeholder="Broadcast an update..."
              className="flex-1 h-10 px-3 rounded-xl bg-[#F0F2F5] dark:bg-[#2A3942] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none"
            />
            <button
              type="button"
              disabled={sendingChPost || !chDraft.trim()}
              onClick={() => void handleSendChannelPost()}
              className="w-10 h-10 rounded-xl bg-[#008069] hover:bg-[#016B57] disabled:opacity-50 text-white flex items-center justify-center cursor-pointer shrink-0"
            >
              {sendingChPost ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto touch-pan-y overscroll-y-contain divide-y divide-black/6 dark:divide-white/8">
      {/* My Status Section */}
      <div className="p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative">
              <Avatar
                name={currentUser.name}
                uid={currentUser.uid}
                avatarUrl={currentUser.avatarUrl}
                size="md"
              />
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setComposerOpen(true);
                }}
                aria-label="Add status update"
                className="absolute -right-1 -bottom-1 w-6 h-6 rounded-full bg-[#008069] text-white flex items-center justify-center ring-2 ring-white dark:ring-[#111B21] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                My Status
              </p>
              <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                {myStatuses.length > 0
                  ? `${myStatuses.length} active update${myStatuses.length > 1 ? 's' : ''}`
                  : 'Tap + to share a 24-hour update'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setComposerOpen(true);
            }}
            className="h-9 px-3 rounded-lg bg-[#008069]/10 dark:bg-[#00A884]/15 text-[#008069] dark:text-[#00A884] text-xs font-semibold hover:bg-[#008069]/20 cursor-pointer shrink-0"
          >
            New Status
          </button>
        </div>

        {myStatuses.length > 0 && (
          <div className="mt-3 space-y-2">
            {myStatuses.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => openStatus(item)}
                className="w-full p-2.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] hover:bg-black/8 dark:hover:bg-white/10 flex items-center justify-between gap-3 text-left cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#111B21] dark:text-[#E9EDEF] truncate">
                    {item.type === 'image' ? item.textContent || 'Photo status' : item.textContent}
                  </p>
                  <p className="text-[11px] font-mono text-[#667781] dark:text-[#8696A0] mt-0.5">
                    {formatMessageTime(item.createdAt)} · {item.viewers.length} views
                  </p>
                </div>
                <Eye className="w-4 h-4 text-[#667781] shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Contacts Statuses */}
      <div className="p-4">
        <p className="text-xs font-semibold text-[#54656F] dark:text-[#8696A0] mb-3">
          Recent Updates
        </p>
        {peerStatuses.length === 0 ? (
          <p className="text-xs text-[#667781] dark:text-[#8696A0] py-4 text-center">
            No recent status updates from your contacts yet.
          </p>
        ) : (
          <div className="space-y-2">
            {peerStatuses.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => openStatus(item)}
                className="w-full p-2.5 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] flex items-center gap-3 text-left transition-colors cursor-pointer"
              >
                <div className="p-0.5 rounded-full ring-2 ring-[#00A884]">
                  <Avatar
                    name={item.userName}
                    uid={item.userUid}
                    avatarUrl={item.userAvatarUrl}
                    size="md"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                    {item.userName}
                  </p>
                  <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate">
                    {formatChatListTime(item.createdAt)} ·{' '}
                    {item.type === 'image' ? 'Photo' : item.textContent}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Channels Section inside Status View */}
      <div className="p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-[#111B21] dark:text-[#E9EDEF] flex items-center gap-1.5">
              <Megaphone className="w-4 h-4 text-[#008069] dark:text-[#00A884]" />
              <span>Channels</span>
            </p>
            <p className="text-[11px] text-[#667781] dark:text-[#8696A0]">
              Create or follow broadcast channels
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setChError(null);
              setChannelModalOpen(true);
            }}
            className="h-9 px-3 rounded-lg bg-[#008069] hover:bg-[#016B57] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Channel</span>
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#667781] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={channelSearch}
            onChange={(e) => setChannelSearch(e.target.value)}
            placeholder="Search channels..."
            className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-xs text-[#111B21] dark:text-[#E9EDEF] focus:outline-none"
          />
        </div>

        {followedChannels.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#667781] dark:text-[#8696A0]">
              Your Channels &amp; Following
            </p>
            {followedChannels.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => setActiveChannelId(ch.id)}
                className="w-full p-2.5 rounded-xl bg-[#F0F2F5]/70 dark:bg-[#202C33]/70 hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] flex items-center gap-3 text-left cursor-pointer"
              >
                <div className="w-10 h-10 rounded-full bg-[#008069]/15 text-[#008069] dark:text-[#00A884] flex items-center justify-center shrink-0">
                  <Megaphone className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                      {ch.name}
                    </p>
                    <span className="text-[10.5px] font-mono text-[#667781] shrink-0">
                      {ch.followerCount} <Users className="w-3 h-3 inline" />
                    </span>
                  </div>
                  <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate">
                    {ch.lastPostPreview || ch.description || `@${ch.handle}`}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}

        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#667781] dark:text-[#8696A0]">
            Discover Channels
          </p>
          {discoverChannels.length === 0 ? (
            <p className="text-xs text-[#667781] dark:text-[#8696A0] py-3 text-center">
              {followedChannels.length === 0
                ? 'No channels yet. Tap "Create Channel" to start your own!'
                : 'No more public channels to discover.'}
            </p>
          ) : (
            discoverChannels.map((ch) => (
              <div
                key={ch.id}
                className="p-2.5 rounded-xl border border-black/8 dark:border-white/10 flex items-center justify-between gap-2.5"
              >
                <button
                  type="button"
                  onClick={() => setActiveChannelId(ch.id)}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-full bg-[#008069]/12 text-[#008069] dark:text-[#00A884] flex items-center justify-center shrink-0">
                    <Megaphone className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                      {ch.name}
                    </p>
                    <p className="text-[11px] text-[#667781] dark:text-[#8696A0] truncate">
                      {ch.followerCount} followers · @{ch.handle}
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleFollow(ch)}
                  className="h-8 px-3 rounded-lg bg-[#008069]/12 dark:bg-[#00A884]/15 text-[#008069] dark:text-[#00A884] text-xs font-semibold hover:bg-[#008069]/20 cursor-pointer shrink-0"
                >
                  Follow
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Create Channel Modal */}
      {channelModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setChannelModalOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-[#111B21] rounded-2xl border border-black/10 dark:border-white/10 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-black/8 dark:border-white/10">
              <h3 className="text-sm font-bold text-[#111B21] dark:text-[#E9EDEF]">
                Create Channel
              </h3>
              <button
                type="button"
                onClick={() => setChannelModalOpen(false)}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-[#54656F] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateChannel} className="p-5 space-y-4">
              {chError && (
                <p className="text-xs text-red-600 dark:text-red-400">{chError}</p>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#54656F] dark:text-[#8696A0] mb-1">
                  Channel Name *
                </label>
                <input
                  type="text"
                  value={newChName}
                  onChange={(e) => setNewChName(e.target.value)}
                  maxLength={60}
                  required
                  placeholder="e.g., Tech Updates, Daily Quotes"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]/40"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#54656F] dark:text-[#8696A0] mb-1">
                  Description (optional)
                </label>
                <textarea
                  rows={3}
                  value={newChDesc}
                  onChange={(e) => setNewChDesc(e.target.value)}
                  maxLength={240}
                  placeholder="Describe what you will broadcast in this channel..."
                  className="w-full p-3 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]/40 resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewChPublic(true)}
                  className={`p-2.5 rounded-xl border text-left cursor-pointer ${
                    newChPublic
                      ? 'border-[#008069] bg-[#008069]/10 text-[#008069] dark:text-[#00A884]'
                      : 'border-black/10 dark:border-white/10 text-[#54656F] dark:text-[#8696A0]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5" /> Public
                    </span>
                    {newChPublic && <Check className="w-3.5 h-3.5" />}
                  </div>
                  <p className="text-[10.5px] opacity-80 mt-0.5">Anyone can discover &amp; follow</p>
                </button>
                <button
                  type="button"
                  onClick={() => setNewChPublic(false)}
                  className={`p-2.5 rounded-xl border text-left cursor-pointer ${
                    !newChPublic
                      ? 'border-[#008069] bg-[#008069]/10 text-[#008069] dark:text-[#00A884]'
                      : 'border-black/10 dark:border-white/10 text-[#54656F] dark:text-[#8696A0]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" /> Private
                    </span>
                    {!newChPublic && <Check className="w-3.5 h-3.5" />}
                  </div>
                  <p className="text-[10.5px] opacity-80 mt-0.5">Only visible to you</p>
                </button>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setChannelModalOpen(false)}
                  className="h-10 px-4 rounded-xl text-xs font-semibold text-[#54656F] hover:bg-black/5 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingCh || newChName.trim().length < 2}
                  className="h-10 px-5 rounded-xl bg-[#008069] hover:bg-[#016B57] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
                >
                  {creatingCh && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{creatingCh ? 'Creating...' : 'Create Channel'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Status Composer Modal */}
      {composerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setComposerOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-[#111B21] rounded-2xl border border-black/10 dark:border-white/10 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-black/8 dark:border-white/10">
              <h3 className="text-sm font-bold text-[#111B21] dark:text-[#E9EDEF]">
                Post 24-Hour Status
              </h3>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-[#54656F] hover:bg-black/5 dark:hover:bg-white/5"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-1 p-1 bg-[#F0F2F5] dark:bg-[#202C33] rounded-xl">
                <button
                  type="button"
                  onClick={() => setComposeType('text')}
                  className={`py-2 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer ${
                    composeType === 'text'
                      ? 'bg-white dark:bg-[#111B21] text-[#111B21] dark:text-[#E9EDEF] shadow-xs'
                      : 'text-[#667781]'
                  }`}
                >
                  <Type className="w-3.5 h-3.5" />
                  <span>Text Status</span>
                </button>
                <button
                  type="button"
                  onClick={() => setComposeType('image')}
                  className={`py-2 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer ${
                    composeType === 'image'
                      ? 'bg-white dark:bg-[#111B21] text-[#111B21] dark:text-[#E9EDEF] shadow-xs'
                      : 'text-[#667781]'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>Photo Status</span>
                </button>
              </div>

              {errorMsg && (
                <p className="text-xs text-red-600 dark:text-red-400">{errorMsg}</p>
              )}

              {composeType === 'text' ? (
                <>
                  <div
                    className="rounded-xl p-6 min-h-[180px] flex items-center justify-center transition-colors"
                    style={{ backgroundColor: bgColor }}
                  >
                    <textarea
                      value={textContent}
                      onChange={(e) => setTextContent(e.target.value)}
                      placeholder="Type a status update..."
                      rows={4}
                      maxLength={300}
                      className="w-full bg-transparent text-white placeholder:text-white/65 text-center text-lg font-medium resize-none focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {BG_COLORS.map((color) => (
                        <button
                          key={color}
                          type="button"
                          onClick={() => setBgColor(color)}
                          aria-label={`Select color ${color}`}
                          className={`w-7 h-7 rounded-full cursor-pointer transition-transform ${
                            bgColor === color ? 'scale-110 ring-2 ring-offset-2 ring-[#00A884]' : ''
                          }`}
                          style={{ backgroundColor: color }}
                        />
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={posting || !textContent.trim()}
                      onClick={() => void handlePostTextStatus()}
                      className="h-10 px-4 rounded-xl bg-[#008069] hover:bg-[#016B57] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{posting ? 'Posting...' : 'Post Status'}</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  <input
                    type="text"
                    value={textContent}
                    onChange={(e) => setTextContent(e.target.value)}
                    placeholder="Optional caption..."
                    className="w-full h-10 px-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none"
                  />
                  <label className="flex flex-col items-center justify-center p-8 border-2 border-dashed border-black/15 dark:border-white/15 rounded-xl hover:border-[#00A884] cursor-pointer transition-colors">
                    <ImageIcon className="w-8 h-8 text-[#008069] dark:text-[#00A884] mb-2" />
                    <span className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                      {posting ? 'Uploading photo...' : 'Choose an image to post'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={posting}
                      onChange={handleImageSelected}
                      className="hidden"
                    />
                  </label>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Status Viewer */}
      {viewingStatus && (
        <div
          className="fixed inset-0 z-50 bg-black/92 flex flex-col items-center justify-center p-4"
          onClick={() => setViewingStatus(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl relative"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 bg-black/50 backdrop-blur-md text-white">
              <div className="flex items-center gap-3">
                <Avatar
                  name={viewingStatus.userName}
                  uid={viewingStatus.userUid}
                  avatarUrl={viewingStatus.userAvatarUrl}
                  size="sm"
                />
                <div>
                  <p className="text-sm font-semibold">{viewingStatus.userName}</p>
                  <p className="text-[11px] font-mono text-white/70">
                    {formatMessageTime(viewingStatus.createdAt)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingStatus(null)}
                className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-white/15"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {viewingStatus.type === 'image' ? (
              <div className="bg-black flex flex-col items-center justify-center min-h-[360px]">
                {activeImgSrc ? (
                  <img
                    src={activeImgSrc}
                    alt={viewingStatus.textContent || 'Status photo'}
                    referrerPolicy="no-referrer"
                    className="max-h-[70vh] w-auto object-contain"
                  />
                ) : (
                  <p className="text-sm text-white/75 p-6 text-center">
                    Photo loading...
                  </p>
                )}
                {viewingStatus.textContent && (
                  <p className="p-4 text-sm text-white text-center bg-black/60 w-full">
                    {viewingStatus.textContent}
                  </p>
                )}
              </div>
            ) : (
              <div
                className="min-h-[360px] p-10 flex items-center justify-center text-white text-xl sm:text-2xl font-medium text-center"
                style={{ backgroundColor: viewingStatus.bgColor }}
              >
                {viewingStatus.textContent}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
