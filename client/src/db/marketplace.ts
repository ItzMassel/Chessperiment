import { eq, and, desc, sql, asc, getTableColumns } from 'drizzle-orm';
import { db } from './index';
import { marketplaceItems as mi, marketplaceReviews as mr, marketplaceReports as mrep } from './schema';
import type { MarketplaceItem, Review } from '@/lib/marketplace-types';

function rowToMarketplaceItem(row: any): MarketplaceItem {
  return {
    id: row.id,
    title: row.title,
    creator_handle: row.creatorHandle,
    type: row.type,
    rating: row.rating || 0,
    reviewCount: row.reviewCount || 0,
    stars_total: row.starsTotal || 0,
    stars_count: row.starsCount || 0,
    views: row.views || 0,
    forkCount: row.forkCount || 0,
    date_published: row.datePublished instanceof Date ? row.datePublished : new Date(row.datePublished),
    config_data: row.configData || null,
    sourceType: row.sourceType || undefined,
    sourceId: row.sourceId || undefined,
    forkedFrom: row.forkedFrom || undefined,
    isNew: row.isNew ?? true,
    imageUrl: row.imageUrl || '',
    description: row.description || '',
    searchKeywords: row.searchKeywords || [],
    preview_config: row.previewConfig || null,
  };
}

function rowToReview(row: any): Review {
  return {
    id: row.id,
    userId: row.userId,
    creatorHandle: row.creatorHandle || undefined,
    displayName: row.displayName,
    rating: row.rating,
    text: row.text,
    createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt),
    updatedAt: row.updatedAt ? (row.updatedAt instanceof Date ? row.updatedAt : new Date(row.updatedAt)) : undefined,
  };
}

// ==================== QUERIES ====================

// List/search results never carry the (potentially large) published snapshot; it is only loaded
// for a single item on request (play/fork).
const { configData: _omitConfigData, ...listColumns } = getTableColumns(mi);

export async function getMarketplaceItems(query?: {
  type?: 'board' | 'pieces' | 'game';
  sort?: string;
  limit?: number;
}): Promise<MarketplaceItem[]> {
  const requested = Number(query?.limit);
  const limit = Number.isFinite(requested) && requested >= 1 ? Math.min(Math.floor(requested), 100) : 100;

  // Sort in the database so the limit is applied to the correctly ordered list.
  let orderBy;
  switch (query?.sort) {
    case 'rating':
      orderBy = [desc(mi.rating), desc(mi.reviewCount), desc(mi.datePublished)];
      break;
    case 'most_reviewed':
      orderBy = [desc(mi.reviewCount), desc(mi.datePublished)];
      break;
    case 'most_viewed':
      orderBy = [desc(mi.views), desc(mi.datePublished)];
      break;
    case 'newest':
    default:
      orderBy = [desc(mi.datePublished)];
  }

  const rows = await db.select(listColumns)
    .from(mi)
    .where(query?.type ? eq(mi.type, query.type) : undefined)
    .orderBy(...orderBy)
    .limit(limit);
  return rows.map(rowToMarketplaceItem);
}

/** `withConfig` loads the published snapshot (config_data); leave it off for anything sent to browsers. */
export async function getMarketplaceItem(id: string, options?: { withConfig?: boolean }): Promise<MarketplaceItem | null> {
  const [row] = await db.select(options?.withConfig ? getTableColumns(mi) : listColumns)
    .from(mi)
    .where(eq(mi.id, id))
    .limit(1);
  if (!row) return null;
  return rowToMarketplaceItem(row);
}

export async function searchMarketplaceItems(searchQuery: string, type?: string): Promise<MarketplaceItem[]> {
  // Every word must match (AND), checked in the database so the limit applies to real matches.
  const keywords = [...new Set(searchQuery.toLowerCase().split(/\s+/).filter(Boolean))]
    .map(k => k.slice(0, 40))
    .slice(0, 10);
  if (keywords.length === 0) return [];

  const conditions = keywords.map(k => sql`${mi.searchKeywords} ? ${k}`);
  if (type) conditions.push(eq(mi.type, type));

  const rows = await db.select(listColumns)
    .from(mi)
    .where(and(...conditions))
    .orderBy(desc(mi.datePublished))
    .limit(50);
  return rows.map(rowToMarketplaceItem);
}

