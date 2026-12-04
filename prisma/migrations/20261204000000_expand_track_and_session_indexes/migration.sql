-- CreateIndex
CREATE INDEX "FavoriteTrack_userId_fav_pos_created_sorted_idx" ON "FavoriteTrack"("userId", "isFavorite" DESC, "position" ASC, "createdAt" DESC);

-- CreateIndex
CREATE INDEX "MeditationSession_trackId_idx" ON "MeditationSession"("trackId");
