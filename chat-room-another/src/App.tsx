import { useCallback, useEffect, useMemo, useState } from 'react';
import { MessageSquare, X } from 'lucide-react';
import type { Attachment, Conversation, UserProfile } from './types/chat';
import { useChatSocket } from './hooks/useChatSocket';
import { loadTabProfile, saveTabProfile, tabRoom } from './lib/identity';
import { Sidebar } from './components/Sidebar';
import { ChatThread } from './components/ChatThread';
import { InfoDrawer } from './components/InfoDrawer';
import { ImageLightbox } from './components/ImageLightbox';
import { NewConversationModal, ProfileModal } from './components/Modals';

const DEFAULT_USER: UserProfile = {
  id: 'user-lan-phuong',
  name: 'Lan Phương',
  role: 'Trưởng nhóm Sản phẩm',
  avatarUrl: '/src/assets/images/avatar_current_user_1796354687813.jpg',
  accentColor: '#0068ff',
};

export default function App() {
  // Mỗi tab đóng vai một hồ sơ (lưu sessionStorage): reload giữ nguyên hồ sơ và phòng đang mở
  const [currentUser, setCurrentUser] = useState<UserProfile>(() => loadTabProfile(DEFAULT_USER));
  const [activeRoomId, setActiveRoomId] = useState<string | null>(() => tabRoom.get() ?? 'room-design-team');
  const [mobileView, setMobileView] = useState<'list' | 'chat'>('chat');
  const [showInfoPanel, setShowInfoPanel] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true));
  const [searchQuery, setSearchQuery] = useState('');
  const [filterTab, setFilterTab] = useState<'all' | 'unread' | 'group'>('all');
  const [darkMode, setDarkMode] = useState(false);
  const [showNewRoomModal, setShowNewRoomModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [lightboxAttachment, setLightboxAttachment] = useState<Attachment | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 1024) setShowInfoPanel(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    tabRoom.set(activeRoomId);
  }, [activeRoomId]);

  const handleRoomCreated = useCallback((conv: Conversation) => {
    setActiveRoomId(conv.id);
    setMobileView('chat');
  }, []);

  const chat = useChatSocket(currentUser, activeRoomId, handleRoomCreated);
  const { conversations, messagesByRoom, typingUsers } = chat;

  // Phòng đang chọn không còn tồn tại -> chọn phòng đầu tiên
  useEffect(() => {
    if (conversations.length === 0) return;
    if (!activeRoomId || !conversations.some((c) => c.id === activeRoomId)) setActiveRoomId(conversations[0].id);
  }, [conversations, activeRoomId]);

  const activeConversation = useMemo(() => conversations.find((c) => c.id === activeRoomId) ?? null, [conversations, activeRoomId]);
  const activeMessages = activeConversation ? (messagesByRoom[activeConversation.id] ?? []) : [];
  const activeTypingUsers = useMemo(
    () => (activeConversation ? typingUsers.filter((t) => t.roomId === activeConversation.id) : []),
    [typingUsers, activeConversation],
  );

  const handleSelectRoom = (roomId: string) => {
    setActiveRoomId(roomId);
    chat.markRoomRead(roomId);
    setMobileView('chat');
  };

  const handleSelectProfile = (nextUser: UserProfile) => {
    setCurrentUser(nextUser);
    saveTabProfile(nextUser);
    chat.syncUserProfile(nextUser);
  };

  const sendTyping = chat.sendTyping;
  const roomIdForTyping = activeConversation?.id;
  const onTypingChange = useCallback((isTyping: boolean) => {
    if (roomIdForTyping) sendTyping(roomIdForTyping, isTyping);
  }, [sendTyping, roomIdForTyping]);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {chat.errorBanner && (
        <div
          role="alert"
          data-testid="error-banner"
          className="fixed top-4 right-4 z-50 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700 shadow-lg dark:border-red-900 dark:bg-red-950 dark:text-red-200"
        >
          <span>{chat.errorBanner}</span>
          <button type="button" onClick={chat.clearErrorBanner} aria-label="Đóng cảnh báo" className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className={`${mobileView === 'list' ? 'flex w-full' : 'hidden'} h-full md:flex md:w-auto`}>
        <Sidebar
          conversations={conversations}
          messagesByRoom={messagesByRoom}
          unreadByRoom={chat.unreadByRoom}
          activeRoomId={activeConversation?.id ?? null}
          onlineUserIds={chat.onlineUserIds}
          currentUser={currentUser}
          connectionStatus={chat.status}
          socketState={chat.socketState}
          onSimulateOffline={(on) => chat.socket.setSimulatedOffline(on)}
          isLoading={chat.isLoading}
          searchQuery={searchQuery}
          filterTab={filterTab}
          darkMode={darkMode}
          onSearchChange={setSearchQuery}
          onFilterTabChange={setFilterTab}
          onSelectRoom={handleSelectRoom}
          onOpenNewRoom={() => setShowNewRoomModal(true)}
          onOpenProfile={() => setShowProfileModal(true)}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
        />
      </div>

      <div className={`${mobileView === 'chat' ? 'flex' : 'hidden'} h-full min-w-0 flex-1 md:flex`}>
        {activeConversation ? (
          <ChatThread
            conversation={activeConversation}
            messages={activeMessages}
            currentUser={currentUser}
            onlineUserIds={chat.onlineUserIds}
            typingUsers={activeTypingUsers}
            showInfoPanel={showInfoPanel}
            history={chat.history}
            joined={chat.joinedRoomId === activeConversation.id}
            onBackMobile={() => setMobileView('list')}
            onToggleInfoPanel={() => setShowInfoPanel((v) => !v)}
            onSendMessage={({ html, attachments, replyToId }) => chat.sendMessage({ roomId: activeConversation.id, html, attachments, replyToId })}
            onRetryMessage={chat.retryMessage}
            onDiscardMessage={chat.discardMessage}
            onToggleReaction={(messageId, emoji) => chat.toggleReaction(activeConversation.id, messageId, emoji)}
            onDeleteMessage={(messageId) => chat.deleteMessage(activeConversation.id, messageId)}
            onTypingChange={onTypingChange}
            onOpenLightbox={(att) => setLightboxAttachment(att)}
            onLoadOlder={() => void chat.loadOlder()}
            onRetryHistory={chat.retryHistory}
          />
        ) : (
          <main className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <MessageSquare className="h-7 w-7" />
            </div>
            <h2 className="mt-4 font-display text-lg font-semibold">{chat.isLoading ? 'Đang tải…' : 'Chọn một cuộc trò chuyện'}</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Hoặc tạo phòng mới để bắt đầu nhắn tin real-time.</p>
          </main>
        )}
      </div>

      {showInfoPanel && activeConversation && (
        <div
          onClick={() => {
            if (window.innerWidth < 1024) setShowInfoPanel(false);
          }}
          className="fixed inset-0 z-40 flex justify-end bg-slate-950/45 lg:static lg:z-auto lg:bg-transparent"
        >
          <div onClick={(e) => e.stopPropagation()} className="h-full w-[88vw] max-w-[320px] lg:w-auto lg:max-w-none">
            <InfoDrawer
              conversation={activeConversation}
              messages={activeMessages}
              directory={chat.directory}
              onlineUserIds={chat.onlineUserIds}
              onClose={() => setShowInfoPanel(false)}
              onOpenLightbox={(att) => setLightboxAttachment(att)}
            />
          </div>
        </div>
      )}

      {showNewRoomModal && (
        <NewConversationModal
          directory={chat.directory}
          currentUserId={currentUser.id}
          onClose={() => setShowNewRoomModal(false)}
          onCreate={(title, type, memberIds) => chat.createConversation(title, type, memberIds)}
        />
      )}

      {showProfileModal && (
        <ProfileModal currentUser={currentUser} directory={chat.directory} onClose={() => setShowProfileModal(false)} onSelectUser={handleSelectProfile} />
      )}

      {lightboxAttachment && <ImageLightbox attachment={lightboxAttachment} onClose={() => setLightboxAttachment(null)} />}
    </div>
  );
}
