import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import { Bold, ImagePlus, Italic, Link2, Link2Off, List, ListOrdered, Loader2, RotateCw, SendHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, uploadImage } from "../lib/api";
import { drafts } from "../lib/prefs";
import { htmlByteLength, isSafeHref, normalizeLinkInput } from "../lib/render";
import { IMAGE_ACCEPT, IMAGE_MAX_BYTES, MESSAGE_MAX_BYTES, type ImageDto } from "../lib/types";
import type { RestoreRequest } from "./ChatView";

type Attachment =
  | { state: "uploading"; file: File; preview: string }
  | { state: "ready"; image: ImageDto; preview: string }
  | { state: "error"; file: File | null; preview: string; message: string };

/**
 * Ô soạn tin: Tiptap (chỉ bật p, strong, em, ul/ol/li, a, br) + tối đa một ảnh.
 *
 * - Chọn ảnh là upload ngay qua HTTP; trong lúc upload nút Gửi bị khóa.
 * - Upload lỗi KHÔNG đụng tới nội dung editor; người dùng thử lại hoặc bỏ ảnh.
 * - Bản nháp (HTML + ảnh đã upload) lưu vào sessionStorage theo phòng sau mỗi thay đổi, nên đổi phòng
 *   hay reload tab không mất chữ đang soạn.
 */
