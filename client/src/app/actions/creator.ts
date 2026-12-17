"use server";
import 'server-only';
import { auth } from "@/auth";
import { revalidatePath } from "next/cache";
import { createNotification } from "@/lib/notify";
import { LIMITS, normalizeHandle, cleanText, isValidPhotoUrl } from "@/lib/marketplace-validation";
import {
  getCreatorProfile as getProfile,
  getCreatorProfileByHandle as getProfileByHandle,
  registerCreatorHandle as registerHandle,
  updateCreatorProfile as updateProfile,
  followCreator as doFollow,
  unfollowCreator as doUnfollow,
  isFollowing as checkFollowing,
} from "@/db";

export interface CreatorProfile {
    userId: string;
    handle: string;
    displayName: string;
    bio?: string;
    photoUrl?: string;
    date_joined: Date;
    rating: number;
    followerCount: number;
    followingCount: number;
}

export async function getMyCreatorProfile() {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return null;

    try {
        const profile = await getProfile(userId);
        return profile;
    } catch (error) {
        console.error("Error fetching creator profile:", error);
        return null;
    }
}

export async function getCreatorProfileByHandle(handle: string) {
    try {
        return await getProfileByHandle(handle);
    } catch (error) {
        console.error("Error fetching creator profile by handle:", error);
        return null;
    }
}

export async function getCreatorProfile(userId: string) {
    try {
        return await getProfile(userId);
    } catch (error) {
        console.error("Error fetching creator profile:", error);
        return null;
    }
}

export async function registerCreatorHandle(handle: string) {
    const session = await auth();
    const userId = session?.user?.id;
    const userName = session?.user?.name;
    const userImage = session?.user?.image;

    if (!userId) {
        return { success: false, error: "Unauthorized" };
    }

    // Stored as "@" + lowercase so "bob", "@bob" and "Bob" are all the same handle.
    const normalized = normalizeHandle(handle);
    if (!normalized) {
        return { success: false, error: "Handle must be 3-20 characters, alphanumeric or underscore." };
    }

    try {
        const displayName = (userName || normalized).trim().slice(0, LIMITS.displayName) || normalized;
        await registerHandle(userId, normalized, displayName, isValidPhotoUrl(userImage) ? userImage || undefined : undefined);
        revalidatePath('/editor');
        return { success: true };
    } catch (error) {
        const msg = error instanceof Error ? error.message : "Registration failed.";
        if (msg.includes("already taken")) {
            return { success: false, error: "Handle already taken." };
        }
        if (msg.includes("already exists")) {
            return { success: false, error: "You already have a creator profile." };
        }
        console.error("Error registering handle:", error);
        return { success: false, error: "Registration failed." };
    }
}

export async function updateCreatorProfile(data: { displayName?: string; bio?: string; photoUrl?: string }) {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return { success: false, error: "Unauthorized" };

    const updates: { displayName?: string; bio?: string; photoUrl?: string } = {};
    if (data?.displayName !== undefined) {
        const displayName = cleanText(data.displayName, LIMITS.displayName, 1);
        if (displayName === null) return { success: false, error: `Display name must be 1-${LIMITS.displayName} characters.` };
        updates.displayName = displayName;
    }
    if (data?.bio !== undefined) {
        const bio = cleanText(data.bio, LIMITS.bio);
        if (bio === null) return { success: false, error: `Bio can be at most ${LIMITS.bio} characters.` };
        updates.bio = bio;
    }
    if (data?.photoUrl !== undefined) {
        if (!isValidPhotoUrl(data.photoUrl)) return { success: false, error: "Photo must be a valid http(s) URL." };
        updates.photoUrl = data.photoUrl;
    }

    try {
        await updateProfile(userId, updates);
        revalidatePath('/dashboard');
        const profile = await getProfile(userId);
        if (profile) revalidatePath(`/u/${profile.handle.replace(/^@/, '')}`);
        return { success: true };
    } catch (error) {
        console.error("Error updating profile:", error);
        return { success: false, error: "Update failed" };
    }
}

export async function followCreator(targetUserId: string) {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return { success: false, error: "Unauthorized" };
    if (userId === targetUserId) return { success: false, error: "Cannot follow yourself" };

    try {
        await doFollow(userId, targetUserId);

        const me = await getProfile(userId);
        await createNotification(
            targetUserId,
            'new_follower',
            `${me?.displayName || session?.user?.name || 'Someone'} started following you`,
            me ? `/u/${me.handle.replace(/^@/, '')}` : undefined,
            me?.handle || session?.user?.name || undefined,
            me?.photoUrl || session?.user?.image || undefined
        );

        return { success: true };
    } catch (error) {
        if (error instanceof Error && error.message === "ALREADY_FOLLOWING") {
            return { success: false, error: "Already following this creator" };
        }
        if (error instanceof Error && error.message === "Creator not found") {
            return { success: false, error: "Creator not found" };
        }
        console.error("Error following creator:", error);
        return { success: false, error: "Failed to follow creator" };
    }
}

export async function unfollowCreator(targetUserId: string) {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return { success: false, error: "Unauthorized" };

    try {
        await doUnfollow(userId, targetUserId);
        return { success: true };
    } catch (error) {
        console.error("Error unfollowing creator:", error);
        return { success: false, error: "Failed to unfollow creator" };
    }
}

export async function isFollowing(targetUserId: string) {
    const session = await auth();
    const userId = session?.user?.id;
    if (!userId) return false;

    try {
        return await checkFollowing(userId, targetUserId);
    } catch (error) {
        console.error("Error checking follow status:", error);
        return false;
    }
}
