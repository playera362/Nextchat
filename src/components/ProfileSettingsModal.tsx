import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Camera,
  Check,
  Copy,
  HardDrive,
  LogOut,
  Moon,
  Sun,
  UserCheck,
  X,
} from 'lucide-react';
import type { AuthUser } from '../types';
import { Avatar } from './Avatar';
import { updateUserProfileDoc } from '../services/firebaseChatService';
import { uploadFileInChunks } from '../utils/fileUploader';
import { updateOfflineAccountProfile } from '../utils/offlineStore';
import { saveFileToNexChatVault } from '../utils/localVault';

interface ProfileSettingsModalProps {
  currentUser: AuthUser;
  darkMode: boolean;
  onToggleDark: () => void;
  onUserUpdated: (user: AuthUser) => void;
  onOpenVault: () => void;
  onLogout: () => void;
  onClose: () => void;
}

export function ProfileSettingsModal({
  currentUser,
  darkMode,
  onToggleDark,
  onUserUpdated,
  onOpenVault,
  onLogout,
  onClose,
}: ProfileSettingsModalProps) {
  const [name, setName] = useState(currentUser.name);
  const [bio, setBio] = useState(currentUser.bio);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await updateUserProfileDoc(currentUser.id, {
        name: name.trim(),
        bio: bio.trim(),
      });
      const updated: AuthUser = { ...currentUser, name: name.trim(), bio: bio.trim() };
      await updateOfflineAccountProfile(updated);
      onUserUpdated(updated);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAvatarChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    setErrorMsg(null);
    try {
      const uploaded = await uploadFileInChunks(file, file.name, file.type);
      void saveFileToNexChatVault(file, file.name, file.type || 'image/jpeg', uploaded.fileId);
      const avatarPath = `/api/files/${encodeURIComponent(uploaded.fileId)}/download?inline=1&ticket=${encodeURIComponent(uploaded.ticket)}`;
      await updateUserProfileDoc(currentUser.id, {
        name: name.trim() || currentUser.name,
        bio: bio.trim() || currentUser.bio,
        avatarUrl: avatarPath,
      });
      const updated: AuthUser = { ...currentUser, avatarUrl: avatarPath };
      await updateOfflineAccountProfile(updated);
      onUserUpdated(updated);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1800);
    } catch {
      setErrorMsg('Failed to upload avatar photo. Please check your connection.');
    } finally {
      setUploadingAvatar(false);
      e.target.value = '';
    }
  }

  function handleCopyUid() {
    void navigator.clipboard.writeText(currentUser.uid);
    setCopiedUid(true);
    setTimeout(() => setCopiedUid(false), 1800);
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto touch-pan-y overscroll-y-contain bg-white dark:bg-[#111B21] rounded-2xl border border-black/10 dark:border-white/10 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 bg-white dark:bg-[#111B21] border-b border-black/8 dark:border-white/10">
          <h2 className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF]">
            Profile &amp; Account
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-6">
          {/* Avatar + UID Banner */}
          <div className="flex flex-col sm:flex-row items-center gap-4">
            <div className="relative">
              <Avatar
                name={currentUser.name}
                uid={currentUser.uid}
                avatarUrl={currentUser.avatarUrl}
                size="xl"
              />
              <label className="absolute right-0 bottom-0 w-8 h-8 rounded-full bg-[#008069] hover:bg-[#016B57] text-white flex items-center justify-center ring-2 ring-white dark:ring-[#111B21] cursor-pointer">
                <Camera className="w-4 h-4" />
                <input
                  type="file"
                  accept="image/*"
                  disabled={uploadingAvatar}
                  onChange={handleAvatarChange}
                  className="hidden"
                />
              </label>
            </div>
            <div className="flex-1 min-w-0 text-center sm:text-left">
              <p className="text-lg font-bold text-[#111B21] dark:text-[#E9EDEF] truncate">
                {currentUser.name}
              </p>
              <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate">
                {currentUser.email}
              </p>
              <div className="mt-2 inline-flex items-center gap-2 p-2 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33]">
                <span className="text-xs text-[#667781] dark:text-[#8696A0]">UID:</span>
                <span className="text-xs font-mono font-bold text-[#008069] dark:text-[#00A884]">
                  {currentUser.uid}
                </span>
                <button
                  type="button"
                  onClick={handleCopyUid}
                  className="px-2 py-1 rounded-md bg-white dark:bg-[#111B21] text-[11px] font-semibold text-[#111B21] dark:text-[#E9EDEF] border border-black/10 dark:border-white/10 flex items-center gap-1 cursor-pointer"
                >
                  {copiedUid ? <Check className="w-3 h-3 text-[#00A884]" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedUid ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          </div>

          {errorMsg && (
            <p className="text-xs text-red-600 dark:text-red-400">{errorMsg}</p>
          )}

          {/* Edit Name & Bio */}
          <form onSubmit={handleSaveProfile} className="space-y-3 pt-4 border-t border-black/8 dark:border-white/10">
            <div>
              <label className="block text-xs font-semibold text-[#54656F] dark:text-[#8696A0] mb-1">
                Display Name
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full h-10 px-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]/50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#54656F] dark:text-[#8696A0] mb-1">
                About / Bio
              </label>
              <input
                type="text"
                maxLength={140}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                className="w-full h-10 px-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]/50"
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-xs text-[#008069] dark:text-[#00A884] font-medium">
                {savedNotice ? 'Profile saved' : uploadingAvatar ? 'Uploading photo...' : ''}
              </span>
              <button
                type="submit"
                disabled={saving}
                className="h-10 px-4 rounded-xl bg-[#008069] hover:bg-[#016B57] text-white text-xs font-semibold cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>

          {/* Theme Toggle */}
          <div className="pt-4 border-t border-black/8 dark:border-white/10 flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                Appearance
              </p>
              <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                Switch between Light and Dark NexChat themes
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleDark}
              className="h-10 px-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF] flex items-center gap-2 hover:bg-black/8 dark:hover:bg-white/10 cursor-pointer shrink-0"
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
              <span>{darkMode ? 'Light Mode' : 'Dark Mode'}</span>
            </button>
          </div>

          {/* Device Folder & Storage Vault */}
          <div className="pt-4 border-t border-black/8 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                NexChat Folder &amp; Device Storage
              </p>
              <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                Manage saved Media, Videos, Data, Obb &amp; Downloads on mobile
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenVault();
              }}
              className="h-10 px-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF] flex items-center gap-1.5 hover:bg-black/8 dark:hover:bg-white/10 cursor-pointer shrink-0"
            >
              <HardDrive className="w-4 h-4 text-[#008069] dark:text-[#00A884]" />
              <span>Open Folder</span>
            </button>
          </div>

          {/* Active Firebase Session + Sign Out */}
          <div className="pt-4 border-t border-black/8 dark:border-white/10 space-y-3">
            <div className="p-2.5 rounded-xl flex items-center justify-between gap-3 bg-[#00A884]/12 border border-[#00A884]/40">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar
                  name={currentUser.name}
                  uid={currentUser.uid}
                  avatarUrl={currentUser.avatarUrl}
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                    {currentUser.name}
                  </p>
                  <p className="text-[11px] font-mono text-[#667781] dark:text-[#8696A0] truncate">
                    {currentUser.uid} · {currentUser.email}
                  </p>
                </div>
              </div>
              <UserCheck className="w-4 h-4 text-[#00A884] shrink-0" />
            </div>

            <button
              type="button"
              onClick={onLogout}
              className="w-full h-10 rounded-xl border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 text-xs font-semibold flex items-center justify-center gap-2 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Log Out Account</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
