import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, Check, Download, FileText, Loader2, PanelRight, Reply, RotateCw, Search, SmilePlus, Trash2, X } from 'lucide-react';
import type { RoomHistoryState } from '../hooks/useChatSocket';
import { REACTION_CHOICES, type Attachment, type ChatMessage, type Conversation, type TypingUser, type UserProfile } from '../types/chat';
import { formatDateSeparator, formatFileSize, formatShortTime, isSameDay } from '../utils/chatLogic';
import { Avatar } from './Avatar';
import { RichTextRenderer } from './RichTextRenderer';
import { WysiwygComposer } from './WysiwygComposer';

interface ChatThreadProps {
  conversation: Conversation;
  messages: ChatMessage[];
  currentUser: UserProfile;
  onlineUserIds: string[];
  typingUsers: TypingUser[];
  showInfoPanel: boolean;
  history: RoomHistoryState;
  joined: boolean;
  onBackMobile: () => void;
  onToggleInfoPanel: () => void;
  onSendMessage: (params: { html: string; attachments: Attachment[]; replyToId?: number | null }) => void;
  onRetryMessage: (clientMessageId: string) => void;
  onDiscardMessage: (clientMessageId: string) => void;
  onToggleReaction: (messageId: number, emoji: string) => void;
  onDeleteMessage: (messageId: number) => void;
  onTypingChange: (isTyping: boolean) => void;
  onOpenLightbox: (attachment: Attachment) => void;
  onLoadOlder: () => void;
  onRetryHistory: () => void;
}

