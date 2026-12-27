import { useState, type FormEvent } from 'react';
import { Check, Copy, Search, UserPlus, X, AlertCircle } from 'lucide-react';
import type { UserPublic } from '../types';
import { Avatar } from './Avatar';
import { addContactAndEnsureChat, isValidNxUid, lookupUserByNxUid } from '../services/firebaseChatService';
import { lookupOfflineUserByUid, saveOfflineContact } from '../utils/offlineStore';

interface AddContactModalProps {
  currentUserId: string;
  myUid: string;
  onClose: () => void;
  onContactAdded: (contact: UserPublic) => void;
}

export function AddContactModal({
  currentUserId,
  myUid,
  onClose,
  onContactAdded,
}: AddContactModalProps) {
  const [uidInput, setUidInput] = useState('');
  const [nickname, setNickname] = useState('');
  const [foundUser, setFoundUser] = useState<UserPublic | null>(null);
  const [isSelf, setIsSelf] = useState(false);
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedMyUid, setCopiedMyUid] = useState(false);

  async function handleLookup(e: FormEvent) {
    e.preventDefault();
    const cleaned = uidInput.trim().toUpperCase();
    if (!cleaned) return;
    setError(null);
    setFoundUser(null);
    setIsSelf(false);
    setSearching(true);

    try {
      if (cleaned === myUid.toUpperCase()) {
        setIsSelf(true);
        setFoundUser({
          id: currentUserId,
          uid: myUid,
          name: 'You',
          bio: '',
          avatarUrl: null,
          online: true,
          lastSeen: Date.now(),
        });
        return;
      }

      if (!isValidNxUid(cleaned)) {
        setError('Please enter a valid UID formatted like NX-XXXX-XXXX.');
        return;
      }

      const matched = await lookupUserByNxUid(cleaned).catch(async () => {
        return await lookupOfflineUserByUid(cleaned);
      });

      if (!matched) {
        setError('No registered NexChat user was found with that UID.');
        return;
      }

      setFoundUser(matched);
      if (matched.id === currentUserId) {
        setIsSelf(true);
      }
    } catch {
      setError('Could not search UID right now. Check your internet connection.');
    } finally {
      setSearching(false);
    }
  }

  async function handleAddContact() {
    if (!foundUser || isSelf) return;
    setAdding(true);
    setError(null);
    const customName = nickname.trim() || undefined;
    try {
      await addContactAndEnsureChat(currentUserId, foundUser, customName);
      const savedPeer: UserPublic = {
        ...foundUser,
        name: customName || foundUser.name,
      };
      await saveOfflineContact(currentUserId, savedPeer, customName || null);
      onContactAdded(savedPeer);
      onClose();
    } catch {
      setError('Could not save contact to Firestore. Please try again.');
    } finally {
      setAdding(false);
    }
  }

  function handleCopyMyUid() {
    void navigator.clipboard.writeText(myUid);
    setCopiedMyUid(true);
    setTimeout(() => setCopiedMyUid(false), 1800);
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-[#111B21] rounded-2xl border border-black/8 dark:border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-black/8 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <UserPlus className="w-5 h-5 text-[#008069] dark:text-[#00A884]" />
            <h2 className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF]">
              Add Contact by UID
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Your own UID card */}
          <div className="p-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#54656F] dark:text-[#8696A0]">
                Your Personal UID
              </p>
              <p className="text-sm font-mono font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate mt-0.5">
                {myUid}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyMyUid}
              className="shrink-0 h-9 px-3 rounded-lg bg-white dark:bg-[#111B21] border border-black/10 dark:border-white/10 text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF] flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              {copiedMyUid ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#00A884]" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy UID</span>
                </>
              )}
            </button>
          </div>

          <form onSubmit={handleLookup} className="space-y-3">
            <label
              htmlFor="contact-uid-input"
              className="block text-xs font-semibold text-[#54656F] dark:text-[#8696A0]"
            >
              Enter Friend&apos;s UID
            </label>
            <div className="flex gap-2">
              <input
                id="contact-uid-input"
                type="text"
                value={uidInput}
                onChange={(e) => setUidInput(e.target.value.toUpperCase())}
                placeholder="NX-XXXX-XXXX"
                autoFocus
                className="flex-1 h-11 px-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] font-mono text-sm text-[#111B21] dark:text-[#E9EDEF] placeholder:text-[#667781] border border-transparent focus:border-[#00A884] focus:bg-white dark:focus:bg-[#111B21] focus:outline-none"
              />
              <button
                type="submit"
                disabled={searching || !uidInput.trim()}
                className="h-11 px-4 rounded-xl bg-[#008069] hover:bg-[#016B57] disabled:opacity-50 text-white text-sm font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Search className="w-4 h-4" />
                <span>{searching ? 'Finding...' : 'Find'}</span>
              </button>
            </div>
          </form>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {foundUser && (
            <div className="p-4 rounded-xl border border-black/10 dark:border-white/10 bg-[#F8F9FA] dark:bg-[#182229] space-y-4">
              <div className="flex items-center gap-3.5">
                <Avatar
                  name={foundUser.name}
                  uid={foundUser.uid}
                  avatarUrl={foundUser.avatarUrl}
                  online={foundUser.online}
                  showOnlineDot
                  size="lg"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-[#111B21] dark:text-[#E9EDEF] truncate">
                    {foundUser.name}
                  </p>
                  <p className="text-xs font-mono text-[#008069] dark:text-[#00A884] mt-0.5">
                    {foundUser.uid}
                  </p>
                  <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate mt-1">
                    {foundUser.bio}
                  </p>
                </div>
              </div>

              {isSelf ? (
                <p className="text-xs text-amber-700 dark:text-amber-300 font-medium">
                  This is your own UID. Share it with someone else so they can message you!
                </p>
              ) : (
                <>
                  <div>
                    <label
                      htmlFor="contact-nickname"
                      className="block text-xs font-medium text-[#54656F] dark:text-[#8696A0] mb-1"
                    >
                      Custom Nickname (Optional)
                    </label>
                    <input
                      id="contact-nickname"
                      type="text"
                      value={nickname}
                      onChange={(e) => setNickname(e.target.value)}
                      placeholder={foundUser.name}
                      className="w-full h-10 px-3 rounded-lg bg-white dark:bg-[#111B21] border border-black/10 dark:border-white/10 text-sm text-[#111B21] dark:text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddContact}
                    disabled={adding}
                    className="w-full h-11 rounded-xl bg-[#008069] hover:bg-[#016B57] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>{adding ? 'Adding...' : 'Add Contact & Start Chat'}</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
