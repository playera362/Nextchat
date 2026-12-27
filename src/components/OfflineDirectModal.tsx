import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Radio,
  Share2,
  Unlink,
  X,
  AlertCircle,
} from 'lucide-react';
import type { AuthUser, UserPublic } from '../types';
import { offlineP2PManager, type P2PPeerConnectionState } from '../utils/offlineP2P';
import { Avatar } from './Avatar';

interface OfflineDirectModalProps {
  currentUser: AuthUser;
  onPeerConnected: (peer: UserPublic) => void;
  onClose: () => void;
}

export function OfflineDirectModal({
  currentUser,
  onPeerConnected,
  onClose,
}: OfflineDirectModalProps) {
  const [tab, setTab] = useState<'host' | 'join'>('host');
  const [peers, setPeers] = useState<P2PPeerConnectionState[]>(() =>
    offlineP2PManager.getConnectedPeers()
  );
  const [inviteCode, setInviteCode] = useState('');
  const [answerInput, setAnswerInput] = useState('');
  const [joinInviteInput, setJoinInviteInput] = useState('');
  const [generatedReply, setGeneratedReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedCode, setCopiedCode] = useState<'invite' | 'reply' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    return offlineP2PManager.subscribe({
      onPeersChanged: (next) => setPeers(next),
    });
  }, []);

  async function handleGenerateInvite() {
    setBusy(true);
    setError(null);
    setStatusMsg(null);
    try {
      const code = await offlineP2PManager.createHostInvite(currentUser);
      setInviteCode(code);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invite code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleFinishHost() {
    if (!answerInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const peer = await offlineP2PManager.completeHostConnection(answerInput);
      onPeerConnected(peer);
      setAnswerInput('');
      setInviteCode('');
      setStatusMsg(`Connecting directly to ${peer.name}...`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid reply code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinAndCreateReply() {
    if (!joinInviteInput.trim()) return;
    setBusy(true);
    setError(null);
    setStatusMsg(null);
    try {
      const { answerCode, peer } = await offlineP2PManager.acceptInviteAndCreateReply(
        joinInviteInput,
        currentUser
      );
      setGeneratedReply(answerCode);
      onPeerConnected(peer);
      setStatusMsg(`Send this Reply Code back to ${peer.name} to open the offline channel.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid invite code.');
    } finally {
      setBusy(false);
    }
  }

  function copyText(text: string, which: 'invite' | 'reply') {
    void navigator.clipboard.writeText(text);
    setCopiedCode(which);
    setTimeout(() => setCopiedCode(null), 1800);
  }

  function shareText(text: string, title: string) {
    if (navigator.share) {
      void navigator.share({ title, text }).catch(() => {});
    } else {
      copyText(text, title.includes('Reply') ? 'reply' : 'invite');
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90dvh] flex flex-col bg-white dark:bg-[#111B21] rounded-2xl border border-black/10 dark:border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-black/8 dark:border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <Radio className="w-5 h-5 text-[#008069] dark:text-[#00A884]" />
            <div>
              <h2 className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF]">
                Offline Direct P2P Transfer
              </h2>
              <p className="text-[11px] text-[#667781] dark:text-[#8696A0]">
                Send text, videos & files directly on Wi-Fi/Hotspot without internet
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close offline direct modal"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#54656F] hover:bg-black/5 dark:hover:bg-white/5"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto touch-pan-y overscroll-y-contain p-5 space-y-5">
          {/* Active Connected Offline Peers */}
          {peers.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#54656F] dark:text-[#8696A0]">
                Direct Offline Devices ({peers.length})
              </p>
              {peers.map((p) => (
                <div
                  key={p.peer.id}
                  className="p-3 rounded-xl bg-[#00A884]/10 border border-[#00A884]/30 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar
                      name={p.peer.name}
                      uid={p.peer.uid}
                      avatarUrl={p.peer.avatarUrl}
                      online={p.status === 'connected'}
                      showOnlineDot
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#111B21] dark:text-[#E9EDEF] truncate">
                        {p.peer.name}
                      </p>
                      <p className="text-[11px] font-mono text-[#008069] dark:text-[#00A884]">
                        {p.peer.uid} · {p.status === 'connected' ? 'Direct P2P Connected' : 'Connecting...'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {p.status === 'connected' && (
                      <button
                        type="button"
                        onClick={() => {
                          onPeerConnected(p.peer);
                          onClose();
                        }}
                        className="h-8 px-2.5 rounded-lg bg-[#008069] hover:bg-[#016B57] text-white text-xs font-semibold cursor-pointer"
                      >
                        Chat
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => offlineP2PManager.disconnectPeer(p.peer.id)}
                      className="h-8 px-2.5 rounded-lg bg-white dark:bg-[#111B21] border border-black/10 text-xs font-semibold text-red-600 flex items-center gap-1 cursor-pointer"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Switch Mode */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#F0F2F5] dark:bg-[#202C33] rounded-xl">
            <button
              type="button"
              onClick={() => {
                setTab('host');
                setError(null);
              }}
              className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                tab === 'host'
                  ? 'bg-white dark:bg-[#111B21] text-[#111B21] dark:text-[#E9EDEF] shadow-xs'
                  : 'text-[#667781]'
              }`}
            >
              1. Create Link (Sender/Host)
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('join');
                setError(null);
              }}
              className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                tab === 'join'
                  ? 'bg-white dark:bg-[#111B21] text-[#111B21] dark:text-[#E9EDEF] shadow-xs'
                  : 'text-[#667781]'
              }`}
            >
              2. Join Link (Friend)
            </button>
          </div>

          {error && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {statusMsg && (
            <div className="p-3 rounded-xl bg-[#00A884]/12 border border-[#00A884]/30 text-xs font-medium text-[#008069] dark:text-[#00A884]">
              {statusMsg}
            </div>
          )}

          {tab === 'host' ? (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] space-y-2.5">
                <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                  Step 1: Generate Offline Invite Code
                </p>
                <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                  Connect both phones to the same mobile hotspot or Wi-Fi (no internet needed), generate a code, and share it via Quick Share / Bluetooth.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGenerateInvite()}
                  className="h-10 px-4 rounded-xl bg-[#008069] hover:bg-[#016B57] text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
                >
                  <Link2 className="w-4 h-4" />
                  <span>{busy ? 'Preparing...' : inviteCode ? 'Regenerate Invite Code' : 'Generate Invite Code'}</span>
                </button>

                {inviteCode && (
                  <div className="space-y-2 pt-1">
                    <textarea
                      readOnly
                      rows={3}
                      value={inviteCode}
                      className="w-full p-2.5 rounded-xl bg-white dark:bg-[#111B21] border border-black/10 dark:border-white/10 font-mono text-[11px] text-[#111B21] dark:text-[#E9EDEF]"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => copyText(inviteCode, 'invite')}
                        className="h-9 px-3 rounded-lg bg-white dark:bg-[#111B21] border border-black/10 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedCode === 'invite' ? <Check className="w-3.5 h-3.5 text-[#00A884]" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedCode === 'invite' ? 'Copied' : 'Copy Code'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => shareText(inviteCode, 'NexChat Offline Invite')}
                        className="h-9 px-3 rounded-lg bg-white dark:bg-[#111B21] border border-black/10 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>Share</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="p-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] space-y-2.5">
                <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                  Step 2: Paste Friend&apos;s Reply Code (NC2:...)
                </p>
                <textarea
                  rows={3}
                  value={answerInput}
                  onChange={(e) => setAnswerInput(e.target.value)}
                  placeholder="Paste NC2:... code returned by your friend"
                  className="w-full p-2.5 rounded-xl bg-white dark:bg-[#111B21] border border-black/10 dark:border-white/10 font-mono text-[11px] text-[#111B21] dark:text-[#E9EDEF]"
                />
                <button
                  type="button"
                  disabled={busy || !answerInput.trim()}
                  onClick={() => void handleFinishHost()}
                  className="h-10 px-4 rounded-xl bg-[#008069] hover:bg-[#016B57] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  Connect Offline Now
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] space-y-2.5">
                <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                  Step 1: Paste Host&apos;s Invite Code (NC1:...)
                </p>
                <textarea
                  rows={3}
                  value={joinInviteInput}
                  onChange={(e) => setJoinInviteInput(e.target.value)}
                  placeholder="Paste NC1:... invite code from your friend"
                  className="w-full p-2.5 rounded-xl bg-white dark:bg-[#111B21] border border-black/10 dark:border-white/10 font-mono text-[11px] text-[#111B21] dark:text-[#E9EDEF]"
                />
                <button
                  type="button"
                  disabled={busy || !joinInviteInput.trim()}
                  onClick={() => void handleJoinAndCreateReply()}
                  className="h-10 px-4 rounded-xl bg-[#008069] hover:bg-[#016B57] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {busy ? 'Generating Reply...' : 'Accept & Create Reply Code'}
                </button>
              </div>

              {generatedReply && (
                <div className="p-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] space-y-2.5">
                  <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                    Step 2: Send this Reply Code back to Host
                  </p>
                  <textarea
                    readOnly
                    rows={3}
                    value={generatedReply}
                    className="w-full p-2.5 rounded-xl bg-white dark:bg-[#111B21] border border-black/10 dark:border-white/10 font-mono text-[11px] text-[#111B21] dark:text-[#E9EDEF]"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => copyText(generatedReply, 'reply')}
                      className="h-9 px-3 rounded-lg bg-white dark:bg-[#111B21] border border-black/10 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedCode === 'reply' ? <Check className="w-3.5 h-3.5 text-[#00A884]" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedCode === 'reply' ? 'Copied' : 'Copy Reply'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => shareText(generatedReply, 'NexChat Offline Reply')}
                      className="h-9 px-3 rounded-lg bg-white dark:bg-[#111B21] border border-black/10 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
