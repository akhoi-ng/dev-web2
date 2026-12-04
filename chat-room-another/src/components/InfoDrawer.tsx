import { useMemo, useState } from 'react';
import { Download, FileText, Image as ImageIcon, Users, X } from 'lucide-react';
import type { Attachment, ChatMessage, Conversation, UserProfile } from '../types/chat';
import { collectRoomAttachments, formatFileSize, formatShortTime } from '../utils/chatLogic';
import { Avatar } from './Avatar';

interface InfoDrawerProps {
  conversation: Conversation;
  messages: ChatMessage[];
  directory: UserProfile[];
  onlineUserIds: string[];
  onClose: () => void;
  onOpenLightbox: (attachment: Attachment) => void;
}

export function InfoDrawer({
  conversation,
  messages,
  directory,
  onlineUserIds,
  onClose,
  onOpenLightbox,
}: InfoDrawerProps) {
  const [activeTab, setActiveTab] = useState<'media' | 'files'>('media');

  const { images, files } = useMemo(() => collectRoomAttachments(messages), [messages]);
  const members = useMemo(
    () =>
      conversation.memberIds
        .map((id) => directory.find((u) => u.id === id))
        .filter((u): u is UserProfile => Boolean(u)),
    [conversation.memberIds, directory]
  );

  return (
    <aside
      aria-label="Thông tin cuộc trò chuyện"
      className="flex h-full w-full flex-col border-l border-slate-200 bg-slate-50 shadow-2xl dark:border-slate-800 dark:bg-slate-900 lg:w-[300px] lg:shadow-none xl:w-[320px] shrink-0"
    >
      <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
          Chi tiết hội thoại
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng bảng chi tiết"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="chat-scroll flex-1 overflow-y-auto px-4 py-5">
        {/* Conversation Profile Summary */}
        <div className="flex flex-col items-center text-center">
          <Avatar src={conversation.avatarUrl} name={conversation.title} size="lg" />
          <h4 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            {conversation.title}
          </h4>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {conversation.subtitle}
          </p>
        </div>

        {/* Members Section */}
        <div className="mt-6 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="mb-2.5 flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              Thành viên
            </span>
            <span className="font-mono tabular-nums">{members.length}</span>
          </div>
          <ul className="space-y-2">
            {members.map((member) => {
              const online = onlineUserIds.includes(member.id);
              return (
                <li key={member.id} className="flex items-center gap-2.5">
                  <Avatar
                    src={member.avatarUrl}
                    name={member.name}
                    size="xs"
                    online={online}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                      {member.name}
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {member.role} {online ? '· Trực tuyến' : ''}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Shared Media & Files Tabs */}
        <div className="mt-6 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div
            role="tablist"
            aria-label="Ảnh và tệp đã chia sẻ"
            className="grid grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-800"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'media'}
              onClick={() => setActiveTab('media')}
              className={`rounded-lg py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'media'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Ảnh ({images.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'files'}
              onClick={() => setActiveTab('files')}
              className={`rounded-lg py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'files'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Tệp tin ({files.length})
            </button>
          </div>

          {activeTab === 'media' ? (
            images.length === 0 ? (
              <div className="mt-5 flex flex-col items-center py-6 text-center">
                <ImageIcon className="h-7 w-7 text-slate-300 dark:text-slate-700" />
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Chưa có hình ảnh nào được gửi trong hội thoại này.
                </p>
              </div>
            ) : (
              <div className="mt-3 grid grid-cols-3 gap-1.5">
                {images.map((img) => (
                  <button
                    key={`${img.messageId}-${img.id}`}
                    type="button"
                    onClick={() => onOpenLightbox(img)}
                    aria-label={`Xem ảnh ${img.name}`}
                    className="aspect-square overflow-hidden rounded-lg border border-slate-200 bg-slate-200/50 dark:border-slate-800 dark:bg-slate-800"
                  >
                    <img
                      src={img.url}
                      alt={img.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-200 hover:scale-105"
                    />
                  </button>
                ))}
              </div>
            )
          ) : files.length === 0 ? (
            <div className="mt-5 flex flex-col items-center py-6 text-center">
              <FileText className="h-7 w-7 text-slate-300 dark:text-slate-700" />
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                Chưa có tệp tin nào được chia sẻ.
              </p>
            </div>
          ) : (
            <ul className="mt-3 space-y-2">
              {files.map((file) => (
                <li key={`${file.messageId}-${file.id}`}>
                  <a
                    href={`${file.url}?download=1&name=${encodeURIComponent(file.name)}`}
                    download={file.name}
                    className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left transition-colors hover:border-blue-400 dark:border-slate-800 dark:bg-slate-950 dark:hover:border-blue-600"
                  >
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                        {file.name}
                      </p>
                      <p className="font-mono text-[11px] text-slate-400 tabular-nums dark:text-slate-500">
                        {formatFileSize(file.size)} · {formatShortTime(file.createdAt)}
                      </p>
                    </div>
                    <Download className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </aside>
  );
}
