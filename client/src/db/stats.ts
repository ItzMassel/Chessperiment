import { eq, desc, sql, or, inArray } from 'drizzle-orm';
import { rm } from 'fs/promises';
import path from 'path';
import { db } from './index';
import {
  userStats, gameHistory, projects, boards, pieceSets, customPieces, pixelPieces,
  notifications, creatorProfiles, marketplaceItems, marketplaceReviews, marketplaceReports,
  communityFeedback, users, verificationTokens, creatorFollows,
} from './schema';
import type { GameResult, UserStats } from '@/types/firestore';

export async function saveGameResult(gameResult: GameResult): Promise<void> {
  const [existing] = await db.select()
    .from(userStats)
    .where(eq(userStats.userId, gameResult.userId))
    .limit(1);

  if (existing) {
    await db.update(userStats)
      .set({
        gamesPlayed: sql`${userStats.gamesPlayed} + 1`,
        wins: sql`${userStats.wins} + ${gameResult.result === 'win' ? 1 : 0}`,
        losses: sql`${userStats.losses} + ${gameResult.result === 'loss' ? 1 : 0}`,
        draws: sql`${userStats.draws} + ${gameResult.result === 'draw' ? 1 : 0}`,
      })
      .where(eq(userStats.userId, gameResult.userId));
  } else {
    await db.insert(userStats).values({
      userId: gameResult.userId,
      gamesPlayed: 1,
      wins: gameResult.result === 'win' ? 1 : 0,
      losses: gameResult.result === 'loss' ? 1 : 0,
      draws: gameResult.result === 'draw' ? 1 : 0,
      rating: 1500,
    });
  }

  await db.insert(gameHistory).values({
    userId: gameResult.userId,
    result: gameResult.result,
    opponent: gameResult.opponent || null,
    timestamp: gameResult.timestamp || new Date(),
    roomId: gameResult.roomId || null,
  });
}

export async function getUserStats(userId: string): Promise<UserStats | null> {
  const [row] = await db.select()
    .from(userStats)
    .where(eq(userStats.userId, userId))
    .limit(1);
  if (!row) return null;
  return row as unknown as UserStats;
}

export async function getUserGameHistory(userId: string, limitNum: number = 10): Promise<GameResult[]> {
  const rows = await db.select()
    .from(gameHistory)
    .where(eq(gameHistory.userId, userId))
    .orderBy(desc(gameHistory.timestamp))
    .limit(limitNum);
  return rows.map(row => ({
    id: row.id,
    userId: row.userId,
    result: row.result as 'win' | 'loss' | 'draw',
    opponent: row.opponent || undefined,
    timestamp: row.timestamp instanceof Date ? row.timestamp : new Date(row.timestamp),
    roomId: row.roomId || undefined,
  }));
}

/**
 * Deletes everything we store about a user (GDPR Art. 17):
 * game stats/history, projects, boards, piece sets, pieces, notifications, marketplace items,
 * reviews, reports, creator profile (incl. follower links), feedback sent with their e-mail,
 * pending verification tokens, the account itself (cascades to linked OAuth accounts, sessions,
 * password-reset tokens) and the uploaded image files on disk.
 *
 * Not deletable from here: a legacy Firebase Auth record (only exists at Google for users who
 * have not logged in since the move to our own login) - see the privacy policy.
 */
