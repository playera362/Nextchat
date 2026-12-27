import { useState, useRef, useEffect } from 'react';
import {
  Check,
  CheckCheck,
  Clock,
  Copy,
  Download,
  File as FileIcon,
  MoreVertical,
  Pause,
  Play,
  Reply,
  SmilePlus,
  Star,
  Trash2,
  Phone,
  Video,
  Ban,
} from 'lucide-react';
import type { ChatMessage } from '../types';
import {
  formatDuration,
  formatFileSize,
  formatMessageTime,
  getFileExtensionLabel,
} from '../utils/format';
import { downloadAndSaveToDevice, getVaultFileBlobById } from '../utils/localVault';
import { apiUrl } from '../utils/apiConfig';

interface MessageBubbleProps {
  message: ChatMessage;
  isMine: boolean;
  peerName: string;
  myId: string;
  showSenderName?: boolean;
  onReply: (msg: ChatMessage) => void;
  onReact: (msgId: string, emoji: string) => void;
  onToggleStar: (msgId: string) => void;
  onDelete: (msgId: string, scope: 'me' | 'everyone') => void;
  onPreviewImage: (url: string, fileName: string) => void;
  onJumpToMessage?: (msgId: string) => void;
}

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

function VoicePlayer({
  src,
  duration,
  isMine,
}: {
  src: string;
  duration: number | null;
  isMine: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalTime, setTotalTime] = useState(duration || 0);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onTime = () => setCurrentTime(audio.currentTime);
    const onMeta = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setTotalTime(audio.duration);
      }
    };
    const onEnded = () => {
      setPlaying(false);
      setCurrentTime(0);
    };
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('loadedmetadata', onMeta);
    audio.addEventListener('ended', onEnded);
    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('loadedmetadata', onMeta);
      audio.removeEventListener('ended', onEnded);
    };
  }, []);

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      void audio.play();
      setPlaying(true);
    }
  }

  const pct = totalTime > 0 ? Math.min(100, (currentTime / totalTime) * 100) : 0;

  return (
    <div className="flex items-center gap-3 min-w-[220px] sm:min-w-[260px] py-1">
      <audio ref={audioRef} src={src} preload="metadata" />
      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
          isMine
            ? 'bg-[#008069] text-white hover:bg-[#016B57]'
            : 'bg-[#00A884] text-white hover:bg-[#008F72]'
        }`}
      >
        {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
      </button>
      <div className="flex-1 min-w-0">
        <div
          className="h-1.5 rounded-full bg-black/15 dark:bg-white/20 overflow-hidden cursor-pointer"
          onClick={(e) => {
            const audio = audioRef.current;
            if (!audio || !totalTime) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            audio.currentTime = ratio * totalTime;
          }}
        >
          <div
            className="h-full bg-[#008069] dark:bg-[#00A884] transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] font-mono text-[#54656F] dark:text-[#8696A0] mt-1">
          <span>{formatDuration(playing ? currentTime : totalTime)}</span>
          <span>Voice Note</span>
        </div>
      </div>
    </div>
  );
}

export function MessageBubble({
  message,
  isMine,
  peerName,
  myId,
  showSenderName = false,
  onReply,
  onReact,
  onToggleStar,
  onDelete,
  onPreviewImage,
  onJumpToMessage,
}: MessageBubbleProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [reactOpen, setReactOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [localBlobUrl, setLocalBlobUrl] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    if (message.fileId) {
      void getVaultFileBlobById(message.fileId).then((blob) => {
        if (!active || !blob) return;
        createdUrl = URL.createObjectURL(blob);
        setLocalBlobUrl(createdUrl);
      });
    } else {
      setLocalBlobUrl(null);
    }
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [message.fileId]);

  async function handleSaveToDevice(url: string | null) {
    if (!message.fileId || savingFile) return;
    setSavingFile(true);
    setSaveError(false);
    try {
      await downloadAndSaveToDevice(
        url,
        message.fileName || 'file',
        message.fileMime || 'application/octet-stream',
        message.fileId,
        message.fileSize
      );
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch {
      setSaveError(true);
      setTimeout(() => setSaveError(false), 2500);
    } finally {
      setSavingFile(false);
    }
  }

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setReactOpen(false);
      }
    }
    if (menuOpen || reactOpen) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen, reactOpen]);

  const remoteDownloadUrl =
    message.fileId && message.fileTicket && message.fileTicket !== 'offline'
      ? apiUrl(
          `/api/files/${encodeURIComponent(message.fileId)}/download?ticket=${encodeURIComponent(message.fileTicket)}`
        )
      : null;

  const downloadUrl = localBlobUrl || remoteDownloadUrl;
  const inlineUrl = localBlobUrl || (remoteDownloadUrl ? `${remoteDownloadUrl}&inline=1` : null);
  const mime = (message.fileMime || '').toLowerCase();
  const isImage = message.type === 'file' && mime.startsWith('image/');
  const isVideo = message.type === 'file' && mime.startsWith('video/');
  const isAudioFile = message.type === 'file' && mime.startsWith('audio/');
  const isVoice = message.type === 'voice';

  const reactionEntries = Object.values(message.reactions || {});
  const groupedReactions = reactionEntries.reduce<Record<string, number>>((acc, emoji) => {
    acc[emoji] = (acc[emoji] || 0) + 1;
    return acc;
  }, {});

  if (message.type === 'call') {
    const isVideoCall = message.content.toLowerCase().includes('video');
    return (
      <div className="flex justify-center my-2">
        <div className="px-3.5 py-1.5 rounded-xl bg-white/85 dark:bg-[#182229] border border-black/5 dark:border-white/10 text-xs text-[#54656F] dark:text-[#8696A0] flex items-center gap-2 shadow-xs">
          {isVideoCall ? (
            <Video className="w-3.5 h-3.5 text-[#008069] dark:text-[#00A884]" />
          ) : (
            <Phone className="w-3.5 h-3.5 text-[#008069] dark:text-[#00A884]" />
          )}
          <span>{message.content}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-[11px]">{formatMessageTime(message.createdAt)}</span>
        </div>
      </div>
    );
  }

  return (
    <div
      id={`msg-${message.id}`}
      className={`group flex flex-col ${isMine ? 'items-end' : 'items-start'} mb-1.5`}
    >
      <div className={`relative flex items-end gap-1.5 max-w-[88%] sm:max-w-[72%] lg:max-w-[62%] ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
        {/* Message Bubble */}
        <div
          className={`relative rounded-2xl px-3 py-2 shadow-xs border ${
            isMine
              ? 'bg-[#D9FDD3] dark:bg-[#005C4B] border-[#C6EFC0] dark:border-[#056D59] text-[#111B21] dark:text-[#E9EDEF] rounded-tr-sm'
              : 'bg-white dark:bg-[#202C33] border-black/6 dark:border-white/8 text-[#111B21] dark:text-[#E9EDEF] rounded-tl-sm'
          }`}
        >
          {/* Sender Name (Group Chats) */}
          {showSenderName && !isMine && message.senderName && (
            <p className="text-[11px] font-bold text-[#008069] dark:text-[#00A884] mb-0.5 truncate">
              {message.senderName}
            </p>
          )}

          {/* Reply Quote Snippet */}
          {message.replyTo && !message.deletedForEveryone && (
            <button
              type="button"
              onClick={() => onJumpToMessage?.(message.replyTo!.id)}
              className="w-full text-left mb-2 p-2 rounded-lg bg-black/5 dark:bg-black/25 border border-black/6 dark:border-white/10 hover:bg-black/8 dark:hover:bg-black/35 transition-colors cursor-pointer"
            >
              <p className="text-[11px] font-bold text-[#008069] dark:text-[#00A884] truncate">
                {message.replyTo.senderId === myId
                  ? 'You'
                  : message.replyTo.senderName || peerName}
              </p>
              <p className="text-xs text-[#54656F] dark:text-[#8696A0] truncate mt-0.5">
                {message.replyTo.deletedForEveryone
                  ? 'This message was deleted'
                  : message.replyTo.fileName
                    ? `File: ${message.replyTo.fileName}`
                    : message.replyTo.type === 'voice'
                      ? 'Voice message'
                      : message.replyTo.content}
              </p>
            </button>
          )}

          {message.deletedForEveryone ? (
            <div className="flex items-center gap-2 text-xs italic text-[#667781] dark:text-[#8696A0] py-0.5">
              <Ban className="w-3.5 h-3.5 shrink-0" />
              <span>This message was deleted</span>
            </div>
          ) : (
            <>
              {/* Image Preview */}
              {isImage && inlineUrl && downloadUrl && (
                <div className="mb-1.5 space-y-1.5">
                  <button
                    type="button"
                    onClick={() => onPreviewImage(inlineUrl, message.fileName || 'image')}
                    className="block rounded-xl overflow-hidden bg-black/5 dark:bg-black/20 cursor-pointer max-w-xs sm:max-w-sm"
                  >
                    <img
                      src={inlineUrl}
                      alt={message.fileName || 'Image attachment'}
                      referrerPolicy="no-referrer"
                      className="max-h-72 w-auto object-cover rounded-xl"
                    />
                  </button>
                  <div className="flex items-center justify-between gap-3 text-[11px] text-[#54656F] dark:text-[#8696A0]">
                    <span className="truncate font-medium" title={message.fileName || ''}>
                      {message.fileName}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleSaveToDevice(downloadUrl)}
                      className="inline-flex items-center gap-1 font-semibold text-[#008069] dark:text-[#00A884] hover:underline shrink-0 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>
                        {savingFile
                          ? 'Saving...'
                          : savedNotice
                            ? 'Saved'
                            : formatFileSize(message.fileSize)}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Video Player */}
              {isVideo && inlineUrl && downloadUrl && (
                <div className="mb-1.5 space-y-1.5 max-w-xs sm:max-w-sm">
                  <video
                    controls
                    preload="metadata"
                    src={inlineUrl}
                    className="w-full max-h-72 rounded-xl bg-black"
                  />
                  <div className="flex items-center justify-between gap-3 text-[11px] text-[#54656F] dark:text-[#8696A0]">
                    <span className="truncate font-medium" title={message.fileName || ''}>
                      {message.fileName}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleSaveToDevice(downloadUrl)}
                      className="inline-flex items-center gap-1 font-semibold text-[#008069] dark:text-[#00A884] hover:underline shrink-0 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>
                        {savingFile
                          ? 'Saving...'
                          : savedNotice
                            ? 'Saved'
                            : formatFileSize(message.fileSize)}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Voice Note or Audio File */}
              {(isVoice || isAudioFile) && inlineUrl && (
                <div className="mb-1">
                  <VoicePlayer src={inlineUrl} duration={message.voiceDuration} isMine={isMine} />
                  {isAudioFile && downloadUrl && (
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#54656F] dark:text-[#8696A0] mt-1">
                      <span className="truncate">{message.fileName}</span>
                      <button
                        type="button"
                        onClick={() => void handleSaveToDevice(downloadUrl)}
                        className="inline-flex items-center gap-1 font-semibold text-[#008069] dark:text-[#00A884] hover:underline shrink-0 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>
                          {savingFile
                            ? 'Saving...'
                            : savedNotice
                              ? 'Saved'
                              : formatFileSize(message.fileSize)}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Generic or Uncached Offline Attachment Fallback (Any Name, Any MB / GB Size) */}
              {((message.type === 'file' && !isImage && !isVideo && !isAudioFile) ||
                ((isImage || isVideo || isAudioFile || isVoice) && !inlineUrl)) &&
                message.fileId && (
                  <div className="mb-1.5 p-2.5 rounded-xl bg-black/5 dark:bg-black/25 border border-black/6 dark:border-white/10 flex items-center gap-3 min-w-[240px] sm:min-w-[290px]">
                    <div className="w-11 h-11 rounded-lg bg-[#008069] text-white flex flex-col items-center justify-center shrink-0">
                      <FileIcon className="w-4 h-4" />
                      <span className="text-[9px] font-mono font-bold leading-none mt-0.5">
                        {getFileExtensionLabel(message.fileName)}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className="text-xs sm:text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF] break-all line-clamp-2"
                        title={message.fileName || 'File'}
                      >
                        {message.fileName || (isVoice ? 'Voice Note' : 'Attachment')}
                      </p>
                      <p className="text-[11px] font-mono text-[#54656F] dark:text-[#8696A0] mt-0.5">
                        {formatFileSize(message.fileSize)} ·{' '}
                        {saveError ? 'Unavailable offline' : getFileExtensionLabel(message.fileName)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSaveToDevice(remoteDownloadUrl)}
                      title={`Save ${message.fileName} to Device & NexChat Folder`}
                      className="w-10 h-10 rounded-xl bg-white dark:bg-[#202C33] border border-black/10 dark:border-white/10 flex items-center justify-center text-[#008069] dark:text-[#00A884] hover:bg-[#008069] hover:text-white transition-colors shrink-0 cursor-pointer"
                    >
                      {savedNotice ? (
                        <Check className="w-4 h-4" />
                      ) : (
                        <Download className={`w-4 h-4 ${savingFile ? 'animate-bounce' : ''}`} />
                      )}
                    </button>
                  </div>
                )}

              {/* Text Caption or Message Content */}
              {message.content && (
                <p className="text-[14.5px] leading-relaxed whitespace-pre-wrap break-words">
                  {message.content}
                </p>
              )}
            </>
          )}

          {/* Timestamp + Star + Read Receipt Row */}
          <div className="flex items-center justify-end gap-1.5 mt-1 select-none">
            {message.starred && !message.deletedForEveryone && (
              <Star className="w-3 h-3 text-amber-500 fill-amber-500" />
            )}
            <span className="text-[10.5px] font-mono text-[#54656F] dark:text-[#A6B3BA]">
              {formatMessageTime(message.createdAt)}
            </span>
            {isMine && !message.deletedForEveryone && (
              <span title={message.status === 'queued' ? 'Queued offline — will auto-send when online' : message.status}>
                {message.status === 'queued' ? (
                  <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                ) : message.status === 'read' ? (
                  <CheckCheck className="w-4 h-4 text-[#0284C7] dark:text-[#53BDEB]" />
                ) : message.status === 'delivered' ? (
                  <CheckCheck className="w-4 h-4 text-[#667781] dark:text-[#A6B3BA]" />
                ) : (
                  <Check className="w-3.5 h-3.5 text-[#667781] dark:text-[#A6B3BA]" />
                )}
              </span>
            )}
          </div>

          {/* Reactions Row */}
          {Object.keys(groupedReactions).length > 0 && (
            <div className="flex flex-wrap gap-1 mt-1.5 pt-1 border-t border-black/6 dark:border-white/10">
              {Object.entries(groupedReactions).map(([emoji, count]) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => onReact(message.id, emoji)}
                  className={`text-xs px-1.5 py-0.5 rounded-md border transition-colors cursor-pointer ${
                    message.reactions[myId] === emoji
                      ? 'bg-[#00A884]/15 border-[#00A884]/40'
                      : 'bg-black/5 dark:bg-white/10 border-transparent'
                  }`}
                >
                  {emoji} {count > 1 ? count : ''}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Hover Quick Actions */}
        {!message.deletedForEveryone && (
          <div
            ref={menuRef}
            className={`relative flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity ${
              menuOpen || reactOpen ? 'opacity-100' : ''
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setReactOpen((v) => !v);
                setMenuOpen(false);
              }}
              aria-label="React to message"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/8 dark:hover:bg-white/10 cursor-pointer"
            >
              <SmilePlus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen((v) => !v);
                setReactOpen(false);
              }}
              aria-label="Message options"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#54656F] dark:text-[#8696A0] hover:bg-black/8 dark:hover:bg-white/10 cursor-pointer"
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {reactOpen && (
              <div
                className={`absolute bottom-9 z-30 flex items-center gap-1 p-1.5 rounded-xl bg-white dark:bg-[#233138] border border-black/10 dark:border-white/10 shadow-lg ${
                  isMine ? 'right-0' : 'left-0'
                }`}
              >
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      onReact(message.id, emoji);
                      setReactOpen(false);
                    }}
                    className="w-8 h-8 rounded-lg hover:bg-black/8 dark:hover:bg-white/10 text-base flex items-center justify-center cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}

            {menuOpen && (
              <div
                className={`absolute bottom-9 z-30 w-44 py-1 rounded-xl bg-white dark:bg-[#233138] border border-black/10 dark:border-white/10 shadow-xl text-xs font-medium ${
                  isMine ? 'right-0' : 'left-0'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onReply(message);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 text-[#111B21] dark:text-[#E9EDEF] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <Reply className="w-3.5 h-3.5" />
                  <span>Reply</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleStar(message.id);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 text-[#111B21] dark:text-[#E9EDEF] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <Star className="w-3.5 h-3.5" />
                  <span>{message.starred ? 'Unstar message' : 'Star message'}</span>
                </button>
                {message.content && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(message.content);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1200);
                      setMenuOpen(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 text-[#111B21] dark:text-[#E9EDEF] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copied ? 'Copied' : 'Copy text'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onDelete(message.id, 'me');
                    setMenuOpen(false);
                  }}
                  className="w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 text-red-600 dark:text-red-400 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete for me</span>
                </button>
                {isMine && (
                  <button
                    type="button"
                    onClick={() => {
                      onDelete(message.id, 'everyone');
                      setMenuOpen(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 text-red-600 dark:text-red-400 hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete for everyone</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
