"use server";
import 'server-only';
import { auth } from "@/auth";
import { getNotifications as getNotifs, getUnreadNotificationCount as getUnreadCount, markNotificationRead as markRead, markAllNotificationsRead as markAllRead } from "@/db";

export interface AppNotification {
    id?: string;
    userId: string;
    type: 'new_review' | 'item_forked' | 'new_publish' | 'new_follower';
    message: string;
    link?: string;
    read: boolean;
    createdAt: Date;
    actorHandle?: string;
    actorPhotoUrl?: string;
}

// Every action here acts on the signed-in user's own notifications; the user id always comes from
// the session, never from the caller. Creating notifications lives in "@/lib/notify" (server-only).

export async function getNotifications(limit = 20): Promise<AppNotification[]> {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return [];

    const safeLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 20;
    try {
        return await getNotifs(userId, safeLimit);
    } catch (error) {
        console.error("Error fetching notifications:", error);
        return [];
    }
}

export async function getUnreadNotificationCount(): Promise<number> {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return 0;

    try {
        return await getUnreadCount(userId);
    } catch (error) {
        console.error("Error counting notifications:", error);
        return 0;
    }
}

export async function markNotificationRead(notificationId: string) {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return;

    try {
        await markRead(notificationId, userId);
    } catch (error) {
        console.error("Error marking notification read:", error);
    }
}

export async function markAllNotificationsRead() {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return;

    try {
        await markAllRead(userId);
    } catch (error) {
        console.error("Error marking all notifications read:", error);
    }
}
