'use client';

import { useState, useEffect, useRef } from 'react';
import { Bell } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { getNotifications, getUnreadNotificationCount, markNotificationRead, markAllNotificationsRead, AppNotification } from '@/app/actions/notifications';

export function NotificationBell() {
    const { data: session } = useSession();
    const t = useTranslations('NotificationBell');
    const [notifications, setNotifications] = useState<AppNotification[]>([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (session?.user?.id) {
            loadNotifications();
        }
    }, [session]);

    useEffect(() => {
        function handleClickOutside(e: MouseEvent) {
            if (ref.current && !ref.current.contains(e.target as Node)) {
                setOpen(false);
            }
        }
        function handleKeyDown(e: KeyboardEvent) {
            if (e.key === 'Escape') setOpen(false);
        }
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, []);

    async function loadNotifications() {
        if (!session?.user?.id) return;
        setLoading(true);
        try {
            const [notifs, count] = await Promise.all([
                getNotifications(),
                getUnreadNotificationCount(),
            ]);
            setNotifications(notifs);
            setUnreadCount(count);
        } finally {
            setLoading(false);
        }
    }

    const handleMarkAllRead = async () => {
        if (!session?.user?.id) return;
        await markAllNotificationsRead();
        setNotifications(prev => prev.map(n => ({ ...n, read: true })));
        setUnreadCount(0);
    };

    const handleClickNotification = async (notif: AppNotification) => {
        setOpen(false);
        if (!notif.read && notif.id) {
            await markNotificationRead(notif.id);
            setNotifications(prev => prev.map(n => n.id === notif.id ? { ...n, read: true } : n));
            setUnreadCount(prev => Math.max(0, prev - 1));
        }
    };

    // Messages are stored in English; rebuild a localized text for the known templates, fall back to the stored text.
    const localizedMessage = (notif: AppNotification) => {
        const templates: Array<[RegExp, 'newPublish' | 'newReview' | 'itemForked' | 'newFollower']> = [
            [/^([\s\S]+) published "([\s\S]+)"$/, 'newPublish'],
            [/^([\s\S]+) reviewed "([\s\S]+)"$/, 'newReview'],
            [/^([\s\S]+) forked "([\s\S]+)"$/, 'itemForked'],
            [/^([\s\S]+) started following you$/, 'newFollower'],
        ];
        for (const [re, key] of templates) {
            const m = notif.message.match(re);
            if (m) return t(key, { actor: m[1], item: m[2] ?? '' });
        }
        return notif.message;
    };

    return (
        <div className="relative" ref={ref}>
            <button
                onClick={() => setOpen(!open)}
                className="relative p-2 text-stone-400 hover:text-amber-400 transition-colors"
                aria-label={unreadCount > 0 ? `${t('title')} (${unreadCount} ${t('unread')})` : t('title')}
                aria-expanded={open}
                aria-haspopup="true"
            >
                <Bell size={20} />
                {unreadCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-red-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
                        {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                )}
            </button>

            {open && (
                <div className="absolute right-0 top-full mt-2 w-80 bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-xl shadow-xl z-50 max-h-96 overflow-y-auto">
                    <div className="flex items-center justify-between p-3 border-b border-stone-200 dark:border-stone-800">
                        <span className="font-bold text-sm text-gray-900 dark:text-white">{t('title')}</span>
                        {unreadCount > 0 && (
                            <button
                                onClick={handleMarkAllRead}
                                className="text-xs text-amber-500 hover:text-amber-400 font-medium"
                            >
                                {t('markAllRead')}
                            </button>
                        )}
                    </div>

                    {loading ? (
                        <div className="p-4 text-center text-sm text-gray-500">{t('loading')}</div>
                    ) : notifications.length === 0 ? (
                        <div className="p-4 text-center text-sm text-gray-500">{t('empty')}</div>
                    ) : (
                        <div className="divide-y divide-stone-100 dark:divide-stone-800">
                            {notifications.map((notif) => {
                                const itemClass = `block w-full text-left p-3 transition-colors ${
                                    notif.read
                                        ? 'bg-white dark:bg-stone-900'
                                        : 'bg-amber-50 dark:bg-amber-900/10'
                                } hover:bg-stone-50 dark:hover:bg-stone-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400`;
                                const content = (
                                    <div className="flex items-start gap-3">
                                        {notif.actorPhotoUrl && (
                                            <img
                                                src={notif.actorPhotoUrl}
                                                alt=""
                                                className="w-8 h-8 rounded-full object-cover shrink-0"
                                            />
                                        )}
                                        <div className="min-w-0">
                                            <p className="text-sm text-gray-800 dark:text-gray-200 leading-snug">
                                                {localizedMessage(notif)}
                                            </p>
                                            <p className="text-xs text-gray-400 mt-1">
                                                {new Date(notif.createdAt).toLocaleDateString()}
                                            </p>
                                        </div>
                                    </div>
                                );
                                return notif.link && notif.link.startsWith('/') && !notif.link.startsWith('//') ? (
                                    <Link
                                        key={notif.id}
                                        href={notif.link}
                                        onClick={() => { void handleClickNotification(notif); }}
                                        className={itemClass}
                                    >
                                        {content}
                                    </Link>
                                ) : (
                                    <button
                                        key={notif.id}
                                        type="button"
                                        onClick={() => { void handleClickNotification(notif); }}
                                        className={itemClass}
                                    >
                                        {content}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
