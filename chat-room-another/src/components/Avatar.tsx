import { useState } from 'react';

interface AvatarProps {
  src?: string;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  online?: boolean;
  isGroup?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-7 w-7 text-[11px]',
  sm: 'h-9 w-9 text-xs',
  md: 'h-11 w-11 text-sm',
  lg: 'h-16 w-16 text-lg',
};

const DOT_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-2 w-2 right-0 bottom-0',
  sm: 'h-2.5 w-2.5 right-0 bottom-0',
  md: 'h-3 w-3 right-0 bottom-0',
  lg: 'h-3.5 w-3.5 right-0.5 bottom-0.5',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function Avatar({ src, name, size = 'md', online = false }: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className={`relative shrink-0 ${SIZE_CLASSES[size]}`}>
      {src && !imgFailed ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full rounded-full object-cover ring-1 ring-slate-900/10 dark:ring-white/10"
        />
      ) : (
        <div
          aria-hidden="true"
          className="flex h-full w-full items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-sky-500 font-semibold text-white ring-1 ring-slate-900/10 dark:ring-white/10"
        >
          {getInitials(name)}
        </div>
      )}
      {online && (
        <span
          title="Đang trực tuyến"
          aria-label="Đang trực tuyến"
          className={`absolute rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-950 ${DOT_CLASSES[size]}`}
        />
      )}
    </div>
  );
}
