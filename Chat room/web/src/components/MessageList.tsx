import { AlertCircle, Check, Loader2, RotateCw } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import type { HistoryState, PendingMessage } from "../hooks/useChatRoom";
import { renderSafeHtml } from "../lib/render";
import type { ImageDto, MessageDto } from "../lib/types";

const timeFmt = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit" });
const fullFmt = new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "medium" });

export function MessageList(props: {
  messages: MessageDto[];
  pending: PendingMessage[];
  mine: ReadonlySet<string>;
  history: HistoryState;
  socketOpen: boolean;
  onLoadOlder: () => void;
  onRetryHistory: () => void;
  onRetry: (cmid: string) => void;
  onDiscard: (cmid: string) => void;
  onEdit: (p: PendingMessage) => void;
}) {
  const { messages, pending, history } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const prev = useRef({ firstId: 0, height: 0, count: 0 });

  // Cuộn: giữ vị trí khi chèn tin cũ lên đầu; tự xuống cuối khi có tin mới và người dùng đang ở cuối
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const firstId = messages[0]?.id ?? 0;
    const count = messages.length + pending.length;
    if (prev.current.firstId && firstId < prev.current.firstId) {
      el.scrollTop += el.scrollHeight - prev.current.height;
    } else if (count > prev.current.count && (nearBottom.current || pending.length > 0)) {
      el.scrollTop = el.scrollHeight;
    }
    prev.current = { firstId, height: el.scrollHeight, count };
  }, [messages, pending]);

  return (
    <div
      ref={scroller}
      data-testid="message-list"
      className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
      onScroll={(e) => {
        const el = e.currentTarget;
        nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
    >
      {history.hasOlder && (
        <div className="mb-3 text-center">
          <button className="rounded-md border border-line px-3 py-1 text-xs text-muted hover:bg-surface-2" disabled={history.loadingOlder} onClick={props.onLoadOlder}>
            {history.loadingOlder ? "Đang tải…" : "Tải tin cũ hơn"}
          </button>
        </div>
      )}

      {history.error && (
        <div className="mb-3 flex items-center gap-2 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
          {history.error}
          <button className="ml-auto underline" onClick={props.onRetryHistory}>
            Thử lại
          </button>
        </div>
      )}

      {history.loading && messages.length === 0 && <p className="py-8 text-center text-sm text-muted">Đang tải lịch sử…</p>}
      {!history.loading && messages.length === 0 && pending.length === 0 && !history.error && (
        <p className="py-8 text-center text-sm text-muted">Chưa có tin nhắn nào. Hãy là người đầu tiên.</p>
      )}

      <ol className="space-y-3">
        {messages.map((m) => (
          <li key={m.id} data-testid="message" data-id={m.id} data-cmid={m.clientMessageId}>
            <MessageBubble
              name={m.displayName}
              time={m.createdAt}
              body={m.content.format === "html" && m.content.version === 1 ? m.content.body : null}
              image={m.image}
              status={props.mine.has(m.clientMessageId) ? <SentLabel /> : null}
            />
          </li>
        ))}
        {/* Tin chờ ack: chưa có id server nên đặt cuối danh sách, theo thứ tự bấm gửi */}
        {pending.map((p) => (
          <li key={p.clientMessageId} data-testid="pending-message" data-cmid={p.clientMessageId} data-status={p.status} className="opacity-80">
            <MessageBubble
              name={p.displayName}
              time={null}
              body={p.body}
              image={p.image}
              status={
                p.status === "sending" ? (
                  <span className="inline-flex items-center gap-1 text-muted">
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                    {p.transmitted ? "đang gửi…" : props.socketOpen ? "đang gửi…" : "chờ kết nối…"}
                  </span>
                ) : (
                  <span className="inline-flex flex-wrap items-center gap-2 text-danger">
                    <AlertCircle className="h-3 w-3" aria-hidden />
                    <span data-testid="pending-error">{p.error?.message ?? "Gửi lỗi"}</span>
                    <button className="inline-flex items-center gap-1 underline" onClick={() => props.onRetry(p.clientMessageId)}>
                      <RotateCw className="h-3 w-3" aria-hidden />
                      Gửi lại
                    </button>
                    <button className="underline" onClick={() => props.onEdit(p)}>
                      Sửa
                    </button>
                    <button className="underline" onClick={() => props.onDiscard(p.clientMessageId)}>
                      Bỏ
                    </button>
                  </span>
                )
              }
            />
          </li>
        ))}
      </ol>
    </div>
  );
}

function SentLabel() {
  return (
    <span className="inline-flex items-center gap-1 text-success" data-testid="sent-label">
      <Check className="h-3 w-3" aria-hidden />
      đã gửi
    </span>
  );
}

function MessageBubble(props: { name: string; time: string | null; body: string | null; image: ImageDto | null; status: React.ReactNode }) {
  const { body, image } = props;
  return (
    <article className="flex gap-3">
      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-sm font-semibold text-muted" aria-hidden>
        {[...props.name][0]?.toUpperCase()}
      </div>
      <div className="min-w-0 flex-1">
        <header className="flex flex-wrap items-baseline gap-x-2 text-sm">
          {/* Tên do người dùng tự nhập: React hiển thị dạng text, không phải HTML */}
          <span className="font-semibold">{props.name}</span>
          {props.time && (
            <time className="text-xs text-muted" dateTime={props.time} title={fullFmt.format(new Date(props.time))}>
              {timeFmt.format(new Date(props.time))}
            </time>
          )}
          {props.status && <span className="text-xs">{props.status}</span>}
        </header>
        {body === null ? (
          <p className="text-sm italic text-muted">[Định dạng nội dung không được hỗ trợ]</p>
        ) : (
          body !== "" && <div className="rich mt-0.5 text-sm leading-relaxed" dangerouslySetInnerHTML={{ __html: renderSafeHtml(body) }} />
        )}
        {image && (
          <a href={image.url} target="_blank" rel="noreferrer" className="mt-2 block w-fit">
            <img
              src={image.url}
              width={image.width}
              height={image.height}
              alt={`Ảnh đính kèm của ${props.name}`}
              loading="lazy"
              className="h-auto max-h-72 w-auto max-w-[min(100%,24rem)] rounded-lg border border-line object-contain"
            />
          </a>
        )}
      </div>
    </article>
  );
}
