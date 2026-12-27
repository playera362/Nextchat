import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Unlink,
  X,
} from 'lucide-react';
import type { VaultCategory, VaultEntry } from '../types';
import {
  NEXCHAT_SUBFOLDERS,
  downloadAndSaveToDevice,
  getLinkedDeviceFolderName,
  linkDeviceFolder,
  listVaultFiles,
  supportsDeviceDirectoryPicker,
  unlinkDeviceFolder,
} from '../utils/localVault';
import { formatChatListTime, formatFileSize } from '../utils/format';

interface StorageVaultModalProps {
  onClose: () => void;
}

export function StorageVaultModal({ onClose }: StorageVaultModalProps) {
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [activeFolder, setActiveFolder] = useState<'All' | VaultCategory>('All');
  const [linkedFolder, setLinkedFolder] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);

  const canPickFolder = supportsDeviceDirectoryPicker();

  async function refresh() {
    const [files, dirName] = await Promise.all([
      listVaultFiles(),
      getLinkedDeviceFolderName(),
    ]);
    setEntries(files);
    setLinkedFolder(dirName ? `${dirName}/NexChat` : null);
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function handleLinkFolder() {
    setLinking(true);
    setNotice(null);
    try {
      const { folderName } = await linkDeviceFolder();
      setLinkedFolder(folderName);
      setNotice(`Created NexChat folders inside ${folderName} (Media, Videos, Documents, Voice, Data, Obb).`);
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setNotice(err instanceof Error ? err.message : 'Could not link device folder.');
      }
    } finally {
      setLinking(false);
    }
  }

  async function handleUnlinkFolder() {
    await unlinkDeviceFolder();
    setLinkedFolder(null);
    setNotice('Device folder unlinked. Files still stay saved in the app vault.');
  }

  async function handleExportEntry(entry: VaultEntry) {
    try {
      await downloadAndSaveToDevice(
        null,
        entry.fileName,
        entry.mimeType,
        entry.fileId,
        entry.size
      );
      setNotice(`Saved "${entry.fileName}" to mobile Downloads & NexChat folders.`);
    } catch {
      setNotice(`"${entry.fileName}" is indexed from a large stream; download it directly from the chat message.`);
    }
  }

  const filtered =
    activeFolder === 'All' ? entries : entries.filter((e) => e.category === activeFolder);
  const totalBytes = entries.reduce((sum, e) => sum + e.size, 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[90dvh] flex flex-col bg-white dark:bg-[#111B21] rounded-2xl border border-black/10 dark:border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-black/8 dark:border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-5 h-5 text-[#008069] dark:text-[#00A884]" />
            <div>
              <h2 className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF]">
                NexChat Folder & Saved Files
              </h2>
              <p className="text-[11px] font-mono text-[#667781] dark:text-[#8696A0]">
                {entries.length} files stored · {formatFileSize(totalBytes)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close storage vault"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[#54656F] hover:bg-black/5 dark:hover:bg-white/5"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto touch-pan-y overscroll-y-contain p-5 space-y-5">
          {/* Device Folder Integration */}
          <div className="p-4 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                  Device Storage Folder
                </p>
                <p className="text-xs text-[#667781] dark:text-[#8696A0] mt-0.5 leading-relaxed">
                  {linkedFolder
                    ? `Linked to "${linkedFolder}" with Media, Videos, Documents, Voice, Data & Obb subfolders.`
                    : canPickFolder
                      ? 'Select a folder on your device (e.g. Downloads or Android media) to automatically create a NexChat folder and save all downloaded videos & files there.'
                      : 'All downloaded & sent files are saved inside NexChat’s multi-file offline vault and your phone’s Downloads folder.'}
                </p>
              </div>
              <FolderOpen className="w-5 h-5 text-[#008069] dark:text-[#00A884] shrink-0" />
            </div>

            {canPickFolder && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={linking}
                  onClick={() => void handleLinkFolder()}
                  className="h-9 px-3.5 rounded-xl bg-[#008069] hover:bg-[#016B57] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4" />
                  <span>
                    {linking
                      ? 'Creating Folders...'
                      : linkedFolder
                        ? 'Change Device Folder'
                        : 'Create NexChat Folder on Device'}
                  </span>
                </button>
                {linkedFolder && (
                  <button
                    type="button"
                    onClick={() => void handleUnlinkFolder()}
                    className="h-9 px-3 rounded-xl bg-white dark:bg-[#111B21] border border-black/10 dark:border-white/10 text-xs font-semibold text-[#54656F] dark:text-[#8696A0] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>Unlink</span>
                  </button>
                )}
              </div>
            )}

            {notice && (
              <div className="flex items-start gap-2 text-xs text-[#008069] dark:text-[#00A884] font-medium pt-1">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{notice}</span>
              </div>
            )}
          </div>

          {/* Subfolder Filter Tabs */}
          <div className="flex flex-wrap gap-1.5">
            {(['All', ...NEXCHAT_SUBFOLDERS] as const).map((cat) => {
              const count =
                cat === 'All'
                  ? entries.length
                  : entries.filter((e) => e.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setActiveFolder(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    activeFolder === cat
                      ? 'bg-[#008069] text-white'
                      : 'bg-[#F0F2F5] dark:bg-[#202C33] text-[#54656F] dark:text-[#8696A0] hover:text-[#111B21] dark:hover:text-[#E9EDEF]'
                  }`}
                >
                  {cat} ({count})
                </button>
              );
            })}
          </div>

          {/* Saved Files List */}
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#667781] dark:text-[#8696A0]">
              No files saved in {activeFolder === 'All' ? 'NexChat' : `NexChat/${activeFolder}`} yet.
              Every video, image, voice note, and document you send or download will appear here.
            </div>
          ) : (
            <div className="space-y-2">
              {filtered.map((entry) => (
                <div
                  key={entry.fileId}
                  className="p-3 rounded-xl bg-[#F8F9FA] dark:bg-[#182229] border border-black/6 dark:border-white/8 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs sm:text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                      {entry.fileName}
                    </p>
                    <p className="text-[11px] font-mono text-[#667781] dark:text-[#8696A0] mt-0.5">
                      NexChat/{entry.category} · {formatFileSize(entry.size)} ·{' '}
                      {formatChatListTime(entry.savedAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleExportEntry(entry)}
                    title="Save to Mobile / Downloads"
                    className="h-9 px-3 rounded-lg bg-white dark:bg-[#202C33] border border-black/10 dark:border-white/10 text-xs font-semibold text-[#008069] dark:text-[#00A884] flex items-center gap-1.5 hover:bg-[#008069] hover:text-white transition-colors shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Save</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
