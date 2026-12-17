import React, { useMemo, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  ChevronRight,
  Megaphone,
  MessageSquare,
  Settings,
  Sparkles,
  Trash2,
  Truck,
} from 'lucide-react';
import { formatDateTime } from '../lib/catalog';
import { formatUserFriendlyError } from '../lib/firebase';
import {
  deleteNotification,
  markAllNotificationsRead,
  markNotificationRead,
} from '../lib/messaging';
import type { AppNotification, NotificationType } from '../types';

interface CustomerNotificationsViewProps {
  notifications: AppNotification[];
  loading: boolean;
  onOpenNotification: (notification: AppNotification) => void;
  onMarkBroadcastRead?: (notification: AppNotification) => void;
  onDismissBroadcast?: (notification: AppNotification) => void;
  onMarkAllBroadcastsRead?: (notifications: AppNotification[]) => void;
  onOpenSettings: () => void;
  onToast: (title: string, body: string, tone?: 'info' | 'success' | 'error') => void;
}

const FILTER_TABS: Array<{ id: 'all' | NotificationType; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'order', label: 'Orders' },
  { id: 'promotion', label: 'Promotions' },
  { id: 'account', label: 'Announcements' },
  { id: 'message', label: 'Messages' },
];

export function CustomerNotificationsView({
  notifications,
  loading,
  onOpenNotification,
  onMarkBroadcastRead,
  onDismissBroadcast,
  onMarkAllBroadcastsRead,
  onOpenSettings,
  onToast,
}: CustomerNotificationsViewProps) {
  const [filter, setFilter] = useState<'all' | NotificationType>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const filtered = useMemo(() => {
    if (filter === 'all') return notifications;
    return notifications.filter((n) => (n.type || n.notificationType) === filter);
  }, [notifications, filter]);

  const handleMarkAll = async () => {
    if (unreadCount === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      const firestoreNotifs = notifications.filter((n) => !n.broadcastSource && !n.isRead);
      const broadcastNotifs = notifications.filter((n) => Boolean(n.broadcastSource) && !n.isRead);
      if (firestoreNotifs.length > 0) {
        await markAllNotificationsRead(firestoreNotifs);
      }
      if (broadcastNotifs.length > 0 && onMarkAllBroadcastsRead) {
        onMarkAllBroadcastsRead(broadcastNotifs);
      }
      onToast('All caught up', 'All notifications marked as read.', 'success');
    } catch (err) {
      onToast('Could not update notifications', formatUserFriendlyError(err), 'error');
    } finally {
      setMarkingAll(false);
    }
  };

  const handleMarkOne = async (e: React.MouseEvent, notif: AppNotification) => {
    e.stopPropagation();
    if (notif.isRead || busyId) return;
    if (notif.broadcastSource) {
      onMarkBroadcastRead?.(notif);
      return;
    }
    setBusyId(notif.notificationId);
    try {
      await markNotificationRead(notif.notificationId);
    } catch (err) {
      onToast('Could not mark read', formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (e: React.MouseEvent, notif: AppNotification) => {
    e.stopPropagation();
    if (busyId) return;
    if (notif.broadcastSource) {
      onDismissBroadcast?.(notif);
      return;
    }
    setBusyId(notif.notificationId);
    try {
      await deleteNotification(notif.notificationId);
    } catch (err) {
      onToast('Could not delete notification', formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const renderIcon = (type: NotificationType) => {
    switch (type) {
      case 'order':
        return (
          <div className="w-10 h-10 rounded-xl bg-red-50 text-[#991B1B] flex items-center justify-center shrink-0">
            <Truck className="w-5 h-5" />
          </div>
        );
      case 'message':
        return (
          <div className="w-10 h-10 rounded-xl bg-zinc-900 text-amber-300 flex items-center justify-center shrink-0">
            <MessageSquare className="w-5 h-5" />
          </div>
        );
      case 'promotion':
        return (
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-800 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
        );
      default:
        return (
          <div className="w-10 h-10 rounded-xl bg-zinc-100 text-zinc-700 flex items-center justify-center shrink-0">
            <Megaphone className="w-5 h-5" />
          </div>
        );
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl md:text-3xl font-bold text-zinc-900">
            Notification Center
          </h1>
          <p className="text-sm text-zinc-500 mt-0.5">
            {unreadCount > 0
              ? `${unreadCount} unread ${unreadCount === 1 ? 'update' : 'updates'} from Bailen Food Hub`
              : 'All order, message, and promotional alerts are up to date.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {unreadCount > 0 && (
            <button
              type="button"
              disabled={markingAll}
              onClick={handleMarkAll}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white border border-zinc-200 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 flex items-center gap-1.5 whitespace-nowrap"
            >
              <CheckCheck className="w-4 h-4 text-[#991B1B]" />
              <span>{markingAll ? 'Updating...' : 'Mark All Read'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#141416] text-white text-xs font-semibold hover:bg-zinc-800 flex items-center gap-1.5 whitespace-nowrap"
          >
            <Settings className="w-4 h-4" />
            <span>Preferences</span>
          </button>
        </div>
      </div>

      {/* Category Filter Bar */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {FILTER_TABS.map((tab) => {
          const active = filter === tab.id;
          const tabUnread =
            tab.id === 'all'
              ? unreadCount
              : notifications.filter((n) => (n.type || n.notificationType) === tab.id && !n.isRead).length;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#141416] text-white'
                  : 'bg-white text-zinc-700 border border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <span>{tab.label}</span>
              {tabUnread > 0 && (
                <span
                  className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-mono-num font-bold flex items-center justify-center ${
                    active ? 'bg-[#991B1B] text-white' : 'bg-red-100 text-[#991B1B]'
                  }`}
                >
                  {tabUnread}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Notification List */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-24 bg-white border border-zinc-200 rounded-2xl animate-pulse"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center space-y-3">
          <Bell className="w-10 h-10 text-zinc-400 mx-auto" />
          <div className="space-y-1">
            <h2 className="font-display text-xl font-bold text-zinc-900">
              No notifications yet
            </h2>
            <p className="text-sm text-zinc-500 max-w-sm mx-auto">
              Order status updates, replies from Bailen Food Hub, and special offers will appear here in real time.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((notif) => (
            <div
              key={notif.notificationId}
              role="button"
              tabIndex={0}
              onClick={() => onOpenNotification(notif)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onOpenNotification(notif);
                }
              }}
              className={`w-full text-left rounded-2xl p-4 border transition-colors cursor-pointer flex items-start gap-3.5 ${
                notif.isRead
                  ? 'bg-white border-zinc-200 hover:border-zinc-300'
                  : 'bg-amber-50/40 border-[#991B1B]/30 hover:border-[#991B1B]/60'
              }`}
            >
              {renderIcon(notif.type || notif.notificationType)}

              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {!notif.isRead && (
                      <span
                        className="w-2 h-2 rounded-full bg-[#991B1B] shrink-0"
                        aria-label="Unread"
                      />
                    )}
                    <p
                      className={`text-sm leading-snug truncate ${
                        notif.isRead ? 'font-semibold text-zinc-800' : 'font-bold text-zinc-950'
                      }`}
                    >
                      {notif.title}
                    </p>
                  </div>
                  <span className="text-[11px] text-zinc-400 whitespace-nowrap shrink-0">
                    {formatDateTime(notif.createdAt)}
                  </span>
                </div>

                <p className="text-xs sm:text-sm text-zinc-600 leading-relaxed line-clamp-2">
                  {notif.message}
                </p>

                <div className="flex items-center justify-between pt-1.5">
                  <span className="text-[11px] font-medium text-[#991B1B] inline-flex items-center gap-0.5">
                    <span>
                      {notif.actionTarget === 'orders'
                        ? 'View Order Details'
                        : notif.actionTarget === 'messages'
                        ? 'Open Messages'
                        : notif.actionTarget === 'promotions'
                        ? 'View Offer Details'
                        : 'Read Announcement'}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </span>

                  <div className="flex items-center gap-1">
                    {!notif.isRead && (
                      <button
                        type="button"
                        disabled={busyId === notif.notificationId}
                        onClick={(e) => handleMarkOne(e, notif)}
                        aria-label="Mark as read"
                        title="Mark as read"
                        className="min-w-[36px] min-h-[36px] rounded-lg text-zinc-500 hover:text-emerald-700 hover:bg-emerald-50 flex items-center justify-center"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === notif.notificationId}
                      onClick={(e) => handleDelete(e, notif)}
                      aria-label="Delete notification"
                      title="Delete notification"
                      className="min-w-[36px] min-h-[36px] rounded-lg text-zinc-400 hover:text-[#991B1B] hover:bg-red-50 flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