export async function deleteUserAccount(userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [user] = await tx.select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const email = user?.email?.trim().toLowerCase() || null;

    const [profile] = await tx.select({ handle: creatorProfiles.handle })
      .from(creatorProfiles)
      .where(eq(creatorProfiles.userId, userId))
      .limit(1);
    const handle = profile?.handle ?? null;

    // Reviews written on other people's items: take them out of the item's rating again.
    const ownReviews = await tx.select({
      id: marketplaceReviews.id,
      itemId: marketplaceReviews.marketplaceItemId,
      rating: marketplaceReviews.rating,
    }).from(marketplaceReviews).where(eq(marketplaceReviews.userId, userId));

    for (const review of ownReviews) {
      await tx.update(marketplaceItems)
        .set({
          starsTotal: sql`GREATEST(${marketplaceItems.starsTotal} - ${review.rating}, 0)`,
          starsCount: sql`GREATEST(${marketplaceItems.starsCount} - 1, 0)`,
          reviewCount: sql`GREATEST(${marketplaceItems.reviewCount} - 1, 0)`,
          rating: sql`CASE WHEN ${marketplaceItems.starsCount} - 1 > 0 THEN (${marketplaceItems.starsTotal} - ${review.rating})::float / (${marketplaceItems.starsCount} - 1) ELSE 0 END`,
        })
        .where(eq(marketplaceItems.id, review.itemId));
    }
    if (ownReviews.length > 0) {
      await tx.delete(marketplaceReviews).where(inArray(marketplaceReviews.id, ownReviews.map(r => r.id)));
    }

    // Own marketplace items (their reviews are removed by the foreign key cascade).
    if (handle) {
      await tx.delete(marketplaceItems).where(eq(marketplaceItems.creatorHandle, handle));
      // Keep other people's notifications, but strip this user's name/picture from them.
      await tx.update(notifications)
        .set({ actorHandle: null, actorPhotoUrl: null })
        .where(eq(notifications.actorHandle, handle));
    }

    // Reports this user filed or that were filed about this user's content.
    await tx.delete(marketplaceReports).where(
      or(eq(marketplaceReports.reporterUserId, userId), eq(marketplaceReports.creatorUserId, userId))
    );

    // Follower links in other profiles, then the profile itself.
    const asJson = JSON.stringify([userId]);
    await tx.update(creatorProfiles)
      .set({
        followers: sql`${creatorProfiles.followers} - ${userId}::text`,
        following: sql`${creatorProfiles.following} - ${userId}::text`,
      })
      .where(or(
        sql`${creatorProfiles.followers} @> ${asJson}::jsonb`,
        sql`${creatorProfiles.following} @> ${asJson}::jsonb`,
      ));
    await tx.delete(creatorFollows).where(or(eq(creatorFollows.userId, userId), eq(creatorFollows.creatorId, userId)));
    await tx.delete(creatorProfiles).where(eq(creatorProfiles.userId, userId));

    // Everything else keyed to the user id.
    await tx.delete(userStats).where(eq(userStats.userId, userId));
    await tx.delete(gameHistory).where(eq(gameHistory.userId, userId));
    await tx.delete(projects).where(eq(projects.userId, userId));
    await tx.delete(boards).where(eq(boards.userId, userId));
    await tx.delete(pieceSets).where(eq(pieceSets.userId, userId));
    await tx.delete(customPieces).where(eq(customPieces.userId, userId));
    await tx.delete(pixelPieces).where(eq(pixelPieces.userId, userId));
    await tx.delete(notifications).where(eq(notifications.userId, userId));

    // Things stored under the e-mail address instead of the user id.
    if (email) {
      await tx.delete(communityFeedback).where(sql`lower(${communityFeedback.email}) = ${email}`);
      await tx.delete(verificationTokens).where(sql`lower(${verificationTokens.identifier}) = ${email}`);
    }

    // The account itself (cascades to accounts, sessions, password_reset_tokens).
    await tx.delete(users).where(eq(users.id, userId));
  });

  // Uploaded images (avatars, marketplace thumbnails) live on disk, outside the database.
  const safeUserId = userId.replace(/[^a-zA-Z0-9_-]/g, '_');
  for (const bucket of ['avatars', 'marketplace-thumbnails']) {
    try {
      await rm(path.join(process.cwd(), 'public', 'uploads', bucket, safeUserId), { recursive: true, force: true });
    } catch (error) {
      console.error(`Could not delete uploads (${bucket}) of deleted user`, error);
    }
  }
}

export async function updateUserName(userId: string, newName: string): Promise<void> {
  await db.update(users).set({ name: newName }).where(eq(users.id, userId));
}
