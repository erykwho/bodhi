import { privateJson } from "@/lib/api-helpers";
import { authErrorResponse, requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  PLAYLIST_INCLUDE_ITEMS,
  serializePlaylist,
} from "@/lib/tracks/playlist-server";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; trackId: string }> }
) {
  try {
    const user = await requireUserId();
    const { id, trackId } = await context.params;

    const playlist = await prisma.trackPlaylist.findFirst({
      where: { id, userId: user.id },
      select: { id: true },
    });
    if (!playlist) {
      return privateJson({ error: "Playlist not found" }, { status: 404 });
    }

    const [, refreshed] = await prisma.$transaction([
      prisma.playlistTrack.deleteMany({
        where: { playlistId: playlist.id, trackId },
      }),
      prisma.trackPlaylist.update({
        where: { id: playlist.id },
        data: { updatedAt: new Date() },
        include: PLAYLIST_INCLUDE_ITEMS,
      }),
    ]);

    return privateJson({ playlist: serializePlaylist(refreshed) });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/playlists/:id/tracks/:trackId] DELETE error:", err);
    return privateJson(
      { error: "Failed to remove track from playlist" },
      { status: 500 }
    );
  }
}
