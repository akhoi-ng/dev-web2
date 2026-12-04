import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  FileText,
  PanelRight,
  Reply,
  Search,
  SmilePlus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Attachment,
  ChatMessage,
  Conversation,
  TypingUser,
  UserProfile,
} from '../types/chat';
import {
  formatDateSeparator,
  formatFileSize,
  formatShortTime,
  isSameDay,
} from '../utils/chatLogic';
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
  onBackMobile: () => void;
  onToggleInfoPanel: () => void;
  onSendMessage: (params: {
    html: string;
    attachments: Attachment[];
    replyToId?: string;
  }) => void;
  onToggleReaction: (messageId: string, emoji: string) => void;
  onDeleteMessage: (messageId: string) => void;
  onTypingChange: (isTyping: boolean) => void;
  onOpenLightbox: (attachment: Attachment) => void;
}

const REACTION_CHOICES = ['👍', '❤️', '😂', '😮', '🔥'];

export function ChatThread({
  conversation,
  messages,
  currentUser,
  onlineUserIds,
  typingUsers,
  showInfoPanel,
  onBackMobile,
  onToggleInfoPanel,
  onSendMessage,
  onToggleReaction,
  onDeleteMessage,
  onTypingChange,
  onOpenLightbox,
}: ChatThreadProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [showThreadSearch, setShowThreadSearch] = useState(false);
  const [threadQuery, setThreadQuery] = useState('');
  const [openReactionMsgId, setOpenReactionMsgId] = useState<string | null>(null);

  const messageMap = useMemo(() => {
    const map = new Map<string, ChatMessage>();
    for (const m of messages) map.set(m.id, m);
    return map;
  }, [messages]);

  const visibleMessages = useMemo(() => {
    const q = threadQuery.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        !m.deleted &&
        (m.plainText.toLowerCase().includes(q) ||
          m.senderName.toLowerCase().includes(q) ||
          m.attachments.some((a) => a.name.toLowerCase().includes(q)))
    );
  }, [messages, threadQuery]);

  // Clear reply & search when changing conversations
  useEffect(() => {
    setReplyTo(null);
    setShowThreadSearch(false);
    setThreadQuery('');
    setOpenReactionMsgId(null);
  }, [conversation.id]);

  // Scroll smoothly to bottom on new message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, conversation.id]);

  const otherMembers = conversation.memberIds.filter((id) => id !== currentUser.id);
  const onlineOthersCount = otherMembers.filter((id) => onlineUserIds.includes(id)).length;
  const isOnline = onlineOthersCount > 0;

  const statusText =
    conversation.type === 'group'
      ? `${conversation.memberIds.length} thành viên · ${onlineOthersCount + 1} trực tuyến`
      : isOnline
        ? 'Đang hoạt động'
        : conversation.subtitle;

  return (
    <main className="flex h-full min-w-0 flex-1 flex-col bg-white dark:bg-slate-950">
      {/* Top Chat Header */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 dark:border-slate-800">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Quay lại danh sách cuộc trò chuyện"
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 md:hidden"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>

          <Avatar
            src={conversation.avatarUrl}
            name={conversation.title}
            size="sm"
            online={isOnline}
          />
          <div className="min-w-0">
            <h2 className="truncate font-display text-[15px] font-semibold text-slate-900 dark:text-slate-100">
              {conversation.title}
            </h2>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {statusText}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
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
              showThreadSearch
                ? 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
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
              showInfoPanel
                ? 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            <PanelRight className="h-[18px] w-[18px]" />
          </button>
        </div>
      </header>

      {/* Optional in-thread search bar */}
      {showThreadSearch && (
        <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
          <Search className="h-4 w-4 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={threadQuery}
            onChange={(e) => setThreadQuery(e.target.value)}
            placeholder="Tìm tin nhắn hoặc tên tệp trong cuộc trò chuyện này..."
            aria-label="Nhập từ khóa tìm trong cuộc trò chuyện"
            autoFocus
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 outline-none dark:text-slate-100"
          />
          {threadQuery && (
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {visibleMessages.length} kết quả
            </span>
          )}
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

      {/* Messages Stream */}
      <div
        data-testid="message-list"
        className="chat-scroll flex-1 overflow-y-auto px-4 py-5 sm:px-6"
      >
        {visibleMessages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-12 text-center">
            <Avatar
              src={conversation.avatarUrl}
              name={conversation.title}
              size="lg"
              online={isOnline}
            />
            <h3 className="mt-4 font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              {conversation.title}
            </h3>
            <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">
              {threadQuery
                ? `Không có tin nhắn nào khớp với "${threadQuery}".`
                : 'Chưa có tin nhắn nào. Hãy soạn tin nhắn WYSIWYG, gửi ảnh hoặc đính kèm tệp tin để bắt đầu.'}
            </p>
          </div>
        ) : (
          <div className="mx-auto flex max-w-4xl flex-col gap-1.5">
            {visibleMessages.map((msg, idx) => {
              const prevMsg = visibleMessages[idx - 1];
              const showDateDivider =
                !prevMsg || !isSameDay(prevMsg.createdAt, msg.createdAt);
              const isOwn = msg.senderId === currentUser.id;
              const isGrouped =
                !showDateDivider &&
                prevMsg &&
                prevMsg.senderId === msg.senderId &&
                msg.createdAt - prevMsg.createdAt < 4 * 60 * 1000;

              const repliedMsg = msg.replyToId ? messageMap.get(msg.replyToId) : undefined;
              const imageAtts = msg.attachments.filter((a) => a.kind === 'image');
              const fileAtts = msg.attachments.filter((a) => a.kind === 'file');

              return (
                <div key={msg.id} className={isGrouped ? 'mt-0.5' : 'mt-3'}>
                  {showDateDivider && (
                    <div className="my-4 flex items-center justify-center">
                      <span className="font-mono text-xs text-slate-400 tabular-nums dark:text-slate-500">
                        {formatDateSeparator(msg.createdAt)}
                      </span>
                    </div>
                  )}

                  <div
                    className={`group flex items-end gap-2.5 ${
                      isOwn ? 'flex-row-reverse' : 'flex-row'
                    }`}
                  >
                    {/* Sender avatar for incoming messages */}
                    {!isOwn && (
                      <div className="w-7 shrink-0">
                        {!isGrouped && (
                          <Avatar
                            src={msg.senderAvatar}
                            name={msg.senderName}
                            size="xs"
                          />
                        )}
                      </div>
                    )}

                    <div
                      className={`flex max-w-[82%] flex-col sm:max-w-[70%] ${
                        isOwn ? 'items-end' : 'items-start'
                      }`}
                    >
                      {/* Sender name & timestamp */}
                      {!isGrouped && (
                        <div
                          className={`mb-1 flex items-center gap-1.5 px-1 text-xs text-slate-500 dark:text-slate-400 ${
                            isOwn ? 'flex-row-reverse' : ''
                          }`}
                        >
                          {!isOwn && (
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {msg.senderName}
                            </span>
                          )}
                          <span className="font-mono text-[11px] tabular-nums">
                            {formatShortTime(msg.createdAt)}
                          </span>
                        </div>
                      )}

                      {/* Quoted reply reference */}
                      {repliedMsg && !msg.deleted && (
                        <div className="mb-1 max-w-full rounded-xl bg-slate-100 px-3 py-1.5 text-xs text-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            Trả lời {repliedMsg.senderName}:{' '}
                          </span>
                          <span className="truncate">
                            {repliedMsg.deleted
                              ? 'Tin nhắn đã thu hồi'
                              : repliedMsg.plainText || 'Tệp đính kèm'}
                          </span>
                        </div>
                      )}

                      {/* Bubble + hover actions wrapper */}
                      <div
                        className={`relative flex items-center gap-1.5 ${
                          isOwn ? 'flex-row-reverse' : 'flex-row'
                        }`}
                      >
                        {msg.deleted ? (
                          <div className="rounded-2xl border border-slate-200 px-4 py-2 text-sm italic text-slate-400 dark:border-slate-800 dark:text-slate-500">
                            Tin nhắn đã được thu hồi
                          </div>
                        ) : (
                          <div className="flex flex-col gap-1.5">
                            {/* Rich text bubble */}
                            {msg.plainText && (
                              <div
                                className={`rounded-2xl px-4 py-2.5 ${
                                  isOwn
                                    ? 'rounded-br-md bg-[#0068FF] text-white'
                                    : 'rounded-bl-md bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                                }`}
                              >
                                <RichTextRenderer html={msg.html} isOwn={isOwn} />
                              </div>
                            )}

                            {/* Image attachments */}
                            {imageAtts.length > 0 && (
                              <div
                                className={`grid gap-1.5 ${
                                  imageAtts.length === 1
                                    ? 'grid-cols-1'
                                    : 'grid-cols-2'
                                }`}
                              >
                                {imageAtts.map((att) => (
                                  <button
                                    key={att.id}
                                    type="button"
                                    onClick={() => onOpenLightbox(att)}
                                    aria-label={`Xem phóng to ảnh ${att.name}`}
                                    className="group/img relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 text-left dark:border-slate-800 dark:bg-slate-900"
                                  >
                                    <img
                                      src={att.url}
                                      alt={att.name}
                                      referrerPolicy="no-referrer"
                                      className={`block object-cover transition-transform duration-200 group-hover/img:scale-[1.02] ${
                                        imageAtts.length === 1
                                          ? 'max-h-80 w-full max-w-md'
                                          : 'h-44 w-44 sm:h-48 sm:w-52'
                                      }`}
                                    />
                                  </button>
                                ))}
                              </div>
                            )}

                            {/* File attachment cards */}
                            {fileAtts.length > 0 && (
                              <div className="flex flex-col gap-1.5">
                                {fileAtts.map((att) => (
                                  <a
                                    key={att.id}
                                    href={`${att.url}?download=1&name=${encodeURIComponent(att.name)}`}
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
                                      <p className="truncate text-sm font-medium">
                                        {att.name}
                                      </p>
                                      <p className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                                        {formatFileSize(att.size)} · Tải xuống
                                      </p>
                                    </div>
                                    <Download className="h-4 w-4 shrink-0 text-slate-400" />
                                  </a>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Hover Message Actions */}
                        {!msg.deleted && (
                          <div className="relative flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                            <button
                              type="button"
                              onClick={() =>
                                setOpenReactionMsgId((cur) =>
                                  cur === msg.id ? null : msg.id
                                )
                              }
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

                      {/* Existing reactions strip */}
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
                                <span className="font-mono text-[11px] tabular-nums">
                                  {r.userIds.length}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Live WebSocket Typing Indicator */}
            {typingUsers.length > 0 && (
              <div className="mt-2 flex items-center gap-2 px-1 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {typingUsers.map((t) => t.userName).join(', ')} đang nhập...
                </span>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* WYSIWYG Composer */}
      <WysiwygComposer
        roomId={conversation.id}
        replyToMessage={replyTo}
        onCancelReply={() => setReplyTo(null)}
        onSend={onSendMessage}
        onTypingChange={onTypingChange}
      />
    </main>
  );
}
