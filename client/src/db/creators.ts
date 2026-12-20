import { eq, and, sql, getTableColumns } from 'drizzle-orm';
import { db } from './index';
import { creatorProfiles, creatorFollows } from './schema';
import type { CreatorProfile } from '@/app/actions/creator';

// Follower/following counts come from the creator_follows table (one row per follow). The
// correlated subqueries are literal SQL on purpose: drizzle strips table qualifiers from column
// references inside single-table selects, which would make the correlation resolve to the wrong table.
const profileColumns = {
  ...getTableColumns(creatorProfiles),
  followerCount: sql<number>`(select count(*)::int from creator_follows cf where cf.creator_id = creator_profiles.user_id)`,
  followingCount: sql<number>`(select count(*)::int from creator_follows cf where cf.user_id = creator_profiles.user_id)`,
};

function rowToProfile(row: any): CreatorProfile {
  return {
    userId: row.userId,
    handle: row.handle,
    displayName: row.displayName,
    bio: row.bio || undefined,
    photoUrl: row.photoUrl || undefined,
    date_joined: row.dateJoined instanceof Date ? row.dateJoined : new Date(row.dateJoined),
    rating: row.rating || 0,
    followerCount: Number(row.followerCount) || 0,
    followingCount: Number(row.followingCount) || 0,
  };
}

/** Handles compare case-insensitively and with or without the leading "@". */
function handleKey(handle: string): string {
  return handle.trim().replace(/^@/, '').toLowerCase();
}

function isUniqueViolation(error: unknown): boolean {
  const e = error as any;
  return e?.code === '23505' || e?.cause?.code === '23505';
}

export async function getCreatorProfile(userId: string): Promise<CreatorProfile | null> {
  const [row] = await db.select(profileColumns)
    .from(creatorProfiles)
    .where(eq(creatorProfiles.userId, userId))
    .limit(1);
  if (!row) return null;
  return rowToProfile(row);
}

export async function getCreatorProfileByHandle(handle: string): Promise<CreatorProfile | null> {
  const [row] = await db.select(profileColumns)
    .from(creatorProfiles)
    .where(sql`lower(ltrim(${creatorProfiles.handle}, '@')) = ${handleKey(handle)}`)
    .limit(1);
  if (!row) return null;
  return rowToProfile(row);
}

/** `handle` must already be normalized (see normalizeHandle). */
export async function registerCreatorHandle(userId: string, handle: string, displayName: string, photoUrl?: string): Promise<void> {
  const [own] = await db.select({ userId: creatorProfiles.userId })
    .from(creatorProfiles)
    .where(eq(creatorProfiles.userId, userId))
    .limit(1);
  if (own) throw new Error('Profile already exists.');

  const existing = await db.select({ handle: creatorProfiles.handle })
    .from(creatorProfiles)
    .where(sql`lower(ltrim(${creatorProfiles.handle}, '@')) = ${handleKey(handle)}`)
    .limit(1);

  if (existing.length > 0) {
    throw new Error('Handle already taken.');
  }

  try {
    await db.insert(creatorProfiles).values({
      userId,
      handle,
      displayName: displayName || handle,
      photoUrl: photoUrl || '',
      dateJoined: new Date(),
      rating: 0,
    });
  } catch (error) {
    // Lost a race against another registration (unique handle / primary key).
    if (isUniqueViolation(error)) throw new Error('Handle already taken.');
    throw error;
  }
}

export async function updateCreatorProfile(userId: string, data: Partial<Pick<CreatorProfile, 'displayName' | 'bio' | 'photoUrl'>>): Promise<void> {
  const updateData: any = {};
  if (data.displayName) updateData.displayName = data.displayName;
  if (data.bio !== undefined) updateData.bio = data.bio;
  if (data.photoUrl !== undefined) updateData.photoUrl = data.photoUrl;
  if (Object.keys(updateData).length === 0) return;

  await db.update(creatorProfiles)
    .set(updateData)
    .where(eq(creatorProfiles.userId, userId));
}

/** Single atomic insert: the (user_id, creator_id) primary key rules out duplicate follows. */
export async function followCreator(userId: string, targetUserId: string): Promise<void> {
  const [target] = await db.select({ userId: creatorProfiles.userId })
    .from(creatorProfiles)
    .where(eq(creatorProfiles.userId, targetUserId))
    .limit(1);
  if (!target) throw new Error('Creator not found');

  const inserted = await db.insert(creatorFollows)
    .values({ userId, creatorId: targetUserId })
    .onConflictDoNothing()
    .returning({ userId: creatorFollows.userId });
  if (inserted.length === 0) throw new Error('ALREADY_FOLLOWING');
}

export async function unfollowCreator(userId: string, targetUserId: string): Promise<void> {
  await db.delete(creatorFollows)
    .where(and(eq(creatorFollows.userId, userId), eq(creatorFollows.creatorId, targetUserId)));
}

export async function isFollowing(userId: string, targetUserId: string): Promise<boolean> {
  const [row] = await db.select({ userId: creatorFollows.userId })
    .from(creatorFollows)
    .where(and(eq(creatorFollows.userId, userId), eq(creatorFollows.creatorId, targetUserId)))
    .limit(1);
  return !!row;
}

/** User ids following this creator (server-side use only, e.g. publish notifications). */
export async function getFollowerIds(creatorUserId: string): Promise<string[]> {
  const rows = await db.select({ userId: creatorFollows.userId })
    .from(creatorFollows)
    .where(eq(creatorFollows.creatorId, creatorUserId));
  return rows.map(r => r.userId);
}
