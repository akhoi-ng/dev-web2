import { useEffect } from 'react';
import { Download, X } from 'lucide-react';
import type { Attachment } from '../types/chat';
import { formatFileSize } from '../utils/chatLogic';

interface ImageLightboxProps {
  attachment: Attachment;
  onClose: () => void;
}

export function ImageLightbox({ attachment, onClose }: ImageLightboxProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Xem hình ảnh ${attachment.name}`}
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-slate-950/90 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mb-3 flex w-full max-w-5xl items-center justify-between text-white"
      >
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{attachment.name}</p>
          <p className="font-mono text-xs text-slate-400 tabular-nums">
            {formatFileSize(attachment.size)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={`${attachment.url}?download=1&name=${encodeURIComponent(attachment.name)}`}
            download={attachment.name}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/25"
          >
            <Download className="h-4 w-4" />
            Tải xuống
          </a>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng xem ảnh"
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <img
        src={attachment.url}
        alt={attachment.name}
        referrerPolicy="no-referrer"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[82vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
      />
    </div>
  );
}