export function Composer(props: {
  roomId: string;
  roomName: string;
  restore: RestoreRequest | null;
  onRestoreConsumed: (req: RestoreRequest, accepted: boolean) => void;
  onSend: (body: string, image: ImageDto | null) => void;
}) {
  const { roomId } = props;
  const [initial] = useState(() => drafts.get(roomId));
  const [attachment, setAttachment] = useState<Attachment | null>(() =>
    initial?.image ? { state: "ready", image: initial.image, preview: initial.image.url } : null,
  );
  const attachmentRef = useRef(attachment);
  attachmentRef.current = attachment;
  const uploadCtl = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const submitRef = useRef<() => void>(() => {});

  const saveDraft = useCallback(
    (editor: Editor | null, att: Attachment | null) => {
      const html = editor && !editor.isEmpty ? editor.getHTML() : "";
      const image = att?.state === "ready" ? att.image : null;
      if (!html && !image) drafts.clear(roomId);
      else drafts.set(roomId, { html, image });
    },
    [roomId],
  );

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        blockquote: false,
        code: false,
        codeBlock: false,
        heading: false,
        horizontalRule: false,
        strike: false,
        underline: false,
        dropcursor: false,
        gapcursor: false,
        trailingNode: false,
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          defaultProtocol: "https",
          // Cùng quy tắc với server: chỉ http, https, mailto
          isAllowedUri: (url) => isSafeHref(url),
          HTMLAttributes: { rel: "noopener noreferrer nofollow", target: "_blank" },
        },
      }),
      Placeholder.configure({ placeholder: `Nhắn vào # ${props.roomName}…  (Ctrl+Enter để gửi)` }),
    ],
    content: initial?.html ?? "",
    editorProps: {
      attributes: { class: "rich text-sm leading-relaxed", "aria-label": "Nội dung tin nhắn", "data-testid": "editor" },
      handleKeyDown: (_view, event) => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          submitRef.current();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor }) => saveDraft(editor, attachmentRef.current),
  });

  const ui = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e?.isActive("bold") ?? false,
      italic: e?.isActive("italic") ?? false,
      bulletList: e?.isActive("bulletList") ?? false,
      orderedList: e?.isActive("orderedList") ?? false,
      link: e?.isActive("link") ?? false,
      hasText: (e?.getText().trim() ?? "") !== "",
      bytes: e ? htmlByteLength(e.getHTML()) : 0,
    }),
  });

  // Hủy upload đang chạy khi rời phòng
  useEffect(() => () => uploadCtl.current?.abort(), []);

  // "Sửa" một tin gửi lỗi: đưa nội dung về ô soạn (chỉ của đúng phòng này), rồi báo đã dùng xong để
  // yêu cầu không bị áp lại khi Composer mount lại sau lần đổi phòng. Ô soạn đang có nội dung thì
  // hỏi trước khi thay, để không mất bản nháp mà không báo.
  const { restore, onRestoreConsumed } = props;
  useEffect(() => {
    if (!restore || !editor || restore.roomId !== roomId) return;
    const hasDraft = !editor.isEmpty || attachmentRef.current !== null;
    if (hasDraft && !window.confirm("Ô soạn đang có nội dung. Thay bằng tin gửi lỗi để sửa?")) {
      onRestoreConsumed(restore, false);
      return;
    }
    // Bỏ ảnh đang soạn (nếu có): hủy upload dở để nó không ghi đè ảnh của tin được khôi phục
    uploadCtl.current?.abort();
    const old = attachmentRef.current;
    if (old?.preview.startsWith("blob:")) URL.revokeObjectURL(old.preview);
    editor.commands.setContent(restore.body);
    const att: Attachment | null = restore.image ? { state: "ready", image: restore.image, preview: restore.image.url } : null;
    setAttachment(att);
    saveDraft(editor, att);
    editor.commands.focus("end");
    onRestoreConsumed(restore, true);
  }, [restore, editor, roomId, saveDraft, onRestoreConsumed]);

  const startUpload = useCallback(
    async (file: File, preview: string) => {
      uploadCtl.current?.abort();
      const ctl = new AbortController();
      uploadCtl.current = ctl;
      setAttachment({ state: "uploading", file, preview });
      try {
        const image = await uploadImage(file, ctl.signal);
        if (ctl.signal.aborted) return;
        const att: Attachment = { state: "ready", image, preview };
        setAttachment(att);
        saveDraft(editor, att);
      } catch (err) {
        if (ctl.signal.aborted || (err as Error).name === "AbortError") return;
        // Nội dung editor giữ nguyên; chỉ báo lỗi ở ô ảnh
        setAttachment({ state: "error", file, preview, message: err instanceof ApiError ? err.message : "Tải ảnh thất bại" });
      }
    },
    [editor, saveDraft],
  );

  const pickFile = (file: File | undefined) => {
    if (!file) return;
    const preview = URL.createObjectURL(file);
    if (file.size > IMAGE_MAX_BYTES) {
      setAttachment({ state: "error", file: null, preview, message: `Ảnh lớn hơn ${IMAGE_MAX_BYTES / 1024 / 1024} MB` });
      return;
    }
    void startUpload(file, preview);
  };

  const removeAttachment = () => {
    uploadCtl.current?.abort();
    if (attachment?.preview.startsWith("blob:")) URL.revokeObjectURL(attachment.preview);
    setAttachment(null);
    saveDraft(editor, null);
  };

  const uploading = attachment?.state === "uploading";
  const imageReady = attachment?.state === "ready";
  const tooLarge = ui.bytes > MESSAGE_MAX_BYTES;
  const canSend = !!editor && !uploading && !tooLarge && attachment?.state !== "error" && (ui.hasText || imageReady);

  const submit = () => {
    if (!editor || !canSend) return;
    const body = ui.hasText ? editor.getHTML() : "";
    props.onSend(body, attachment?.state === "ready" ? attachment.image : null);
    editor.commands.clearContent(true);
    if (attachment?.preview.startsWith("blob:")) URL.revokeObjectURL(attachment.preview);
    setAttachment(null);
    drafts.clear(roomId);
    editor.commands.focus();
  };
  submitRef.current = submit;

  return (
    <div className="border-t border-line bg-surface px-4 py-3">
      <div className="rounded-lg border border-line bg-bg focus-within:border-accent">
        <Toolbar editor={editor} ui={ui} onPickImage={() => fileInput.current?.click()} imageDisabled={!!attachment} />
        <div className="px-3 py-2">
          <EditorContent editor={editor} />
        </div>

        {attachment && (
          <div className="flex items-center gap-3 border-t border-line px-3 py-2" data-testid="attachment" data-state={attachment.state}>
            <img src={attachment.preview} alt="Ảnh sắp gửi" className="h-14 w-14 rounded-md border border-line object-cover" />
            <div className="min-w-0 flex-1 text-xs">
              {attachment.state === "uploading" && (
                <span className="inline-flex items-center gap-1 text-muted">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Đang tải ảnh lên…
                </span>
              )}
              {attachment.state === "ready" && <span className="text-success">Ảnh đã sẵn sàng</span>}
              {attachment.state === "error" && (
                <span className="flex flex-wrap items-center gap-2 text-danger" data-testid="upload-error">
                  {attachment.message}
                  {attachment.file && (
                    <button className="inline-flex items-center gap-1 underline" onClick={() => void startUpload(attachment.file!, attachment.preview)}>
                      <RotateCw className="h-3 w-3" aria-hidden /> Thử lại
                    </button>
                  )}
                </span>
              )}
            </div>
            <button className="text-muted hover:text-fg" onClick={removeAttachment} aria-label="Bỏ ảnh" title="Bỏ ảnh">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      <div className="mt-2 flex items-center gap-3">
        <span className={`text-xs ${tooLarge ? "text-danger" : "text-muted"}`}>
          {tooLarge ? `Nội dung quá dài (${(ui.bytes / 1024).toFixed(1)} KB / 10 KB)` : uploading ? "Đợi ảnh tải xong để gửi" : ""}
        </span>
        <button
          data-testid="send"
          className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-fg disabled:cursor-not-allowed disabled:opacity-50"
          disabled={!canSend}
          onClick={submit}
        >
          <SendHorizontal className="h-4 w-4" aria-hidden />
          Gửi
        </button>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept={IMAGE_ACCEPT}
        className="hidden"
        data-testid="file-input"
        onChange={(e) => {
          pickFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

function Toolbar(props: {
  editor: Editor | null;
  ui: { bold: boolean; italic: boolean; bulletList: boolean; orderedList: boolean; link: boolean };
  onPickImage: () => void;
  imageDisabled: boolean;
}) {
  const { editor, ui } = props;
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);

  const openLink = () => {
    setLinkValue((editor?.getAttributes("link").href as string | undefined) ?? "");
    setLinkError(null);
    setLinkOpen(true);
  };

  const applyLink = () => {
    if (!editor) return;
    const href = normalizeLinkInput(linkValue);
    if (!href) {
      setLinkError("Chỉ nhận liên kết http, https hoặc mailto");
      return;
    }
    if (editor.state.selection.empty && !editor.isActive("link")) {
      editor.chain().focus().insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
    setLinkOpen(false);
  };

  const btn = (active: boolean) =>
    `rounded p-1.5 ${active ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-2 hover:text-fg"} disabled:opacity-40`;

  return (
    <div className="border-b border-line">
      <div className="flex items-center gap-0.5 px-1.5 py-1" role="toolbar" aria-label="Định dạng">
        <button type="button" className={btn(ui.bold)} aria-pressed={ui.bold} title="In đậm (Ctrl+B)" aria-label="In đậm" onClick={() => editor?.chain().focus().toggleBold().run()}>
          <Bold className="h-4 w-4" />
        </button>
        <button type="button" className={btn(ui.italic)} aria-pressed={ui.italic} title="In nghiêng (Ctrl+I)" aria-label="In nghiêng" onClick={() => editor?.chain().focus().toggleItalic().run()}>
          <Italic className="h-4 w-4" />
        </button>
        <button type="button" className={btn(ui.bulletList)} aria-pressed={ui.bulletList} title="Danh sách" aria-label="Danh sách" onClick={() => editor?.chain().focus().toggleBulletList().run()}>
          <List className="h-4 w-4" />
        </button>
        <button type="button" className={btn(ui.orderedList)} aria-pressed={ui.orderedList} title="Danh sách đánh số" aria-label="Danh sách đánh số" onClick={() => editor?.chain().focus().toggleOrderedList().run()}>
          <ListOrdered className="h-4 w-4" />
        </button>
        <button type="button" className={btn(ui.link || linkOpen)} title="Liên kết" aria-label="Liên kết" onClick={() => (linkOpen ? setLinkOpen(false) : openLink())}>
          <Link2 className="h-4 w-4" />
        </button>
        {ui.link && (
          <button type="button" className={btn(false)} title="Bỏ liên kết" aria-label="Bỏ liên kết" onClick={() => editor?.chain().focus().extendMarkRange("link").unsetLink().run()}>
            <Link2Off className="h-4 w-4" />
          </button>
        )}
        <span className="mx-1 h-5 w-px bg-line" aria-hidden />
        <button type="button" className={btn(false)} title="Đính kèm ảnh (tối đa 1, JPEG/PNG/WebP, 5 MB)" aria-label="Đính kèm ảnh" disabled={props.imageDisabled} onClick={props.onPickImage}>
          <ImagePlus className="h-4 w-4" />
        </button>
      </div>
      {linkOpen && (
        <form
          className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            applyLink();
          }}
        >
          <input
            autoFocus
            className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1 text-sm outline-none focus:border-accent"
            placeholder="https://… hoặc mailto:…"
            value={linkValue}
            aria-label="Địa chỉ liên kết"
            onChange={(e) => setLinkValue(e.target.value)}
          />
          <button type="submit" className="rounded bg-accent px-2 py-1 text-xs font-medium text-accent-fg">
            Gắn link
          </button>
          <button type="button" className="text-xs text-muted underline" onClick={() => setLinkOpen(false)}>
            Hủy
          </button>
          {linkError && <span className="w-full text-xs text-danger">{linkError}</span>}
        </form>
      )}
    </div>
  );
}
