import React, { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { UserProfile } from '../types/chat';
import { Avatar } from './Avatar';

interface NewConversationModalProps {
  directory: UserProfile[];
  currentUserId: string;
  onClose: () => void;
  onCreate: (title: string, type: 'direct' | 'group', memberIds: string[]) => void;
}

export function NewConversationModal({
  directory,
  currentUserId,
  onClose,
  onCreate,
}: NewConversationModalProps) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<'group' | 'direct'>('group');
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    directory.filter((u) => u.id !== currentUserId).slice(0, 2).map((u) => u.id)
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggleMember = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Vui lòng nhập tên cuộc trò chuyện.');
      return;
    }
    onCreate(trimmed, type, selectedIds);
    onClose();
  };

  const others = directory.filter((u) => u.id !== currentUserId);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tạo cuộc trò chuyện mới"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Tạo cuộc trò chuyện mới
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại tạo phòng"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <label
              htmlFor="new-room-title"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Tên phòng / nhóm
            </label>
            <input
              id="new-room-title"
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setError(null);
              }}
              placeholder="Ví dụ: Nhóm Chiến dịch Mùa Hè"
              autoFocus
              className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Loại hội thoại
            </span>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'group', label: 'Nhóm nhiều người' },
                  { id: 'direct', label: 'Trò chuyện 1-1' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setType(opt.id)}
                  className={`rounded-xl border px-3 py-2 text-xs font-medium transition-colors ${
                    type === opt.id
                      ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Chọn thành viên
            </span>
            <ul className="max-h-44 space-y-1.5 overflow-y-auto">
              {others.map((user) => {
                const checked = selectedIds.includes(user.id);
                return (
                  <li key={user.id}>
                    <button
                      type="button"
                      onClick={() => toggleMember(user.id)}
                      className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
                        checked
                          ? 'border-blue-500 bg-blue-50/70 dark:border-blue-600 dark:bg-blue-950/40'
                          : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <Avatar src={user.avatarUrl} name={user.name} size="xs" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {user.name}
                        </p>
                        <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {user.role}
                        </p>
                      </div>
                      {checked && <Check className="h-4 w-4 text-blue-600 dark:text-blue-400" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Hủy
          </button>
          <button
            type="submit"
            className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            Tạo hội thoại
          </button>
        </div>
      </form>
    </div>
  );
}

interface ProfileModalProps {
  currentUser: UserProfile;
  directory: UserProfile[];
  onClose: () => void;
  onSelectUser: (user: UserProfile) => void;
}

export function ProfileModal({
  currentUser,
  directory,
  onClose,
  onSelectUser,
}: ProfileModalProps) {
  const [name, setName] = useState(currentUser.name);
  const [role, setRole] = useState(currentUser.role);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSaveCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Tên hiển thị không được để trống.');
      return;
    }
    onSelectUser({
      ...currentUser,
      name: trimmed,
      role: role.trim() || 'Thành viên',
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Hồ sơ và chuyển đổi tài khoản"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Hồ sơ của bạn
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Chuyển nhanh tài khoản trên tab khác để trải nghiệm nhắn tin WebSocket trực tiếp
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại hồ sơ"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Quick switch team member */}
        <div className="mt-4">
          <span className="mb-2 block text-xs font-medium text-slate-600 dark:text-slate-400">
            Chuyển nhanh thành viên
          </span>
          <div className="grid grid-cols-2 gap-2">
            {directory.slice(0, 4).map((member) => {
              const isCurrent = member.id === currentUser.id;
              return (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => {
                    onSelectUser(member);
                    onClose();
                  }}
                  className={`flex items-center gap-2 rounded-xl border p-2 text-left transition-colors ${
                    isCurrent
                      ? 'border-blue-600 bg-blue-50 dark:border-blue-500 dark:bg-blue-950/50'
                      : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800'
                  }`}
                >
                  <Avatar src={member.avatarUrl} name={member.name} size="xs" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {member.name}
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {member.role}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Edit current display name */}
        <form
          onSubmit={handleSaveCustom}
          className="mt-5 space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800"
        >
          <div>
            <label
              htmlFor="profile-display-name"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Tên hiển thị
            </label>
            <input
              id="profile-display-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              className="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            {error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
          </div>
          <div>
            <label
              htmlFor="profile-role"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Vai trò
            </label>
            <input
              id="profile-role"
              type="text"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="h-9 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Đóng
            </button>
            <button
              type="submit"
              className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              Lưu hồ sơ
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
