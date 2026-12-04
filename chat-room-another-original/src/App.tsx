import { useCallback, useEffect, useMemo, useState } from 'react';
import { MessageSquare, X } from 'lucide-react';
import type { Attachment, Conversation, UserProfile } from './types/chat';
import { useChatSocket } from './hooks/useChatSocket';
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
  const [currentUser, setCurrentUser] = useState<UserProfile>(DEFAULT_USER);
  const [activeRoomId, setActiveRoomId] = useState<string | null>('room-design-team');
  const [mobileView, setMobileView] = useState<'list' | 'chat'>('chat');
  const [showInfoPanel, setShowInfoPanel] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [filterTab, setFilterTab] = useState<'all' | 'unread' | 'group'>('all');
  const [darkMode, setDarkMode] = useState(false);

  const [showNewRoomModal, setShowNewRoomModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [lightboxAttachment, setLightboxAttachment] = useState<Attachment | null>(null);

  // Sync Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Collapse docked InfoDrawer automatically when viewport shrinks below lg (1024px)
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 1024) {
        setShowInfoPanel(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const handleRoomCreated = useCallback((conv: Conversation) => {
    setActiveRoomId(conv.id);
    setMobileView('chat');
  }, []);

  const {
    status,
    isLoading,
    conversations,
    messagesByRoom,
    directory,
    onlineUserIds,
    typingUsers,
    unreadByRoom,
    errorBanner,
    clearErrorBanner,
    markRoomRead,
    sendMessage,
    toggleReaction,
    deleteMessage,
    sendTyping,
    createConversation,
    syncUserProfile,
  } = useChatSocket(currentUser, activeRoomId, handleRoomCreated);

  // Ensure a valid active room is selected once conversations load
  useEffect(() => {
    if (conversations.length === 0) return;
    if (!activeRoomId || !conversations.some((c) => c.id === activeRoomId)) {
      setActiveRoomId(conversations[0].id);
    }
  }, [conversations, activeRoomId]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeRoomId) ?? conversations[0] ?? null,
    [conversations, activeRoomId]
  );

  const activeMessages = activeConversation
    ? (messagesByRoom[activeConversation.id] ?? [])
    : [];

  const activeTypingUsers = useMemo(
    () =>
      activeConversation
        ? typingUsers.filter((t) => t.roomId === activeConversation.id)
        : [],
    [typingUsers, activeConversation]
  );

  const handleSelectRoom = (roomId: string) => {
    setActiveRoomId(roomId);
    markRoomRead(roomId);
    setMobileView('chat');
  };

  const handleSelectProfile = (nextUser: UserProfile) => {
    setCurrentUser(nextUser);
    syncUserProfile(nextUser);
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Global WebSocket error toast if any */}
      {errorBanner && (
        <div
          role="alert"
          className="fixed top-4 right-4 z-50 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700 shadow-lg dark:border-red-900 dark:bg-red-950 dark:text-red-200"
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={clearErrorBanner}
            aria-label="Đóng cảnh báo"
            className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Left Pane: Conversations Sidebar */}
      <div
        className={`${
          mobileView === 'list' ? 'flex w-full' : 'hidden'
        } h-full md:flex md:w-auto`}
      >
        <Sidebar
          conversations={conversations}
          messagesByRoom={messagesByRoom}
          unreadByRoom={unreadByRoom}
          activeRoomId={activeConversation?.id ?? null}
          onlineUserIds={onlineUserIds}
          currentUser={currentUser}
          connectionStatus={status}
          isLoading={isLoading}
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

      {/* Center Pane: Real-time Chat Thread + WYSIWYG Composer */}
      <div
        className={`${
          mobileView === 'chat' ? 'flex' : 'hidden'
        } h-full min-w-0 flex-1 md:flex`}
      >
        {activeConversation ? (
          <ChatThread
            conversation={activeConversation}
            messages={activeMessages}
            currentUser={currentUser}
            onlineUserIds={onlineUserIds}
            typingUsers={activeTypingUsers}
            showInfoPanel={showInfoPanel}
            onBackMobile={() => setMobileView('list')}
            onToggleInfoPanel={() => setShowInfoPanel((v) => !v)}
            onSendMessage={({ html, attachments, replyToId }) =>
              sendMessage({
                roomId: activeConversation.id,
                html,
                attachments,
                replyToId,
              })
            }
            onToggleReaction={(messageId, emoji) =>
              toggleReaction(activeConversation.id, messageId, emoji)
            }
            onDeleteMessage={(messageId) =>
              deleteMessage(activeConversation.id, messageId)
            }
            onTypingChange={(isTyping) =>
              sendTyping(activeConversation.id, isTyping)
            }
            onOpenLightbox={(att) => setLightboxAttachment(att)}
          />
        ) : (
          <main className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <MessageSquare className="h-7 w-7" />
            </div>
            <h2 className="mt-4 font-display text-lg font-semibold">
              Chọn một cuộc trò chuyện
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Hoặc tạo phòng mới để bắt đầu nhắn tin real-time.
            </p>
          </main>
        )}
      </div>

      {/* Right Pane: Conversation Details, Shared Images & Files */}
      {showInfoPanel && activeConversation && (
        <div
          onClick={() => {
            if (window.innerWidth < 1024) setShowInfoPanel(false);
          }}
          className="fixed inset-0 z-40 flex justify-end bg-slate-950/45 lg:static lg:z-auto lg:bg-transparent"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="h-full w-[88vw] max-w-[320px] lg:w-auto lg:max-w-none"
          >
            <InfoDrawer
              conversation={activeConversation}
              messages={activeMessages}
              directory={directory}
              onlineUserIds={onlineUserIds}
              onClose={() => setShowInfoPanel(false)}
              onOpenLightbox={(att) => setLightboxAttachment(att)}
            />
          </div>
        </div>
      )}

      {/* Modals */}
      {showNewRoomModal && (
        <NewConversationModal
          directory={directory}
          currentUserId={currentUser.id}
          onClose={() => setShowNewRoomModal(false)}
          onCreate={(title, type, memberIds) =>
            createConversation(title, type, memberIds)
          }
        />
      )}

      {showProfileModal && (
        <ProfileModal
          currentUser={currentUser}
          directory={directory}
          onClose={() => setShowProfileModal(false)}
          onSelectUser={handleSelectProfile}
        />
      )}

      {lightboxAttachment && (
        <ImageLightbox
          attachment={lightboxAttachment}
          onClose={() => setLightboxAttachment(null)}
        />
      )}
    </div>
  );
}