export async function getCreatorMarketplaceItems(handle: string): Promise<MarketplaceItem[]> {
  const normalized = handle.trim().replace(/^@/, '').toLowerCase();
  const rows = await db.select(listColumns)
    .from(mi)
    .where(sql`lower(ltrim(${mi.creatorHandle}, '@')) = ${normalized}`)
    .orderBy(desc(mi.datePublished))
    .limit(50);
  return rows.map(rowToMarketplaceItem);
}

/** Id of a listing this creator already published from the given source, if any. */
export async function findPublishedBySource(
  creatorHandle: string,
  sourceType: string,
  sourceId: string
): Promise<string | null> {
  const [row] = await db.select({ id: mi.id }).from(mi)
    .where(and(eq(mi.creatorHandle, creatorHandle), eq(mi.sourceType, sourceType), eq(mi.sourceId, sourceId)))
    .limit(1);
  return row?.id ?? null;
}

// ==================== MUTATIONS ====================

export async function createMarketplaceItem(item: Omit<MarketplaceItem, 'id' | 'rating' | 'reviewCount' | 'isNew' | 'stars_total' | 'stars_count' | 'views' | 'forkCount' | 'date_published'>): Promise<string> {
  const [row] = await db.insert(mi).values({
    title: item.title,
    description: item.description || '',
    creatorHandle: item.creator_handle,
    type: item.type,
    rating: 0,
    reviewCount: 0,
    starsTotal: 0,
    starsCount: 0,
    views: 0,
    forkCount: 0,
    isNew: true,
    datePublished: new Date(),
    imageUrl: item.imageUrl || '',
    searchKeywords: item.searchKeywords || [],
    previewConfig: item.preview_config || null,
    sourceType: item.sourceType || null,
    sourceId: item.sourceId || null,
    configData: item.config_data ?? null,
  } as any).returning({ id: mi.id });
  return row.id;
}

export async function updateMarketplaceItem(id: string, updates: { title?: string; description?: string; imageUrl?: string }): Promise<void> {
  const updateData: any = {};
  if (updates.title !== undefined) updateData.title = updates.title.trim();
  if (updates.description !== undefined) updateData.description = updates.description.trim();
  if (updates.imageUrl !== undefined) updateData.imageUrl = updates.imageUrl.trim();
  await db.update(mi).set(updateData).where(eq(mi.id, id));
}

export async function deleteMarketplaceItem(id: string): Promise<void> {
  await db.delete(mr).where(eq(mr.marketplaceItemId, id));
  await db.delete(mi).where(eq(mi.id, id));
}

export async function incrementView(id: string): Promise<void> {
  await db.update(mi)
    .set({ views: sql`${mi.views} + 1` })
    .where(eq(mi.id, id));
}

export async function incrementForkCount(id: string): Promise<void> {
  await db.update(mi)
    .set({ forkCount: sql`${mi.forkCount} + 1` })
    .where(eq(mi.id, id));
}

export async function upsertMarketplaceItem(id: string, data: any): Promise<void> {
  await db.insert(mi).values(data).onConflictDoUpdate({ target: mi.id, set: data });
}

/**
 * Called before a source project/board/piece set is deleted: published items keep working from
 * their own snapshot. Items published before snapshots existed get one made from the source here.
 */
export async function detachMarketplaceSource(
  sourceType: 'project' | 'board' | 'pieceSet',
  sourceId: string,
  snapshot: unknown,
  executor: any = db,
): Promise<void> {
  const set: any = { sourceId: null };
  if (snapshot) set.configData = sql`COALESCE(${mi.configData}, ${JSON.stringify(snapshot)}::jsonb)`;
  await executor.update(mi)
    .set(set)
    .where(and(eq(mi.sourceType, sourceType), eq(mi.sourceId, sourceId)));
}

// ==================== REVIEWS ====================

export async function getReviews(marketplaceItemId: string): Promise<Review[]> {
  const rows = await db.select()
    .from(mr)
    .where(eq(mr.marketplaceItemId, marketplaceItemId))
    .orderBy(desc(mr.createdAt))
    .limit(50);
  return rows.map(rowToReview);
}