export function ChatThread({
  conversation,
  messages,
  currentUser,
  onlineUserIds,
  typingUsers,
  showInfoPanel,
  history,
  joined,
  onBackMobile,
  onToggleInfoPanel,
  onSendMessage,
  onRetryMessage,
  onDiscardMessage,
  onToggleReaction,
  onDeleteMessage,
  onTypingChange,
  onOpenLightbox,
  onLoadOlder,
  onRetryHistory,
}: ChatThreadProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [showThreadSearch, setShowThreadSearch] = useState(false);
  const [threadQuery, setThreadQuery] = useState('');
  const [openReactionMsgId, setOpenReactionMsgId] = useState<number | null>(null);

  const messageMap = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);

  const visibleMessages = useMemo(() => {
    const q = threadQuery.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        !m.deleted &&
        (m.plainText.toLowerCase().includes(q) || m.senderName.toLowerCase().includes(q) || m.attachments.some((a) => a.name.toLowerCase().includes(q))),
    );
  }, [messages, threadQuery]);

  useEffect(() => {
    setReplyTo(null);
    setShowThreadSearch(false);
    setThreadQuery('');
    setOpenReactionMsgId(null);
  }, [conversation.id]);

  // Cuộn: giữ vị trí khi chèn tin cũ lên đầu; xuống cuối khi có tin mới ở cuối hoặc đổi phòng
  const prevRef = useRef({ room: '', firstId: 0, lastKey: '', height: 0 });
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const firstId = messages.find((m) => m.id > 0)?.id ?? 0;
    const last = messages[messages.length - 1];
    const lastKey = last ? last.clientMessageId : '';
    const prev = prevRef.current;
    if (prev.room === conversation.id && prev.firstId && firstId && firstId < prev.firstId) {
      el.scrollTop += el.scrollHeight - prev.height;
    } else if (prev.room !== conversation.id || lastKey !== prev.lastKey) {
      el.scrollTop = el.scrollHeight;
    }
    prevRef.current = { room: conversation.id, firstId, lastKey, height: el.scrollHeight };
  }, [messages, conversation.id, typingUsers.length]);

  const otherMembers = conversation.memberIds.filter((id) => id !== currentUser.id);
  const onlineOthersCount = otherMembers.filter((id) => onlineUserIds.includes(id)).length;
  const isOnline = onlineOthersCount > 0;
  const statusText =
    conversation.type === 'group'
      ? `${conversation.memberIds.length} thành viên · ${onlineOthersCount + (onlineUserIds.includes(currentUser.id) ? 1 : 0)} trực tuyến`
      : isOnline
        ? 'Đang hoạt động'
        : conversation.subtitle;

  return (
    <main className="flex h-full min-w-0 flex-1 flex-col bg-white dark:bg-slate-950">
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 dark:border-slate-800">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Quay lại danh sách cuộc trò chuyện"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 md:hidden dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <Avatar src={conversation.avatarUrl} name={conversation.title} size="sm" online={isOnline} />
          <div className="min-w-0">
            <h2 className="truncate font-display text-[15px] font-semibold text-slate-900 dark:text-slate-100">{conversation.title}</h2>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">{statusText}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <span
            data-testid="room-status"
            data-joined={joined ? 'yes' : 'no'}
            className={`mr-1 hidden rounded-full px-2 py-0.5 text-[11px] sm:inline ${
              joined ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
            }`}
          >
            {joined ? 'Đã vào phòng' : 'Đang vào phòng…'}
          </span>
          <button
            type="button"
            onClick={() => {
              setShowThreadSearch((v) => !v);
              setThreadQuery('');
            }}
            aria-label="Tìm kiếm trong cuộc trò chuyện"
            aria-pressed={showThreadSearch}
            title="Tìm kiếm trong cuộc trò chuyện"
            className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
              showThreadSearch ? 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <Search className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            onClick={onToggleInfoPanel}
            aria-label="Thông tin cuộc trò chuyện và ảnh tệp đã gửi"
            aria-pressed={showInfoPanel}
            title="Thông tin & Tệp đã chia sẻ"
            className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
              showInfoPanel ? 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <PanelRight className="h-[18px] w-[18px]" />
          </button>
        </div>
      </header>

      {showThreadSearch && (
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
          <Search className="h-4 w-4 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={threadQuery}
            onChange={(e) => setThreadQuery(e.target.value)}
            placeholder="Tìm tin nhắn hoặc tên tệp trong các tin đã tải..."
            aria-label="Nhập từ khóa tìm trong cuộc trò chuyện"
            autoFocus
            className="flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
          {threadQuery && <span className="font-mono text-xs text-slate-500 tabular-nums">{visibleMessages.length} kết quả</span>}
          <button
            type="button"
            onClick={() => {
              setShowThreadSearch(false);
              setThreadQuery('');
            }}
            aria-label="Đóng tìm kiếm trong cuộc trò chuyện"
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div ref={scrollerRef} data-testid="message-list" className="chat-scroll flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        {history.hasOlder && !threadQuery && (
          <div className="mb-3 text-center">
            <button
              type="button"
              onClick={onLoadOlder}
              disabled={history.loadingOlder}
              className="rounded-lg border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {history.loadingOlder ? 'Đang tải…' : 'Tải tin cũ hơn'}
            </button>
          </div>
        )}
        {history.error && (
          <div role="alert" className="mx-auto mb-3 flex max-w-4xl items-center gap-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/50 dark:text-red-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {history.error}
            <button type="button" onClick={onRetryHistory} className="ml-auto underline">
              Thử lại
            </button>
          </div>
        )}

        {visibleMessages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-12 text-center">
            <Avatar src={conversation.avatarUrl} name={conversation.title} size="lg" online={isOnline} />
            <h3 className="mt-4 font-display text-lg font-semibold text-slate-900 dark:text-slate-100">{conversation.title}</h3>
            <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">
              {history.loading
                ? 'Đang tải lịch sử…'
                : threadQuery
                  ? `Không có tin nhắn nào khớp với "${threadQuery}".`
                  : 'Chưa có tin nhắn nào. Hãy soạn tin nhắn, gửi ảnh hoặc đính kèm tệp tin để bắt đầu.'}
            </p>
          </div>
        ) : (
          <div className="mx-auto flex max-w-4xl flex-col gap-1.5">
            {visibleMessages.map((msg, idx) => {
              const prevMsg = visibleMessages[idx - 1];
              const showDateDivider = !prevMsg || !isSameDay(prevMsg.createdAt, msg.createdAt);
              const isOwn = msg.senderId === currentUser.id;
              const isPending = msg.id < 0;
              const isGrouped = !showDateDivider && prevMsg && prevMsg.senderId === msg.senderId && msg.createdAt - prevMsg.createdAt < 4 * 60 * 1000;
              const repliedMsg = msg.replyToId ? messageMap.get(msg.replyToId) : undefined;
              const imageAtts = msg.attachments.filter((a) => a.kind === 'image');
              const fileAtts = msg.attachments.filter((a) => a.kind === 'file');

              return (
                <div
                  key={msg.clientMessageId}
                  data-testid="message"
                  data-id={msg.id}
                  data-cmid={msg.clientMessageId}
                  data-delivery={msg.delivery ?? ''}
                  className={isGrouped ? 'mt-0.5' : 'mt-3'}
                >
                  {showDateDivider && (
                    <div className="my-4 flex items-center justify-center">
                      <span className="font-mono text-xs text-slate-400 tabular-nums dark:text-slate-500">{formatDateSeparator(msg.createdAt)}</span>
                    </div>
                  )}

                  <div className={`group flex items-end gap-2.5 ${isOwn ? 'flex-row-reverse' : 'flex-row'}`}>
                    {!isOwn && <div className="w-7 shrink-0">{!isGrouped && <Avatar src={msg.senderAvatar} name={msg.senderName} size="xs" />}</div>}

                    <div className={`flex max-w-[82%] flex-col sm:max-w-[70%] ${isOwn ? 'items-end' : 'items-start'} ${isPending ? 'opacity-80' : ''}`}>
                      {!isGrouped && (
                        <div className={`mb-1 flex items-center gap-1.5 px-1 text-xs text-slate-500 dark:text-slate-400 ${isOwn ? 'flex-row-reverse' : ''}`}>
                          {!isOwn && <span className="font-medium text-slate-700 dark:text-slate-300">{msg.senderName}</span>}
                          <span className="font-mono text-[11px] tabular-nums">{formatShortTime(msg.createdAt)}</span>
                        </div>
                      )}

                      {repliedMsg && !msg.deleted && (
                        <div className="mb-1 max-w-full rounded-xl bg-slate-100 px-3 py-1.5 text-xs text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
                          <span className="font-medium text-slate-800 dark:text-slate-200">Trả lời {repliedMsg.senderName}: </span>
                          <span className="truncate">{repliedMsg.deleted ? 'Tin nhắn đã thu hồi' : repliedMsg.plainText || 'Tệp đính kèm'}</span>
                        </div>
                      )}

                      <div className={`relative flex items-center gap-1.5 ${isOwn ? 'flex-row-reverse' : 'flex-row'}`}>
                        {msg.deleted ? (
                          <div className="rounded-2xl border border-slate-200 px-4 py-2 text-sm text-slate-400 italic dark:border-slate-800 dark:text-slate-500">
                            Tin nhắn đã được thu hồi
                          </div>
                        ) : (
                          <div className="flex flex-col gap-1.5">
                            {msg.plainText && (
                              <div
                                className={`rounded-2xl px-4 py-2.5 ${
                                  isOwn ? 'rounded-br-md bg-[#0068FF] text-white' : 'rounded-bl-md bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                                }`}
                              >
                                {msg.format === 'html' && msg.version === 1 ? (
                                  <RichTextRenderer html={msg.html} isOwn={isOwn} />
                                ) : (
                                  <p className="text-sm italic opacity-80">[Định dạng nội dung không được hỗ trợ]</p>
                                )}
                              </div>
                            )}

                            {imageAtts.map((att) => (
                              <figure key={att.id} className="max-w-md">
                                <button
                                  type="button"
                                  onClick={() => onOpenLightbox(att)}
                                  aria-label={`Xem phóng to ảnh ${att.name}`}
                                  className="group/img relative block overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 text-left dark:border-slate-800 dark:bg-slate-900"
                                >
                                  <img
                                    src={att.url}
                                    alt={att.caption || att.name}
                                    width={att.width}
                                    height={att.height}
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    className="block h-auto max-h-80 w-auto max-w-full object-cover transition-transform duration-200 group-hover/img:scale-[1.02]"
                                  />
                                </button>
                                {att.caption && <figcaption className="mt-1 px-1 text-xs text-slate-500 dark:text-slate-400">{att.caption}</figcaption>}
                              </figure>
                            ))}

                            {fileAtts.length > 0 && (
                              <div className="flex flex-col gap-1.5">
                                {fileAtts.map((att) => (
                                  <a
                                    key={att.id}
                                    href={`${att.url}?download=1`}
                                    download={att.name}
                                    className={`flex items-center gap-3 rounded-2xl border px-3.5 py-2.5 transition-colors ${
                                      isOwn
                                        ? 'border-blue-500/40 bg-blue-50 text-slate-900 hover:bg-blue-100/80 dark:border-blue-800 dark:bg-blue-950/50 dark:text-slate-100 dark:hover:bg-blue-950'
                                        : 'border-slate-200 bg-slate-50 text-slate-900 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800'
                                    }`}
                                  >
                                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400">
                                      <FileText className="h-5 w-5" />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-sm font-medium">{att.name}</p>
                                      <p className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">{formatFileSize(att.size)} · Tải xuống</p>
                                    </div>
                                    <Download className="h-4 w-4 shrink-0 text-slate-400" />
                                  </a>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {!msg.deleted && !isPending && (
                          <div className="relative flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                            <button
                              type="button"
                              onClick={() => setOpenReactionMsgId((cur) => (cur === msg.id ? null : msg.id))}
                              aria-label={`Thả cảm xúc cho tin nhắn của ${msg.senderName}`}
                              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                            >
                              <SmilePlus className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setReplyTo(msg)}
                              aria-label={`Trả lời tin nhắn của ${msg.senderName}`}
                              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                            >
                              <Reply className="h-4 w-4" />
                            </button>
                            {isOwn && (
                              <button
                                type="button"
                                onClick={() => onDeleteMessage(msg.id)}
                                aria-label="Thu hồi tin nhắn"
                                title="Thu hồi tin nhắn (chỉ trên trình duyệt đã gửi)"
                                className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {openReactionMsgId === msg.id && (
                              <div
                                className={`absolute bottom-8 z-30 flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2 py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900 ${
                                  isOwn ? 'right-0' : 'left-0'
                                }`}
                              >
                                {REACTION_CHOICES.map((em) => (
                                  <button
                                    key={em}
                                    type="button"
                                    onClick={() => {
                                      onToggleReaction(msg.id, em);
                                      setOpenReactionMsgId(null);
                                    }}
                                    aria-label={`Chọn cảm xúc ${em}`}
                                    className="flex h-7 w-7 items-center justify-center rounded-lg text-base transition-transform hover:scale-120"
                                  >
                                    {em}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {msg.reactions.length > 0 && !msg.deleted && (
                        <div className="mt-1 flex flex-wrap items-center gap-1 px-1">
                          {msg.reactions.map((r) => {
                            const reactedByMe = r.userIds.includes(currentUser.id);
                            return (
                              <button
                                key={r.emoji}
                                type="button"
                                onClick={() => onToggleReaction(msg.id, r.emoji)}
                                aria-label={`Cảm xúc ${r.emoji} (${r.userIds.length})`}
                                className={`inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 text-xs transition-colors ${
                                  reactedByMe
                                    ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-700 dark:bg-blue-950/70 dark:text-blue-300'
                                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                                }`}
                              >
                                <span>{r.emoji}</span>
                                <span className="font-mono text-[11px] tabular-nums">{r.userIds.length}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Trạng thái gửi: chỉ báo "đã gửi" sau khi có ack chứa id do server cấp */}
                      {msg.delivery && <DeliveryStatus msg={msg} onRetry={onRetryMessage} onDiscard={onDiscardMessage} />}
                    </div>
                  </div>
                </div>
              );
            })}

            {typingUsers.length > 0 && (
              <div className="mt-2 flex items-center gap-2 px-1 text-xs text-slate-500 dark:text-slate-400">
                <span>{typingUsers.map((t) => t.userName).join(', ')} đang nhập...</span>
              </div>
            )}
          </div>
        )}
      </div>

      <WysiwygComposer
        key={conversation.id}
        roomId={conversation.id}
        replyToMessage={replyTo}
        onCancelReply={() => setReplyTo(null)}
        onSend={onSendMessage}
        onTypingChange={onTypingChange}
      />
    </main>
  );
}

function DeliveryStatus({ msg, onRetry, onDiscard }: { msg: ChatMessage; onRetry: (cmid: string) => void; onDiscard: (cmid: string) => void }) {
  if (msg.delivery === 'sent') {
    return (
      <span data-testid="delivery-sent" className="mt-0.5 inline-flex items-center gap-1 px-1 text-[11px] text-emerald-600 dark:text-emerald-400">
        <Check className="h-3 w-3" /> Đã gửi
      </span>
    );
  }
  if (msg.delivery === 'sending') {
    return (
      <span data-testid="delivery-sending" className="mt-0.5 inline-flex items-center gap-1 px-1 text-[11px] text-slate-400">
        <Loader2 className="h-3 w-3 animate-spin" /> Đang gửi…
      </span>
    );
  }
  return (
    <span data-testid="delivery-failed" className="mt-0.5 inline-flex flex-wrap items-center gap-2 px-1 text-[11px] text-red-600 dark:text-red-400">
      <AlertCircle className="h-3 w-3" />
      {msg.deliveryError ?? 'Gửi lỗi'}
      <button type="button" onClick={() => onRetry(msg.clientMessageId)} className="inline-flex items-center gap-0.5 font-medium underline">
        <RotateCw className="h-3 w-3" /> Gửi lại
      </button>
      <button type="button" onClick={() => onDiscard(msg.clientMessageId)} className="underline">
        Bỏ
      </button>
    </span>
  );
}
