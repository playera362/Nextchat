import { useEffect, useState } from 'react';
import { getAvatarColorClass, getInitials } from '../utils/format';
import { resolveMediaUrl } from '../utils/apiConfig';

interface AvatarProps {
  name: string;
  uid?: string;
  avatarUrl?: string | null;
  online?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  showOnlineDot?: boolean;
}

const SIZE_CLASSES = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-24 h-24 text-2xl',
};

const DOT_CLASSES = {
  xs: 'w-2 h-2 right-0 bottom-0',
  sm: 'w-2.5 h-2.5 right-0 bottom-0',
  md: 'w-3 h-3 right-0 bottom-0',
  lg: 'w-3.5 h-3.5 right-0.5 bottom-0.5',
  xl: 'w-4 h-4 right-1 bottom-1',
};

export function Avatar({
  name,
  uid,
  avatarUrl,
  online = false,
  size = 'md',
  showOnlineDot = false,
}: AvatarProps) {
  const [imgError, setImgError] = useState(false);
  const resolvedAvatarUrl = resolveMediaUrl(avatarUrl);
  useEffect(() => {
    setImgError(false);
  }, [resolvedAvatarUrl]);
  const colorClass = getAvatarColorClass(uid || name);

  return (
    <div className={`relative shrink-0 inline-flex items-center justify-center rounded-full select-none ${SIZE_CLASSES[size]}`}>
      {resolvedAvatarUrl && !imgError ? (
        <img
          src={resolvedAvatarUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover rounded-full bg-slate-200 dark:bg-slate-700"
        />
      ) : (
        <div
          className={`w-full h-full rounded-full flex items-center justify-center font-semibold tracking-tight ${colorClass}`}
          aria-label={name}
        >
          {getInitials(name)}
        </div>
      )}

      {showOnlineDot && online && (
        <span
          title="Online"
          className={`absolute rounded-full bg-[#00A884] ring-2 ring-white dark:ring-[#111B21] ${DOT_CLASSES[size]}`}
        />
      )}
    </div>
  );
}
