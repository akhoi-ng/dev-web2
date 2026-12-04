import React, { useCallback, useEffect, useRef, useState } from 'react';
import Quill, { type Range } from 'quill';
import 'quill/dist/quill.core.css';
import {
  Bold,
  FileText,
  Image as ImageIcon,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Paperclip,
  Pencil,
  RemoveFormatting,
  SendHorizontal,
  Smile,
  Type,
  X,
} from 'lucide-react';
import { ApiError, uploadFile } from '../lib/api';
import { drafts } from '../lib/identity';
import { LIMITS, type Attachment, type ChatMessage } from '../types/chat';
import { formatFileSize, precheckFile } from '../utils/chatLogic';
import { htmlByteLength, htmlToPlainText, normalizeLinkInput } from '../utils/richText';
import { ImageWysiwygModal, type StagedAttachment } from './ImageWysiwygModal';

interface WysiwygComposerProps {
  roomId: string;
  replyToMessage: ChatMessage | null;
  onCancelReply: () => void;
  onSend: (params: { html: string; attachments: Attachment[]; replyToId?: number | null }) => void;
  onTypingChange: (isTyping: boolean) => void;
}

const QUICK_EMOJIS = ['😀', '😂', '❤️', '🔥', '👍', '🎉', '👏', '🙌', '🚀', '✨', '💡', '✅'];

/** Định dạng Quill được bật: khớp allowlist của server (p, strong, em, ul/ol/li, a) */
const QUILL_FORMATS = ['bold', 'italic', 'list', 'link'];

interface ActiveFormats {
  bold: boolean;
  italic: boolean;
  ul: boolean;
  ol: boolean;
  link: boolean;
}

/**
 * Ô soạn tin: trình soạn thảo Quill 2.0.3 (BSD-3-Clause), giao diện thanh công cụ riêng của Sóng Chat.
 *   - Chỉ bật bold, italic, list, link -> HTML xuất ra (getSemanticHTML) chỉ có p/strong/em/ul/ol/li/a.
 *   - Tệp được chọn/kéo-thả/dán vào khay chờ; khi bấm Gửi mới upload qua HTTP (mỗi tệp một request).
 *     Trong lúc upload nút Gửi bị khóa; upload lỗi thì giữ nguyên chữ đang soạn và các tệp.
 *   - Tối đa 1 ảnh mỗi tin (đề bài), tổng tối đa 10 tệp.
 *   - Bản nháp chữ lưu sessionStorage theo phòng: reload, đổi phòng không mất.
 */
