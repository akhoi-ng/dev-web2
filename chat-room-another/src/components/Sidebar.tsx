import { useMemo } from 'react';
import {
  MessageSquarePlus,
  Moon,
  Search,
  Sun,
  UserCog,
  Users,
  WifiOff,
} from 'lucide-react';
import type { ChatMessage, Conversation, UserProfile } from '../types/chat';
import type { ConnectionStatus } from '../hooks/useChatSocket';
import type { SocketState } from '../lib/socket';
import {
  filterAndSortConversations,
  formatShortTime,
  getConversationPreview,
} from '../utils/chatLogic';
import { Avatar } from './Avatar';

interface SidebarProps {
  conversations: Conversation[];
  messagesByRoom: Record<string, ChatMessage[]>;
  unreadByRoom: Record<string, number>;
  activeRoomId: string | null;
  onlineUserIds: string[];
  currentUser: UserProfile;
  connectionStatus: ConnectionStatus;
  socketState: SocketState;
  onSimulateOffline: (on: boolean) => void;
  isLoading?: boolean;
  searchQuery: string;
  filterTab: 'all' | 'unread' | 'group';
  darkMode: boolean;
  onSearchChange: (q: string) => void;
  onFilterTabChange: (tab: 'all' | 'unread' | 'group') => void;
  onSelectRoom: (roomId: string) => void;
  onOpenNewRoom: () => void;
  onOpenProfile: () => void;
  onToggleDarkMode: () => void;
}

