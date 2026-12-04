-- Contract phase: drop legacy FavoriteTrack indexes superseded by
-- FavoriteTrack_userId_fav_pos_created_sorted_idx (added in 20261204000000).
DROP INDEX IF EXISTS "FavoriteTrack_userId_position_createdAt_idx";
DROP INDEX IF EXISTS "FavoriteTrack_userId_isFavorite_position_createdAt_idx";
