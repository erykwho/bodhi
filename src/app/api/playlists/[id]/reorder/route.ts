import { Prisma } from "@prisma/client";
import { z } from "zod";
import { privateJson, readJsonBody } from "@/lib/api-helpers";
import { authErrorResponse, requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { MAX_TRACKS_PER_PLAYLIST } from "@/lib/tracks/playlists";
import {
  PLAYLIST_INCLUDE_ITEMS,
  serializePlaylist,
} from "@/lib/tracks/playlist-server";
import { mergeTrackOrder } from "@/lib/tracks/reorder";

const reorderPlaylistSchema = z.object({
  orderedTrackIds: z
    .array(z.string().trim().min(1))
    .min(1, "At least one track ID is required")
    .max(MAX_TRACKS_PER_PLAYLIST),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUserId();
    const { id } = await context.params;
    const body = await readJsonBody(request);
    const parsed = reorderPlaylistSchema.safeParse(body);

    if (!parsed.success) {
      return privateJson(
        { error: parsed.error.issues[0]?.message ?? "Invalid track order" },
        { status: 400 }
      );
    }

    const playlist = await prisma.trackPlaylist.findFirst({
      where: { id, userId: user.id },
      include: {
        items: {
          select: { id: true, trackId: true, position: true },
          orderBy: [{ position: "asc" }, { addedAt: "asc" }],
        },
      },
    });
    if (!playlist) {
      return privateJson({ error: "Playlist not found" }, { status: 404 });
    }

    const existingTrackIds = playlist.items.map((item) => item.trackId);
    const mergedTrackIds = mergeTrackOrder(
      parsed.data.orderedTrackIds,
      existingTrackIds
    );
    const itemByTrackId = new Map(
      playlist.items.map((item) => [item.trackId, item])
    );

    const changedRows: Array<{ id: string; position: number }> = [];
    mergedTrackIds.forEach((trackId, index) => {
      const item = itemByTrackId.get(trackId);
      if (item && item.position !== index) {
        changedRows.push({ id: item.id, position: index });
      }
    });

    if (changedRows.length === 1) {
      await prisma.playlistTrack.update({
        where: { id: changedRows[0].id },
        data: { position: changedRows[0].position },
      });
    } else if (changedRows.length > 1) {
      const values = Prisma.join(
        changedRows.map(
          (row) => Prisma.sql`(${row.id}::text, ${row.position}::integer)`
        )
      );
      await prisma.$executeRaw`
        UPDATE "PlaylistTrack" AS pt
        SET "position" = v."position"
        FROM (VALUES ${values}) AS v("id", "position")
        WHERE pt."id" = v."id" AND pt."playlistId" = ${playlist.id}
      `;
    }

    const refreshed = await prisma.trackPlaylist.update({
      where: { id: playlist.id },
      data: { updatedAt: new Date() },
      include: PLAYLIST_INCLUDE_ITEMS,
    });

    return privateJson({ playlist: serializePlaylist(refreshed) });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/playlists/:id/reorder] PATCH error:", err);
    return privateJson(
      { error: "Failed to save playlist order" },
      { status: 500 }
    );
  }
}
