import 'server-only';
import {
    createNotification as createNotif,
    createNotificationsForUsers as createNotifs,
} from '@/db';
import type { AppNotification } from '@/app/actions/notifications';

/**
 * Server-only notification helpers for other server code (actions, API routes).
 * Deliberately NOT a "use server" module: these must never be callable from the browser,
 * otherwise anyone could write notifications (phishing links) into any user's inbox.
 */
export async function createNotification(
    userId: string,
    type: AppNotification['type'],
    message: string,
    link?: string,
    actorHandle?: string,
    actorPhotoUrl?: string
) {
    try {
        await createNotif(userId, type, message, link, actorHandle, actorPhotoUrl);
    } catch (error) {
        console.error("Error creating notification:", error);
    }
}

export async function createNotificationsForUsers(
    userIds: string[],
    type: AppNotification['type'],
    message: string,
    link?: string,
    actorHandle?: string,
    actorPhotoUrl?: string
) {
    if (userIds.length === 0) return;
    try {
        await createNotifs(userIds, type, message, link, actorHandle, actorPhotoUrl);
    } catch (error) {
        console.error("Error creating notifications:", error);
    }
}
