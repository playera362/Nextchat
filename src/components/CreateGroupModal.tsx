import { useState, type FormEvent } from 'react';
import { Check, Loader2, Search, UserPlus, Users, X } from 'lucide-react';
import type { AuthUser, ChatThread, GroupInfo, UserPublic } from '../types';
import { Avatar } from './Avatar';
import {
  createGroupDoc,
  isValidNxUid,
  lookupUserByNxUid,
  normalizeNxUid,
} from '../services/firebaseChatService';

interface CreateGroupModalProps {
  currentUser: AuthUser;
  threads: ChatThread[];
  onClose: () => void;
  onGroupCreated: (group: GroupInfo) => void;
}

export function CreateGroupModal({
  currentUser,
  threads,
  onClose,
  onGroupCreated,
}: CreateGroupModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [filterText, setFilterText] = useState('');
  const [uidInput, setUidInput] = useState('');
  const [selectedMap, setSelectedMap] = useState<Map<string, UserPublic>>(new Map());
  const [extraPeers, setExtraPeers] = useState<UserPublic[]>([]);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const availablePeers: UserPublic[] = [];
  const seenIds = new Set<string>();
  for (const t of threads) {
    if (!seenIds.has(t.peer.id) && t.peer.id !== currentUser.id) {
      seenIds.add(t.peer.id);
      availablePeers.push(t.peer);
    }
  }
  for (const p of extraPeers) {
    if (!seenIds.has(p.id) && p.id !== currentUser.id) {
      seenIds.add(p.id);
      availablePeers.push(p);
    }
  }

  const filteredPeers = availablePeers.filter((p) => {
    const q = filterText.trim().toLowerCase();
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || p.uid.toLowerCase().includes(q);
  });

  function togglePeer(peer: UserPublic) {
    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (next.has(peer.id)) {
        next.delete(peer.id);
      } else {
        next.set(peer.id, peer);
      }
      return next;
    });
  }

  async function handleAddByUid() {
    const normalized = normalizeNxUid(uidInput);
    setError(null);
    if (!isValidNxUid(normalized)) {
      setError('Enter a valid UID like NX-4821-ABCD');
      return;
    }
    if (normalized === currentUser.uid) {
      setError('You are automatically the group admin.');
      return;
    }
    setLookupBusy(true);
    try {
      const found = await lookupUserByNxUid(normalized);
      if (!found) {
        setError('No account found with that UID.');
        return;
      }
      setExtraPeers((prev) => (prev.some((x) => x.id === found.id) ? prev : [found, ...prev]));
      setSelectedMap((prev) => {
        const next = new Map(prev);
        next.set(found.id, found);
        return next;
      });
      setUidInput('');
    } catch {
      setError('Could not look up UID right now.');
    } finally {
      setLookupBusy(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmed = name.trim();
    if (trimmed.length < 1) {
      setError('Please enter a group name.');
      return;
    }
    setCreating(true);
    try {
      const group = await createGroupDoc({
        owner: currentUser,
        name: trimmed,
        description: description.trim(),
        initialMembers: Array.from(selectedMap.values()),
      });
      onGroupCreated(group);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create group.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90dvh] flex flex-col bg-white dark:bg-[#111B21] rounded-2xl border border-black/10 dark:border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-black/8 dark:border-white/10 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#008069]/12 text-[#008069] dark:text-[#00A884] flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF]">
                Create New Group
              </h2>
              <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                Unlimited members and messages
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#54656F] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
            {error && (
              <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#54656F] dark:text-[#8696A0] mb-1">
                  Group Name *
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={60}
                  required
                  placeholder="e.g., Family, Squad, Team"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]/40"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#54656F] dark:text-[#8696A0] mb-1">
                  Group Description (optional)
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={200}
                  placeholder="What is this group about?"
                  className="w-full h-10 px-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]/40"
                />
              </div>
            </div>

            {/* Add by UID */}
            <div>
              <label className="block text-xs font-semibold text-[#54656F] dark:text-[#8696A0] mb-1">
                Add Member by UID (optional)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={uidInput}
                  onChange={(e) => setUidInput(e.target.value.toUpperCase())}
                  placeholder="NX-XXXX-XXXX"
                  className="flex-1 h-10 px-3 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] font-mono text-xs text-[#111B21] dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]/40"
                />
                <button
                  type="button"
                  disabled={lookupBusy || !uidInput.trim()}
                  onClick={() => void handleAddByUid()}
                  className="h-10 px-3.5 rounded-xl bg-[#008069]/12 dark:bg-[#00A884]/15 text-[#008069] dark:text-[#00A884] text-xs font-semibold flex items-center gap-1.5 hover:bg-[#008069]/20 disabled:opacity-50 cursor-pointer"
                >
                  {lookupBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <UserPlus className="w-3.5 h-3.5" />
                  )}
                  <span>Add</span>
                </button>
              </div>
            </div>

            {/* Selected Members Chips */}
            {selectedMap.size > 0 && (
              <div>
                <p className="text-xs font-semibold text-[#54656F] dark:text-[#8696A0] mb-1.5">
                  Selected ({selectedMap.size})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {Array.from(selectedMap.values()).map((peer) => (
                    <button
                      key={peer.id}
                      type="button"
                      onClick={() => togglePeer(peer)}
                      className="px-2.5 py-1 rounded-lg bg-[#008069]/12 dark:bg-[#00A884]/20 text-[#008069] dark:text-[#00A884] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>{peer.name}</span>
                      <X className="w-3 h-3" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Contact Selector */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-xs font-semibold text-[#54656F] dark:text-[#8696A0]">
                  Select from Contacts ({availablePeers.length})
                </p>
              </div>
              <div className="relative mb-2">
                <Search className="w-3.5 h-3.5 text-[#667781] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  placeholder="Filter contacts..."
                  className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-xs text-[#111B21] dark:text-[#E9EDEF] focus:outline-none"
                />
              </div>

              <div className="max-h-48 overflow-y-auto rounded-xl border border-black/8 dark:border-white/10 divide-y divide-black/5 dark:divide-white/5">
                {filteredPeers.length === 0 ? (
                  <p className="p-4 text-xs text-center text-[#667781] dark:text-[#8696A0]">
                    No contacts found. Add members by UID above or create the group first and add later.
                  </p>
                ) : (
                  filteredPeers.map((peer) => {
                    const isSelected = selectedMap.has(peer.id);
                    return (
                      <button
                        key={peer.id}
                        type="button"
                        onClick={() => togglePeer(peer)}
                        className="w-full px-3 py-2.5 flex items-center justify-between gap-3 hover:bg-[#F8F9FA] dark:hover:bg-[#202C33] text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar
                            name={peer.name}
                            uid={peer.uid}
                            avatarUrl={peer.avatarUrl}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                              {peer.name}
                            </p>
                            <p className="text-[11px] font-mono text-[#667781] dark:text-[#8696A0]">
                              {peer.uid}
                            </p>
                          </div>
                        </div>
                        <div
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'bg-[#008069] border-[#008069] text-white'
                              : 'border-black/20 dark:border-white/25'
                          }`}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5" />}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          <div className="px-5 py-3.5 border-t border-black/8 dark:border-white/10 flex items-center justify-end gap-2 shrink-0 bg-[#F8F9FA] dark:bg-[#182229]">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl text-xs font-semibold text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating || !name.trim()}
              className="h-10 px-5 rounded-xl bg-[#008069] hover:bg-[#016B57] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              {creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{creating ? 'Creating...' : 'Create Group'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