export function WysiwygComposer({ roomId, replyToMessage, onCancelReply, onSend, onTypingChange }: WysiwygComposerProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const quillRef = useRef<Quill | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const submitRef = useRef<() => void>(() => {});
  const typingRef = useRef(onTypingChange);
  typingRef.current = onTypingChange;

  const [showToolbar, setShowToolbar] = useState(true);
  const [hasText, setHasText] = useState(false);
  const [byteSize, setByteSize] = useState(0);
  const [stagedFiles, setStagedFiles] = useState<StagedAttachment[]>([]);
  const [editingImageId, setEditingImageId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [activeFormats, setActiveFormats] = useState<ActiveFormats>({ bold: false, italic: false, ul: false, ol: false, link: false });

  /** HTML ngữ nghĩa của Quill (Quill 2.0.3 đổi mọi dấu cách thành &nbsp;, đổi lại cho gọn) */
  const getHtml = useCallback(() => {
    const q = quillRef.current;
    if (!q) return '';
    return q.getSemanticHTML().replace(/&nbsp;/g, ' ');
  }, []);

  // ── Khởi tạo Quill (một lần cho mỗi phòng; component được key theo phòng) ─────────────────
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const container = document.createElement('div');
    host.appendChild(container);
    const quill = new Quill(container, {
      formats: QUILL_FORMATS,
      placeholder: 'Nhập tin nhắn... (Enter để gửi, Shift+Enter xuống dòng)',
      modules: {
        toolbar: false,
        history: { delay: 600, maxStack: 100, userOnly: true },
        // Tệp kéo/dán vào editor không bị Quill chèn base64: để khay đính kèm của composer xử lý
        uploader: { mimetypes: [], handler: () => {} },
        keyboard: {
          bindings: {
            sendOnEnter: {
              key: 'Enter',
              shiftKey: false,
              handler: (_range: Range, context: { format: Record<string, unknown> }) => {
                if (context.format.list) return true; // Enter trong danh sách: thêm mục mới
                submitRef.current();
                return false;
              },
            },
          },
        },
      },
    });
    quill.root.setAttribute('aria-label', 'Soạn tin nhắn');
    quill.root.setAttribute('data-testid', 'editor');
    quill.root.classList.add('chat-scroll');
    quillRef.current = quill;

    const draft = drafts.get(roomId);
    if (draft) quill.setContents(quill.clipboard.convert({ html: draft }), 'silent');

    const refreshText = () => {
      const html = quill.getSemanticHTML().replace(/&nbsp;/g, ' ');
      const text = quill.getText().trim();
      setHasText(text.length > 0);
      setByteSize(htmlByteLength(html));
      drafts.set(roomId, text ? html : '');
    };
    const syncFormats = () => {
      const range = quill.getSelection();
      if (!range) return;
      const f = quill.getFormat(range);
      setActiveFormats({ bold: !!f.bold, italic: !!f.italic, ul: f.list === 'bullet', ol: f.list === 'ordered', link: !!f.link });
    };
    const onTextChange = (_delta: unknown, _old: unknown, source: string) => {
      refreshText();
      if (source === 'user') {
        typingRef.current(true);
        if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
        typingTimerRef.current = window.setTimeout(() => typingRef.current(false), 2200);
      }
    };
    quill.on('text-change', onTextChange);
    quill.on('editor-change', syncFormats);
    refreshText();

    return () => {
      quill.off('text-change', onTextChange);
      quill.off('editor-change', syncFormats);
      quillRef.current = null;
      host.innerHTML = '';
      if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current);
      typingRef.current(false);
    };
  }, [roomId]);

  // ── Định dạng ─────────────────────────────────────────────────────────────────────────────
  const toggleFormat = (name: 'bold' | 'italic') => {
    const q = quillRef.current;
    if (!q) return;
    q.focus();
    q.format(name, !q.getFormat()[name], 'user');
  };

  const toggleList = (kind: 'bullet' | 'ordered') => {
    const q = quillRef.current;
    if (!q) return;
    q.focus();
    q.format('list', q.getFormat().list === kind ? false : kind, 'user');
  };

  const removeFormatting = () => {
    const q = quillRef.current;
    if (!q) return;
    q.focus();
    const range = q.getSelection();
    if (range && range.length > 0) q.removeFormat(range.index, range.length, 'user');
    else ['bold', 'italic', 'link'].forEach((f) => q.format(f, false, 'user'));
  };

  const openLinkPopover = () => {
    const q = quillRef.current;
    const range = q?.getSelection(true) ?? null;
    savedRangeRef.current = range;
    setLinkLabel(range && range.length > 0 && q ? q.getText(range.index, range.length) : '');
    setLinkUrl(q && range ? ((q.getFormat(range).link as string | undefined) ?? 'https://') : 'https://');
    setShowLinkInput((prev) => !prev);
    setShowEmojiPicker(false);
  };

  const insertLink = (e: React.FormEvent) => {
    e.preventDefault();
    const q = quillRef.current;
    const href = normalizeLinkInput(linkUrl);
    if (!q) return;
    if (!href) {
      setComposerError('Liên kết chỉ nhận http://, https:// hoặc mailto:.');
      return;
    }
    setComposerError(null);
    const range = savedRangeRef.current ?? { index: q.getLength() - 1, length: 0 };
    const label = linkLabel.trim();
    if (range.length > 0 && (!label || label === q.getText(range.index, range.length))) {
      q.formatText(range.index, range.length, 'link', href, 'user');
      q.setSelection(range.index + range.length, 0, 'silent');
    } else {
      if (range.length > 0) q.deleteText(range.index, range.length, 'user');
      const text = label || href;
      q.insertText(range.index, text, 'link', href, 'user');
      q.insertText(range.index + text.length, ' ', { link: false }, 'user');
      q.setSelection(range.index + text.length + 1, 0, 'silent');
    }
    setShowLinkInput(false);
    setLinkUrl('');
    setLinkLabel('');
  };

  const insertEmoji = (emoji: string) => {
    const q = quillRef.current;
    if (!q) return;
    const range = q.getSelection(true);
    q.insertText(range.index, emoji, 'user');
    q.setSelection(range.index + emoji.length, 0, 'silent');
    setShowEmojiPicker(false);
  };

  // ── Đính kèm ──────────────────────────────────────────────────────────────────────────────
  const stageIncomingFiles = (fileList: FileList | File[]) => {
    setComposerError(null);
    const items = Array.from(fileList);
    if (items.length === 0) return;
    setStagedFiles((prev) => {
      const next = [...prev];
      for (const file of items) {
        const check = precheckFile(file.name, file.size);
        if (!check.ok) {
          setComposerError(check.reason);
          continue;
        }
        if (next.length >= LIMITS.maxAttachments) {
          setComposerError(`Tối đa ${LIMITS.maxAttachments} tệp mỗi tin nhắn.`);
          break;
        }
        if (check.kind === 'image' && next.some((f) => f.kind === 'image')) {
          setComposerError('Mỗi tin nhắn chỉ đính kèm tối đa 1 hình ảnh. Gửi ảnh còn lại ở tin tiếp theo.');
          continue;
        }
        next.push({
          localId: `staged-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          previewUrl: check.kind === 'image' ? URL.createObjectURL(file) : undefined,
          kind: check.kind,
          name: file.name,
          size: file.size,
          mimeType: file.type || 'application/octet-stream',
        });
      }
      return next;
    });
  };

  const removeStagedFile = (localId: string) => {
    setStagedFiles((prev) => {
      const target = prev.find((f) => f.localId === localId);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.localId !== localId);
    });
  };

  const handleApplyImageEdit = (localId: string, editedFile: File, editedPreviewUrl: string) => {
    setStagedFiles((prev) =>
      prev.map((item) => {
        if (item.localId !== localId) return item;
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        // Ảnh đã sửa là tệp mới: bỏ kết quả upload cũ (nếu có), tệp cũ sẽ được job dọn dẹp xóa
        return { ...item, file: editedFile, previewUrl: editedPreviewUrl, name: editedFile.name, size: editedFile.size, mimeType: editedFile.type, uploaded: undefined };
      }),
    );
    setEditingImageId(null);
  };

  // ── Gửi ───────────────────────────────────────────────────────────────────────────────────
  const handleSubmit = async () => {
    if (uploading) return;
    const html = getHtml();
    const plain = htmlToPlainText(html);
    if (!plain && stagedFiles.length === 0) return;
    if (htmlByteLength(html) > LIMITS.messageMaxBytes) {
      setComposerError(`Nội dung quá dài (${(htmlByteLength(html) / 1024).toFixed(1)} KB / 10 KB).`);
      return;
    }
    setComposerError(null);

    // Bước 1: upload từng tệp qua HTTP (tệp đã upload ở lần trước thì bỏ qua)
    const uploaded: Attachment[] = [];
    if (stagedFiles.length > 0) {
      setUploading(true);
      try {
        for (const item of stagedFiles) {
          const att = item.uploaded ?? (await uploadFile(item.file));
          if (!item.uploaded) setStagedFiles((prev) => prev.map((f) => (f.localId === item.localId ? { ...f, uploaded: att } : f)));
          uploaded.push(att);
        }
      } catch (err) {
        // Upload lỗi: KHÔNG xóa chữ đang soạn, giữ khay tệp để thử lại
        setComposerError(err instanceof ApiError ? err.message : 'Không thể tải tệp lên. Vui lòng thử lại.');
        setUploading(false);
        return;
      }
      setUploading(false);
    }

    // Bước 2: gửi tin qua WebSocket, chỉ mang id tệp
    onSend({ html: plain ? html : '', attachments: uploaded, replyToId: replyToMessage?.id ?? null });

    quillRef.current?.setContents([], 'silent');
    setHasText(false);
    setByteSize(0);
    drafts.clear(roomId);
    stagedFiles.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
    setStagedFiles([]);
    onCancelReply();
    onTypingChange(false);
    quillRef.current?.focus();
  };
  submitRef.current = () => void handleSubmit();

  const editingImage = stagedFiles.find((f) => f.localId === editingImageId) ?? null;
  const tooLarge = byteSize > LIMITS.messageMaxBytes;
  const canSend = (hasText || stagedFiles.length > 0) && !uploading && !tooLarge;

  return (
    <div
      data-testid="composer"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer?.files?.length) stageIncomingFiles(e.dataTransfer.files);
      }}
      onPaste={(e) => {
        // Dán ảnh/tệp: Quill đã chặn việc chèn; đưa vào khay đính kèm
        const files = e.clipboardData?.files;
        if (files && files.length > 0) stageIncomingFiles(files);
      }}
      className="relative border-t border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900"
    >
      {isDragging && (
        <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-blue-500 bg-blue-50/90 dark:bg-blue-950/85">
          <p className="text-sm font-semibold text-blue-700 dark:text-blue-200">Thả hình ảnh hoặc tệp tin vào đây để đính kèm</p>
        </div>
      )}

      {replyToMessage && (
        <div className="mb-2.5 flex items-center justify-between rounded-xl bg-slate-100 px-3 py-2 text-xs dark:bg-slate-800">
          <div className="min-w-0">
            <p className="font-semibold text-slate-800 dark:text-slate-200">Đang trả lời {replyToMessage.senderName}</p>
            <p className="truncate text-slate-500 dark:text-slate-400">{replyToMessage.plainText || 'Tệp đính kèm'}</p>
          </div>
          <button
            type="button"
            onClick={onCancelReply}
            aria-label="Hủy trả lời tin nhắn"
            className="ml-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {composerError && (
        <div
          role="alert"
          data-testid="composer-error"
          className="mb-2.5 flex items-center justify-between rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/50 dark:text-red-300"
        >
          <span>{composerError}</span>
          <button
            type="button"
            onClick={() => setComposerError(null)}
            aria-label="Đóng thông báo lỗi"
            className="ml-2 rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/50"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {stagedFiles.length > 0 && (
        <div className="mb-2.5 flex flex-wrap gap-2.5" data-testid="staged-files">
          {stagedFiles.map((item) =>
            item.kind === 'image' && item.previewUrl ? (
              <div
                key={item.localId}
                className="group relative flex w-40 flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/80"
              >
                <div className="relative h-24 w-full overflow-hidden bg-slate-900/5 dark:bg-slate-950">
                  <img src={item.previewUrl} alt={item.name} className="h-full w-full object-cover" />
                  <button
                    type="button"
                    onClick={() => removeStagedFile(item.localId)}
                    disabled={uploading}
                    aria-label={`Xóa ảnh ${item.name}`}
                    className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-slate-900/75 text-white transition-colors hover:bg-red-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                  <button
                    type="button"
                    onClick={() => setEditingImageId(item.localId)}
                    disabled={uploading}
                    className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2 py-1 text-[11px] font-medium whitespace-nowrap text-white transition-colors hover:bg-blue-700"
                  >
                    <Pencil className="h-3 w-3" />
                    Sửa chữ trên ảnh
                  </button>
                </div>
              </div>
            ) : (
              <div
                key={item.localId}
                className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800/80"
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                  <FileText className="h-4 w-4" />
                </div>
                <div className="max-w-[160px] min-w-0">
                  <p className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">{item.name}</p>
                  <p className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">{formatFileSize(item.size)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => removeStagedFile(item.localId)}
                  disabled={uploading}
                  aria-label={`Xóa tệp ${item.name}`}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ),
          )}
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 transition-colors focus-within:border-blue-500 focus-within:bg-white dark:border-slate-800 dark:bg-slate-950/70 dark:focus-within:border-blue-500 dark:focus-within:bg-slate-900">
        {showToolbar && (
          <div
            role="toolbar"
            aria-label="Thanh định dạng văn bản"
            className="flex flex-wrap items-center gap-0.5 border-b border-slate-200/80 px-2.5 py-1.5 dark:border-slate-800"
          >
            <ToolbarButton label="In đậm (Ctrl+B)" active={activeFormats.bold} onClick={() => toggleFormat('bold')} icon={<Bold className="h-3.5 w-3.5" />} />
            <ToolbarButton label="In nghiêng (Ctrl+I)" active={activeFormats.italic} onClick={() => toggleFormat('italic')} icon={<Italic className="h-3.5 w-3.5" />} />
            <span className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
            <ToolbarButton label="Danh sách chấm" active={activeFormats.ul} onClick={() => toggleList('bullet')} icon={<List className="h-3.5 w-3.5" />} />
            <ToolbarButton label="Danh sách số" active={activeFormats.ol} onClick={() => toggleList('ordered')} icon={<ListOrdered className="h-3.5 w-3.5" />} />
            <span className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
            <ToolbarButton label="Chèn liên kết" active={activeFormats.link || showLinkInput} onClick={openLinkPopover} icon={<LinkIcon className="h-3.5 w-3.5" />} />
            <ToolbarButton label="Xóa định dạng" onClick={removeFormatting} icon={<RemoveFormatting className="h-3.5 w-3.5" />} />
          </div>
        )}

        {showLinkInput && (
          <form
            onSubmit={insertLink}
            className="flex flex-wrap items-center gap-2 border-b border-slate-200/80 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
          >
            <input
              type="text"
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
              placeholder="Văn bản hiển thị"
              aria-label="Văn bản hiển thị liên kết"
              className="w-36 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <input
              type="text"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://example.com"
              aria-label="Địa chỉ URL liên kết"
              autoFocus
              className="min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button type="submit" className="rounded-lg bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700">
              Chèn
            </button>
            <button
              type="button"
              onClick={() => setShowLinkInput(false)}
              className="rounded-lg px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Hủy
            </button>
          </form>
        )}

        {/* Quill gắn vào đây */}
        <div ref={hostRef} className="quill-host" />

        <div className="flex items-center justify-between gap-2 px-2.5 pt-1 pb-2">
          <div className="flex items-center gap-1">
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              aria-label="Chọn tệp hình ảnh"
              data-testid="image-input"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) stageIncomingFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={fileInputRef}
              type="file"
              multiple
              aria-label="Chọn tệp tin đính kèm"
              data-testid="file-input"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) stageIncomingFiles(e.target.files);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              aria-label="Gửi hình ảnh"
              title="Gửi hình ảnh (tối đa 1 ảnh mỗi tin, hỗ trợ sửa chữ trên ảnh)"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
            >
              <ImageIcon className="h-4 w-4" />
              <span className="hidden sm:inline">Ảnh</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Đính kèm tệp tin"
              title="Đính kèm tệp tin"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
            >
              <Paperclip className="h-4 w-4" />
              <span className="hidden sm:inline">Tệp tin</span>
            </button>

            <button
              type="button"
              onClick={() => setShowToolbar((v) => !v)}
              aria-label="Bật hoặc tắt thanh định dạng"
              aria-pressed={showToolbar}
              title="Thanh định dạng"
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                showToolbar
                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Type className="h-4 w-4" />
              <span className="hidden sm:inline">Định dạng</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowEmojiPicker((v) => !v);
                  setShowLinkInput(false);
                }}
                aria-label="Chèn biểu tượng cảm xúc"
                title="Chèn biểu tượng cảm xúc"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
              >
                <Smile className="h-4 w-4" />
              </button>
              {showEmojiPicker && (
                <div className="absolute bottom-11 left-0 z-30 grid w-52 grid-cols-6 gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-700 dark:bg-slate-900">
                  {QUICK_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insertEmoji(em)}
                      aria-label={`Chèn biểu tượng ${em}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-base hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {tooLarge && <span className="text-xs text-red-600 dark:text-red-400">Quá 10 KB</span>}
            <button
              type="button"
              data-testid="send"
              disabled={!canSend}
              onClick={() => void handleSubmit()}
              aria-label="Gửi tin nhắn"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-sm font-medium whitespace-nowrap text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-slate-800 dark:disabled:text-slate-600"
            >
              <span>{uploading ? 'Đang tải...' : 'Gửi'}</span>
              <SendHorizontal className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {editingImage && <ImageWysiwygModal item={editingImage} onClose={() => setEditingImageId(null)} onApply={handleApplyImageEdit} />}
    </div>
  );
}

function ToolbarButton({ label, active = false, onClick, icon }: { label: string; active?: boolean; onClick: () => void; icon: React.ReactNode }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 ${
        active
          ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
          : 'text-slate-600 hover:bg-slate-200/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
      }`}
    >
      {icon}
    </button>
  );
}