export function Sidebar({
  conversations,
  messagesByRoom,
  unreadByRoom,
  activeRoomId,
  onlineUserIds,
  currentUser,
  connectionStatus,
  socketState,
  onSimulateOffline,
  isLoading = false,
  searchQuery,
  filterTab,
  darkMode,
  onSearchChange,
  onFilterTabChange,
  onSelectRoom,
  onOpenNewRoom,
  onOpenProfile,
  onToggleDarkMode,
}: SidebarProps) {
  const filtered = useMemo(
    () =>
      filterAndSortConversations(
        conversations,
        messagesByRoom,
        unreadByRoom,
        searchQuery,
        filterTab
      ),
    [conversations, messagesByRoom, unreadByRoom, searchQuery, filterTab]
  );

  const isRoomOnline = (conv: Conversation): boolean => {
    const others = conv.memberIds.filter((id) => id !== currentUser.id);
    return others.some((id) => onlineUserIds.includes(id));
  };

  return (
    <aside className="flex h-full w-full flex-col border-r border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-900 md:w-[320px] lg:w-[340px] shrink-0">
      {/* Sidebar header */}
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3">
        <div className="min-w-0">
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Sóng Chat
          </h1>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span
              className={`h-2 w-2 rounded-full ${
                connectionStatus === 'connected'
                  ? 'bg-emerald-500'
                  : 'bg-amber-500'
              }`}
              aria-hidden="true"
            />
            <span data-testid="connection-status" data-status={connectionStatus}>
              {connectionStatus === 'connected'
                ? 'Đã kết nối WebSocket'
                : connectionStatus === 'reconnecting'
                  ? 'Đang kết nối lại...'
                  : 'Đang kết nối...'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label={darkMode ? 'Chuyển sang chế độ sáng' : 'Chuyển sang chế độ tối'}
            title={darkMode ? 'Chế độ sáng' : 'Chế độ tối'}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            {darkMode ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
          </button>
          <button
            type="button"
            onClick={onOpenNewRoom}
            aria-label="Tạo cuộc trò chuyện mới"
            title="Tạo cuộc trò chuyện mới"
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white transition-colors hover:bg-blue-700"
          >
            <MessageSquarePlus className="h-[18px] w-[18px]" />
          </button>
        </div>
      </div>

      {/* Search bar */}
      <div className="px-4 pb-3">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Tìm kiếm tin nhắn, tệp tin..."
            aria-label="Tìm kiếm cuộc trò chuyện"
            className="h-10 w-full rounded-xl border border-slate-200 bg-white pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition-colors focus:border-blue-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
          />
        </div>

        {/* Segmented filter tabs */}
        <div
          role="tablist"
          aria-label="Lọc cuộc trò chuyện"
          className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-800/80"
        >
          {(
            [
              { id: 'all', label: 'Tất cả' },
              { id: 'unread', label: 'Chưa đọc' },
              { id: 'group', label: 'Nhóm' },
            ] as const
          ).map((tab) => {
            const active = filterTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onFilterTabChange(tab.id)}
                className={`rounded-lg py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Conversations list */}
      <nav
        aria-label="Danh sách cuộc trò chuyện"
        className="chat-scroll flex-1 overflow-y-auto px-2.5 pb-3"
      >
        {isLoading ? (
          <div aria-busy="true" className="space-y-2 px-2 py-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center gap-3 rounded-xl px-2 py-2">
                <div className="h-11 w-11 shrink-0 animate-pulse rounded-full bg-slate-200 dark:bg-slate-800" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-2/3 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-3 w-5/6 animate-pulse rounded bg-slate-200/80 dark:bg-slate-800/80" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Không tìm thấy cuộc trò chuyện nào
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Thử từ khóa khác hoặc tạo phòng trò chuyện mới.
            </p>
            <button
              type="button"
              onClick={onOpenNewRoom}
              className="mt-3 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
            >
              Tạo cuộc trò chuyện
            </button>
          </div>
        ) : (
          <ul className="space-y-1">
            {filtered.map((conv) => {
              const lastMsg = conv.lastMessage;
              const unread = unreadByRoom[conv.id] ?? 0;
              const selected = conv.id === activeRoomId;
              const online = isRoomOnline(conv);

              return (
                <li key={conv.id}>
                  <button
                    type="button"
                    data-testid={`room-${conv.id}`}
                    onClick={() => onSelectRoom(conv.id)}
                    aria-current={selected ? 'page' : undefined}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                      selected
                        ? 'bg-blue-50 text-slate-900 dark:bg-blue-950/60 dark:text-white'
                        : 'text-slate-800 hover:bg-slate-200/50 dark:text-slate-200 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <Avatar
                      src={conv.avatarUrl}
                      name={conv.title}
                      size="md"
                      online={online}
                      isGroup={conv.type === 'group'}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span
                          className={`truncate text-sm ${
                            unread > 0 || selected
                              ? 'font-semibold text-slate-950 dark:text-white'
                              : 'font-medium text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {conv.title}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums dark:text-slate-500">
                          {formatShortTime(lastMsg?.createdAt ?? conv.updatedAt)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p
                          className={`truncate text-xs ${
                            unread > 0
                              ? 'font-medium text-slate-900 dark:text-slate-100'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {conv.type === 'group' && lastMsg && !lastMsg.deleted
                            ? `${lastMsg.senderName.split(' ').slice(-1)[0]}: ${getConversationPreview(conv)}`
                            : getConversationPreview(conv)}
                        </p>
                        {unread > 0 ? (
                          <span data-testid={`unread-${conv.id}`} className="shrink-0 font-mono text-xs font-bold text-blue-600 tabular-nums dark:text-blue-400">
                            {unread}
                          </span>
                        ) : conv.type === 'group' ? (
                          <Users
                            className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500"
                            aria-hidden="true"
                          />
                        ) : null}
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      {/* Current User Footer Switcher */}
      <div className="border-t border-slate-200 px-3 py-2.5 dark:border-slate-800">
        <button
          type="button"
          onClick={onOpenProfile}
          className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-slate-200/60 dark:hover:bg-slate-800"
        >
          <Avatar
            src={currentUser.avatarUrl}
            name={currentUser.name}
            size="sm"
            online={connectionStatus === 'connected'}
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
              {currentUser.name}
            </p>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {currentUser.role} · Đổi hồ sơ
            </p>
          </div>
          <UserCog className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        </button>

        {/* Dùng khi quay video kiểm thử: đóng WebSocket và chặn tự nối lại cho tới khi tắt */}
        <details className="mt-1.5 px-2 text-[11px] text-slate-500 dark:text-slate-400">
          <summary className="cursor-pointer select-none">Công cụ kiểm thử</summary>
          <div className="mt-1.5 space-y-1.5">
            <div>
              connectionId: <code data-testid="connection-id">{socketState.connectionId ?? '-'}</code>
            </div>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="simulate-offline"
                checked={socketState.simulatedOffline}
                onChange={(e) => onSimulateOffline(e.target.checked)}
              />
              <WifiOff className="h-3 w-3" aria-hidden="true" />
              Mô phỏng mất kết nối WebSocket
            </label>
            <a className="block underline" href="/api/debug/connections" target="_blank" rel="noreferrer">
              Xem membership trên server
            </a>
          </div>
        </details>
      </div>
    </aside>
  );
}
