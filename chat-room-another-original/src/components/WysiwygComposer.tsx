import React, { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Code,
  FileText,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Paperclip,
  Pencil,
  Quote,
  RemoveFormatting,
  SendHorizontal,
  Smile,
  Strikethrough,
  Type,
  Underline,
  X,
} from 'lucide-react';
import type { Attachment, ChatMessage } from '../types/chat';
import { formatFileSize, validateUploadMetadata } from '../utils/chatLogic';
import {
  EDITOR_COLOR_SWATCHES,
  extractPlainText,
  sanitizeLinkUrl,
  sanitizeRichHtml,
} from '../utils/richText';
import { ImageWysiwygModal, type StagedAttachment } from './ImageWysiwygModal';

interface WysiwygComposerProps {
  roomId: string;
  replyToMessage: ChatMessage | null;
  onCancelReply: () => void;
  onSend: (params: { html: string; attachments: Attachment[]; replyToId?: string }) => void;
  onTypingChange: (isTyping: boolean) => void;
}

const QUICK_EMOJIS = ['😀', '😂', '❤️', '🔥', '👍', '🎉', '👏', '🙌', '🚀', '✨', '💡', '✅'];

export function WysiwygComposer({
  roomId,
  replyToMessage,
  onCancelReply,
  onSend,
  onTypingChange,
}: WysiwygComposerProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const savedRangeRef = useRef<Range | null>(null);

  const [showToolbar, setShowToolbar] = useState(true);
  const [hasText, setHasText] = useState(false);
  const [stagedFiles, setStagedFiles] = useState<StagedAttachment[]>([]);
  const [editingImageId, setEditingImageId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);

  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showColorMenu, setShowColorMenu] = useState(false);
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [activeFormats, setActiveFormats] = useState({
    bold: false,
    italic: false,
    underline: false,
    strikeThrough: false,
    ul: false,
    ol: false,
  });

  const syncFormatState = () => {
    try {
      setActiveFormats({
        bold: document.queryCommandState('bold'),
        italic: document.queryCommandState('italic'),
        underline: document.queryCommandState('underline'),
        strikeThrough: document.queryCommandState('strikeThrough'),
        ul: document.queryCommandState('insertUnorderedList'),
        ol: document.queryCommandState('insertOrderedList'),
      });
    } catch {
      // Ignore queryCommandState errors on unsupported environments
    }
  };

  useEffect(() => {
    const handleSelChange = () => {
      const sel = window.getSelection();
      if (sel?.anchorNode && editorRef.current?.contains(sel.anchorNode)) {
        syncFormatState();
      }
    };
    document.addEventListener('selectionchange', handleSelChange);
    return () => document.removeEventListener('selectionchange', handleSelChange);
  }, []);

  // Reset typing indicator when switching rooms
  useEffect(() => {
    setComposerError(null);
    return () => {
      if (typingTimerRef.current !== null) {
        window.clearTimeout(typingTimerRef.current);
      }
      onTypingChange(false);
    };
  }, [roomId, onTypingChange]);

  const updateHasText = () => {
    const rawHtml = editorRef.current?.innerHTML ?? '';
    const plain = extractPlainText(rawHtml);
    setHasText(plain.length > 0);
  };

  const notifyTyping = () => {
    onTypingChange(true);
    if (typingTimerRef.current !== null) {
      window.clearTimeout(typingTimerRef.current);
    }
    typingTimerRef.current = window.setTimeout(() => {
      onTypingChange(false);
    }, 2200);
  };

  const focusEditor = () => {
    editorRef.current?.focus();
  };

  const runExecCommand = (command: string, value?: string) => {
    focusEditor();
    try {
      document.execCommand(command, false, value);
    } catch {
      // Ignore unsupported browser commands safely
    }
    updateHasText();
    syncFormatState();
  };

  const wrapSelectionWithTag = (tagName: 'code' | 'mark' | 'blockquote') => {
    focusEditor();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!editorRef.current?.contains(range.commonAncestorContainer)) return;

    const selectedText = range.toString();
    const el = document.createElement(tagName);
    el.textContent = selectedText || (tagName === 'code' ? 'mã' : tagName === 'mark' ? 'nổi bật' : 'trích dẫn');

    range.deleteContents();
    range.insertNode(el);

    const afterRange = document.createRange();
    afterRange.setStartAfter(el);
    afterRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(afterRange);
    updateHasText();
  };

  const openLinkPopover = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
      setLinkLabel(sel.toString());
    } else {
      savedRangeRef.current = null;
      setLinkLabel('');
    }
    setLinkUrl('https://');
    setShowLinkInput((prev) => !prev);
    setShowEmojiPicker(false);
    setShowColorMenu(false);
  };

  const insertLink = (e: React.FormEvent) => {
    e.preventDefault();
    const safeHref = sanitizeLinkUrl(linkUrl);
    if (!safeHref) {
      setComposerError('Liên kết phải bắt đầu bằng http:// hoặc https://.');
      return;
    }
    setComposerError(null);
    focusEditor();
    const sel = window.getSelection();
    if (savedRangeRef.current && sel) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    }
    const anchor = document.createElement('a');
    anchor.href = safeHref;
    anchor.textContent = linkLabel.trim() || safeHref;

    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(anchor);
      const nextRange = document.createRange();
      nextRange.setStartAfter(anchor);
      nextRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(nextRange);
    } else if (editorRef.current) {
      editorRef.current.appendChild(anchor);
    }

    setShowLinkInput(false);
    setLinkUrl('');
    setLinkLabel('');
    updateHasText();
  };

  const insertEmoji = (emoji: string) => {
    focusEditor();
    runExecCommand('insertText', emoji);
    setShowEmojiPicker(false);
  };

  const stageIncomingFiles = (fileList: FileList | File[]) => {
    setComposerError(null);
    const items = Array.from(fileList);
    if (items.length === 0) return;

    const accepted: StagedAttachment[] = [];
    for (const file of items) {
      const check = validateUploadMetadata(file.name, file.type, file.size);
      if (!check.ok) {
        setComposerError(check.reason);
        continue;
      }
      accepted.push({
        localId: `staged-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: check.kind === 'image' ? URL.createObjectURL(file) : undefined,
        kind: check.kind,
        name: file.name,
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
      });
    }

    if (accepted.length > 0) {
      setStagedFiles((prev) => [...prev, ...accepted].slice(0, 10));
    }
  };

  const removeStagedFile = (localId: string) => {
    setStagedFiles((prev) => {
      const target = prev.find((f) => f.localId === localId);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.localId !== localId);
    });
  };

  const handleApplyImageEdit = (
    localId: string,
    editedFile: File,
    editedPreviewUrl: string
  ) => {
    setStagedFiles((prev) =>
      prev.map((item) => {
        if (item.localId !== localId) return item;
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        return {
          ...item,
          file: editedFile,
          previewUrl: editedPreviewUrl,
          name: editedFile.name,
          size: editedFile.size,
          mimeType: editedFile.type,
        };
      })
    );
    setEditingImageId(null);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const files = e.clipboardData?.files;
    if (files && files.length > 0) {
      e.preventDefault();
      stageIncomingFiles(files);
      return;
    }
    // Paste clean plain text if raw HTML contains unsafe formatting
    const plain = e.clipboardData?.getData('text/plain');
    if (plain && !e.clipboardData?.getData('text/html')) {
      return;
    }
    if (plain) {
      e.preventDefault();
      runExecCommand('insertText', plain);
    }
  };

  const handleSubmit = async () => {
    if (uploading) return;
    const rawHtml = editorRef.current?.innerHTML ?? '';
    const cleanHtml = sanitizeRichHtml(rawHtml);
    const plainText = extractPlainText(cleanHtml);

    if (!plainText && stagedFiles.length === 0) return;

    setComposerError(null);
    let uploadedAttachments: Attachment[] = [];

    if (stagedFiles.length > 0) {
      setUploading(true);
      try {
        const formData = new FormData();
        for (const item of stagedFiles) {
          formData.append('files', item.file, item.name);
        }
        const response = await fetch('/api/upload', {
          method: 'POST',
          body: formData,
        });
        const data = await response.json();
        if (!response.ok) {
          setComposerError(data.error || 'Tải tệp lên thất bại.');
          setUploading(false);
          return;
        }
        uploadedAttachments = data.attachments ?? [];
      } catch {
        setComposerError('Không thể kết nối máy chủ để tải tệp lên.');
        setUploading(false);
        return;
      } finally {
        setUploading(false);
      }
    }

    onSend({
      html: cleanHtml,
      attachments: uploadedAttachments,
      replyToId: replyToMessage?.id,
    });

    if (editorRef.current) {
      editorRef.current.innerHTML = '';
    }
    setHasText(false);
    stagedFiles.forEach((f) => {
      if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    });
    setStagedFiles([]);
    onCancelReply();
    onTypingChange(false);
  };

  const editingImage = stagedFiles.find((f) => f.localId === editingImageId) ?? null;
  const canSend = (hasText || stagedFiles.length > 0) && !uploading;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragging(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer?.files?.length) {
          stageIncomingFiles(e.dataTransfer.files);
        }
      }}
      className="relative border-t border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Drag-and-drop overlay */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-blue-500 bg-blue-50/90 dark:bg-blue-950/85">
          <p className="text-sm font-semibold text-blue-700 dark:text-blue-200">
            Thả hình ảnh hoặc tệp tin vào đây để đính kèm
          </p>
        </div>
      )}

      {/* Reply context banner */}
      {replyToMessage && (
        <div className="mb-2.5 flex items-center justify-between rounded-xl bg-slate-100 px-3 py-2 text-xs dark:bg-slate-800">
          <div className="min-w-0">
            <p className="font-semibold text-slate-800 dark:text-slate-200">
              Đang trả lời {replyToMessage.senderName}
            </p>
            <p className="truncate text-slate-500 dark:text-slate-400">
              {replyToMessage.plainText || 'Tệp đính kèm'}
            </p>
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

      {/* Error banner */}
      {composerError && (
        <div
          role="alert"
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

      {/* Staged images & files preview strip */}
      {stagedFiles.length > 0 && (
        <div className="mb-2.5 flex flex-wrap gap-2.5">
          {stagedFiles.map((item) =>
            item.kind === 'image' && item.previewUrl ? (
              <div
                key={item.localId}
                className="group relative flex w-40 flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/80"
              >
                <div className="relative h-24 w-full overflow-hidden bg-slate-900/5 dark:bg-slate-950">
                  <img
                    src={item.previewUrl}
                    alt={item.name}
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => removeStagedFile(item.localId)}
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
                    className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2 py-1 text-[11px] font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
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
                <div className="min-w-0 max-w-[160px]">
                  <p className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                    {item.name}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {formatFileSize(item.size)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => removeStagedFile(item.localId)}
                  aria-label={`Xóa tệp ${item.name}`}
                  className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )
          )}
        </div>
      )}

      {/* Main Composer Card */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 transition-colors focus-within:border-blue-500 focus-within:bg-white dark:border-slate-800 dark:bg-slate-950/70 dark:focus-within:border-blue-500 dark:focus-within:bg-slate-900">
        {/* WYSIWYG Formatting Toolbar */}
        {showToolbar && (
          <div
            role="toolbar"
            aria-label="Thanh định dạng văn bản WYSIWYG"
            className="flex flex-wrap items-center gap-0.5 border-b border-slate-200/80 px-2.5 py-1.5 dark:border-slate-800"
          >
            <ToolbarButton
              label="In đậm (Ctrl+B)"
              active={activeFormats.bold}
              onClick={() => runExecCommand('bold')}
              icon={<Bold className="h-3.5 w-3.5" />}
            />
            <ToolbarButton
              label="In nghiêng (Ctrl+I)"
              active={activeFormats.italic}
              onClick={() => runExecCommand('italic')}
              icon={<Italic className="h-3.5 w-3.5" />}
            />
            <ToolbarButton
              label="Gạch chân (Ctrl+U)"
              active={activeFormats.underline}
              onClick={() => runExecCommand('underline')}
              icon={<Underline className="h-3.5 w-3.5" />}
            />
            <ToolbarButton
              label="Gạch ngang"
              active={activeFormats.strikeThrough}
              onClick={() => runExecCommand('strikeThrough')}
              icon={<Strikethrough className="h-3.5 w-3.5" />}
            />

            <span className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />

            <ToolbarButton
              label="Danh sách chấm"
              active={activeFormats.ul}
              onClick={() => runExecCommand('insertUnorderedList')}
              icon={<List className="h-3.5 w-3.5" />}
            />
            <ToolbarButton
              label="Danh sách số"
              active={activeFormats.ol}
              onClick={() => runExecCommand('insertOrderedList')}
              icon={<ListOrdered className="h-3.5 w-3.5" />}
            />
            <ToolbarButton
              label="Trích dẫn"
              onClick={() => wrapSelectionWithTag('blockquote')}
              icon={<Quote className="h-3.5 w-3.5" />}
            />
            <ToolbarButton
              label="Mã lệnh"
              onClick={() => wrapSelectionWithTag('code')}
              icon={<Code className="h-3.5 w-3.5" />}
            />
            <ToolbarButton
              label="Đánh dấu nổi bật"
              onClick={() => wrapSelectionWithTag('mark')}
              icon={<Highlighter className="h-3.5 w-3.5" />}
            />

            <span className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />

            {/* Text color menu */}
            <div className="relative">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setShowColorMenu((p) => !p);
                  setShowEmojiPicker(false);
                  setShowLinkInput(false);
                }}
                aria-label="Màu chữ"
                title="Màu chữ"
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-200/80 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              >
                <span className="text-xs font-bold underline decoration-blue-600 decoration-2 underline-offset-2">
                  A
                </span>
              </button>
              {showColorMenu && (
                <div className="absolute bottom-9 left-0 z-30 flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-lg dark:border-slate-700 dark:bg-slate-900">
                  {EDITOR_COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.label}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        if (swatch.value) {
                          runExecCommand('foreColor', swatch.value);
                        } else {
                          runExecCommand('removeFormat');
                        }
                        setShowColorMenu(false);
                      }}
                      title={swatch.label}
                      aria-label={`Màu chữ ${swatch.label}`}
                      style={{ backgroundColor: swatch.value || '#64748b' }}
                      className="h-5 w-5 rounded-full border border-slate-300 transition-transform hover:scale-110 dark:border-slate-600"
                    />
                  ))}
                </div>
              )}
            </div>

            <ToolbarButton
              label="Chèn liên kết"
              onClick={openLinkPopover}
              icon={<LinkIcon className="h-3.5 w-3.5" />}
            />
            <ToolbarButton
              label="Xóa định dạng"
              onClick={() => runExecCommand('removeFormat')}
              icon={<RemoveFormatting className="h-3.5 w-3.5" />}
            />
          </div>
        )}

        {/* Inline link insertion bar */}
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
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://example.com"
              aria-label="Địa chỉ URL liên kết"
              className="min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="submit"
              className="rounded-lg bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700"
            >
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

        {/* Direct WYSIWYG Editable Input Area */}
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Soạn tin nhắn WYSIWYG"
          data-placeholder="Nhập tin nhắn định dạng trực tiếp... (Enter để gửi, Shift+Enter xuống dòng)"
          onInput={() => {
            updateHasText();
            notifyTyping();
          }}
          onPaste={handlePaste}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              // Allow Enter inside lists naturally unless empty
              const sel = window.getSelection();
              const insideList = Boolean(
                sel?.anchorNode?.parentElement?.closest('li')
              );
              if (!insideList) {
                e.preventDefault();
                void handleSubmit();
              }
            }
          }}
          className="wysiwyg-editor chat-scroll max-h-40 min-h-[44px] w-full overflow-y-auto px-3.5 py-2.5 text-[15px] leading-relaxed text-slate-900 outline-none dark:text-slate-100"
        />

        {/* Bottom action row */}
        <div className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-1">
          <div className="flex items-center gap-1">
            {/* Hidden file pickers */}
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              aria-label="Chọn tệp hình ảnh"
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
              title="Gửi hình ảnh (hỗ trợ sửa chữ trên ảnh)"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400 whitespace-nowrap"
            >
              <ImageIcon className="h-4 w-4" />
              <span className="hidden sm:inline">Ảnh</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Đính kèm tệp tin"
              title="Đính kèm tệp tin"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400 whitespace-nowrap"
            >
              <Paperclip className="h-4 w-4" />
              <span className="hidden sm:inline">Tệp tin</span>
            </button>

            <button
              type="button"
              onClick={() => setShowToolbar((v) => !v)}
              aria-label="Bật hoặc tắt thanh định dạng WYSIWYG"
              aria-pressed={showToolbar}
              title="Thanh định dạng WYSIWYG"
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                showToolbar
                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                  : 'text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <Type className="h-4 w-4" />
              <span className="hidden sm:inline">WYSIWYG</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowEmojiPicker((v) => !v);
                  setShowColorMenu(false);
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

          <button
            type="button"
            disabled={!canSend}
            onClick={() => void handleSubmit()}
            aria-label="Gửi tin nhắn"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 dark:disabled:bg-slate-800 dark:disabled:text-slate-600 whitespace-nowrap"
          >
            <span>{uploading ? 'Đang tải...' : 'Gửi'}</span>
            <SendHorizontal className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Direct WYSIWYG Image Editor Modal */}
      {editingImage && (
        <ImageWysiwygModal
          item={editingImage}
          onClose={() => setEditingImageId(null)}
          onApply={handleApplyImageEdit}
        />
      )}
    </div>
  );
}

function ToolbarButton({
  label,
  active = false,
  onClick,
  icon,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  icon: React.ReactNode;
}) {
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
