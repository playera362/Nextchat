import { useEffect, useState } from 'react';
import {
  Check,
  Download,
  Loader2,
  LogOut,
  ShieldCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AuthUser, ChatMessage, ChatThread, GroupInfo, GroupMember, UserPublic } from '../types';
import { Avatar } from './Avatar';
import {
  addGroupMembersChunked,
  fetchGroupMembers,
  isValidNxUid,
  lookupUserByNxUid,
  normalizeNxUid,
  removeOrLeaveGroupDoc,
} from '../services/firebaseChatService';
import { formatFileSize } from '../utils/format';
import { downloadAndSaveToDevice } from '../utils/localVault';
import { apiUrl } from '../utils/apiConfig';

interface GroupInfoDrawerProps {
  group: GroupInfo;
  currentUser: AuthUser;
  threads: ChatThread[];
  sharedFiles: ChatMessage[];
  onClose: () => void;
  onLeftGroup: (groupId: string) => void;
  onNotice: (msg: string) => void;
}

export function GroupInfoDrawer({
  group,
  currentUser,
  threads,
  sharedFiles,
  onClose,
  onLeftGroup,
  onNotice,
}: GroupInfoDrawerProps) {
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [showAddMember, setShowAddMember] = useState(false);
  const [uidInput, setUidInput] = useState('');
  const [addingBusy, setAddingBusy] = useState(false);
  const [leavingBusy, setLeavingBusy] = useState(false);

  const isAdmin = group.ownerId === currentUser.id || group.myRole === 'admin';

  async function refreshMembers() {
    setLoadingMembers(true);
    try {
      const list = await fetchGroupMembers(group.id);
      setMembers(list);
    } catch {
      onNotice('Could not load group members.');
    } finally {
      setLoadingMembers(false);
    }
  }

  useEffect(() => {
    void refreshMembers();
  }, [group.id]);

  async function handleAddMember(user: UserPublic) {
    setAddingBusy(true);
    try {
      await addGroupMembersChunked(group.id, [user]);
      await refreshMembers();
      onNotice(`${user.name} added to group`);
    } catch {
      onNotice('Could not add member.');
    } finally {
      setAddingBusy(false);
    }
  }

  async function handleAddByUid() {
    const cleaned = normalizeNxUid(uidInput);
    if (!isValidNxUid(cleaned)) {
      onNotice('Enter a valid UID like NX-XXXX-XXXX');
      return;
    }
    setAddingBusy(true);
    try {
      const user = await lookupUserByNxUid(cleaned);
      if (!user) {
        onNotice('No user found with that UID.');
        return;
      }
      if (members.some((m) => m.userId === user.id)) {
        onNotice('User is already in this group.');
        return;
      }
      await addGroupMembersChunked(group.id, [user]);
      setUidInput('');
      await refreshMembers();
      onNotice(`${user.name} added to group`);
    } catch {
      onNotice('Could not add member right now.');
    } finally {
      setAddingBusy(false);
    }
  }

  async function handleRemoveMember(member: GroupMember) {
    try {
      await removeOrLeaveGroupDoc(group.id, member.userId, members.length || group.memberCount);
      await refreshMembers();
      onNotice(`${member.name} removed`);
    } catch {
      onNotice('Could not remove member.');
    }
  }

  async function handleLeaveGroup() {
    setLeavingBusy(true);
    try {
      await removeOrLeaveGroupDoc(group.id, currentUser.id, members.length || group.memberCount);
      onLeftGroup(group.id);
      onClose();
    } catch {
      onNotice('Could not leave group right now.');
    } finally {
      setLeavingBusy(false);
    }
  }

  const memberIds = new Set(members.map((m) => m.userId));
  const addableContacts = threads
    .map((t) => t.peer)
    .filter((p) => p.id !== currentUser.id && !memberIds.has(p.id));

  return (
    <aside className="fixed inset-0 z-30 lg:static lg:w-80 shrink-0 bg-white dark:bg-[#111B21] border-l border-black/8 dark:border-white/8 flex flex-col overflow-hidden">
      <div className="px-4 py-3.5 border-b border-black/8 dark:border-white/8 flex items-center justify-between">
        <h2 className="text-sm font-bold text-[#111B21] dark:text-[#E9EDEF]">
          Group Info
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="w-9 h-9 rounded-lg flex items-center justify-center text-[#667781] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto touch-pan-y overscroll-y-contain p-5 space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="w-20 h-20 rounded-full bg-[#008069] text-white flex items-center justify-center shadow-sm">
            <Users className="w-9 h-9" />
          </div>
          <h3 className="text-lg font-bold text-[#111B21] dark:text-[#E9EDEF] mt-3">
            {group.name}
          </h3>
          <p className="text-xs font-mono text-[#008069] dark:text-[#00A884] mt-0.5">
            Group · {members.length || group.memberCount} member{(members.length || group.memberCount) === 1 ? '' : 's'}
          </p>
          {group.description && (
            <p className="text-xs text-[#667781] dark:text-[#8696A0] mt-2">
              {group.description}
            </p>
          )}
        </div>

        {/* Members Section */}
        <div className="pt-4 border-t border-black/8 dark:border-white/8 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-[#54656F] dark:text-[#8696A0]">
              Members ({members.length || group.memberCount})
            </p>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowAddMember((v) => !v)}
                className="text-xs font-semibold text-[#008069] dark:text-[#00A884] flex items-center gap-1 hover:underline cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{showAddMember ? 'Done' : 'Add Member'}</span>
              </button>
            )}
          </div>

          {showAddMember && isAdmin && (
            <div className="p-3 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] space-y-2.5">
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={uidInput}
                  onChange={(e) => setUidInput(e.target.value.toUpperCase())}
                  placeholder="NX-XXXX-XXXX"
                  className="flex-1 h-9 px-2.5 rounded-lg bg-white dark:bg-[#111B21] font-mono text-xs text-[#111B21] dark:text-[#E9EDEF] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={addingBusy || !uidInput.trim()}
                  onClick={() => void handleAddByUid()}
                  className="h-9 px-3 rounded-lg bg-[#008069] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  Add
                </button>
              </div>
              {addableContacts.length > 0 && (
                <div className="max-h-36 overflow-y-auto space-y-1">
                  {addableContacts.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      disabled={addingBusy}
                      onClick={() => void handleAddMember(c)}
                      className="w-full p-2 rounded-lg bg-white dark:bg-[#111B21] hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <span className="text-xs font-medium text-[#111B21] dark:text-[#E9EDEF] truncate">
                        {c.name}
                      </span>
                      <span className="text-[11px] font-semibold text-[#008069] dark:text-[#00A884] flex items-center gap-1 shrink-0">
                        <Check className="w-3 h-3" /> Add
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {loadingMembers ? (
            <div className="py-4 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-[#008069]" />
            </div>
          ) : (
            <div className="space-y-2">
              {members.map((m) => {
                const isSelf = m.userId === currentUser.id;
                const canRemove = isAdmin && !isSelf && m.userId !== group.ownerId;
                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2.5 p-2 rounded-xl bg-[#F8F9FA] dark:bg-[#182229]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        name={m.name}
                        uid={m.uid}
                        avatarUrl={m.avatarUrl}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                          {isSelf ? `${m.name} (You)` : m.name}
                        </p>
                        <p className="text-[10.5px] font-mono text-[#667781] dark:text-[#8696A0]">
                          {m.uid}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {m.role === 'admin' && (
                        <span className="px-2 py-0.5 rounded-md bg-[#008069]/12 text-[#008069] dark:text-[#00A884] text-[10px] font-semibold flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3" />
                          Admin
                        </span>
                      )}
                      {canRemove && (
                        <button
                          type="button"
                          onClick={() => void handleRemoveMember(m)}
                          title="Remove member"
                          className="w-7 h-7 rounded-lg flex items-center justify-center text-red-500 hover:bg-red-500/10 cursor-pointer"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Shared Files */}
        <div className="pt-4 border-t border-black/8 dark:border-white/8 space-y-2.5">
          <p className="text-xs font-semibold text-[#54656F] dark:text-[#8696A0]">
            Shared Files ({sharedFiles.length})
          </p>
          {sharedFiles.length === 0 ? (
            <p className="text-xs text-[#667781] dark:text-[#8696A0]">
              No files shared in this group yet.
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

        {/* Leave Group */}
        <div className="pt-4 border-t border-black/8 dark:border-white/8">
          <button
            type="button"
            disabled={leavingBusy}
            onClick={() => void handleLeaveGroup()}
            className="w-full h-10 rounded-xl border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{leavingBusy ? 'Leaving...' : 'Leave Group'}</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
