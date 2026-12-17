-- Manual migration for the 2026-12-13 bug-hunt fixes.
-- Run ONCE against the database BEFORE deploying the new code (take a backup first).
-- Safe to re-run: every step is guarded.

BEGIN;

-- 1. D17: session versioning (login code selects this column; deploy fails without it)
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;

-- 2. D3/D13: follows get their own table
CREATE TABLE IF NOT EXISTS creator_follows (
  user_id    text NOT NULL,
  creator_id text NOT NULL REFERENCES creator_profiles(user_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, creator_id)
);

-- 2b. Move the old jsonb follows into the new table
INSERT INTO creator_follows (user_id, creator_id)
SELECT f.value, p.user_id
  FROM creator_profiles p, jsonb_array_elements_text(p.followers) f(value)
 WHERE EXISTS (SELECT 1 FROM creator_profiles c WHERE c.user_id = p.user_id)
UNION
SELECT p.user_id, t.value
  FROM creator_profiles p, jsonb_array_elements_text(p.following) t(value)
 WHERE EXISTS (SELECT 1 FROM creator_profiles c WHERE c.user_id = t.value)
ON CONFLICT DO NOTHING;

-- 3. D6: one review per user and item.
-- 3a. clamp bad ratings, remove duplicate reviews (keep the oldest)
UPDATE marketplace_reviews SET rating = LEAST(GREATEST(round(rating), 1), 5)
 WHERE rating < 1 OR rating > 5 OR rating <> round(rating);
DELETE FROM marketplace_reviews a USING marketplace_reviews b
 WHERE a.marketplace_item_id = b.marketplace_item_id AND a.user_id = b.user_id
   AND (a.created_at, a.id) > (b.created_at, b.id);
-- 3b. recompute item totals after the cleanup
UPDATE marketplace_items i SET
  stars_total  = COALESCE(r.t, 0),
  stars_count  = COALESCE(r.c, 0),
  review_count = COALESCE(r.c, 0),
  rating       = CASE WHEN COALESCE(r.c, 0) > 0 THEN r.t::float / r.c ELSE 0 END
FROM (SELECT m.id, SUM(x.rating) t, COUNT(x.id) c
        FROM marketplace_items m
        LEFT JOIN marketplace_reviews x ON x.marketplace_item_id = m.id
       GROUP BY m.id) r
WHERE r.id = i.id;
-- 3c. the unique index
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_reviews_item_user_idx
  ON marketplace_reviews (marketplace_item_id, user_id);

COMMIT;