export async function addReview(
  marketplaceItemId: string,
  review: {
    userId: string;
    creatorHandle?: string;
    displayName: string;
    rating: number;
    text: string;
  }
): Promise<void> {
  // The unique (item, user) index turns a concurrent second review into a no-op insert, in which
  // case the rating totals must not be touched either.
  await db.transaction(async (tx) => {
    const inserted = await tx.insert(mr).values({
      marketplaceItemId,
      userId: review.userId,
      creatorHandle: review.creatorHandle || null,
      displayName: review.displayName,
      rating: review.rating,
      text: review.text,
      createdAt: new Date(),
    }).onConflictDoNothing().returning({ id: mr.id });
    if (inserted.length === 0) throw new Error('ALREADY_REVIEWED');

    await tx.update(mi)
      .set({
        starsTotal: sql`${mi.starsTotal} + ${review.rating}`,
        starsCount: sql`${mi.starsCount} + 1`,
        reviewCount: sql`${mi.reviewCount} + 1`,
        rating: sql`(${mi.starsTotal} + ${review.rating})::float / (${mi.starsCount} + 1)`,
      })
      .where(eq(mi.id, marketplaceItemId));
  });
}

export async function deleteReviewFromItem(marketplaceItemId: string, reviewId: string, userId: string): Promise<void> {
  // The review must belong to this item, otherwise the totals of a different item would be lowered.
  const [row] = await db.select({ rating: mr.rating, userId: mr.userId })
    .from(mr)
    .where(and(eq(mr.id, reviewId), eq(mr.marketplaceItemId, marketplaceItemId)))
    .limit(1);

  if (!row) throw new Error('REVIEW_NOT_FOUND');
  if (row.userId !== userId) throw new Error('NOT_OWNER');

  await db.transaction(async (tx) => {
    // Only adjust the totals if this call actually removed the row (guards against double submits).
    const deleted = await tx.delete(mr)
      .where(and(eq(mr.id, reviewId), eq(mr.marketplaceItemId, marketplaceItemId), eq(mr.userId, userId)))
      .returning({ rating: mr.rating });
    if (deleted.length === 0) throw new Error('REVIEW_NOT_FOUND');

    await tx.update(mi)
      .set({
        starsTotal: sql`GREATEST(${mi.starsTotal} - ${deleted[0].rating}, 0)`,
        starsCount: sql`GREATEST(${mi.starsCount} - 1, 0)`,
        reviewCount: sql`GREATEST(${mi.reviewCount} - 1, 0)`,
        rating: sql`CASE WHEN ${mi.starsCount} - 1 > 0 THEN (${mi.starsTotal} - ${deleted[0].rating})::float / (${mi.starsCount} - 1) ELSE 0 END`,
      })
      .where(eq(mi.id, marketplaceItemId));
  });
}

export async function hasUserReviewed(marketplaceItemId: string, userId: string): Promise<boolean> {
  const [row] = await db.select({ id: mr.id })
    .from(mr)
    .where(and(eq(mr.marketplaceItemId, marketplaceItemId), eq(mr.userId, userId)))
    .limit(1);
  return !!row;
}

// ==================== REPORTS ====================

/** True if this user already has a still-open (status 'new') report for the item. */
export async function hasOpenReport(reporterUserId: string, marketplaceId: string): Promise<boolean> {
  const rows = await db.select({ id: mrep.id }).from(mrep)
    .where(and(eq(mrep.reporterUserId, reporterUserId), eq(mrep.marketplaceId, marketplaceId), eq(mrep.status, 'new')))
    .limit(1);
  return rows.length > 0;
}

export async function createReport(report: {
  marketplaceId: string;
  itemTitle: string;
  creatorHandle: string;
  creatorUserId: string;
  reporterUserId: string;
  reporterHandle: string;
  reporterEmail: string;
  reason: string;
  details: string;
}): Promise<void> {
  await db.insert(mrep).values({
    marketplaceId: report.marketplaceId,
    itemTitle: report.itemTitle,
    creatorHandle: report.creatorHandle,
    creatorUserId: report.creatorUserId,
    reporterUserId: report.reporterUserId,
    reporterHandle: report.reporterHandle,
    reporterEmail: report.reporterEmail,
    reason: report.reason,
    details: report.details,
    status: 'new',
    createdAt: new Date(),
  } as any);
}
