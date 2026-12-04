import { z } from "zod";
import { privateJson, readJsonBody } from "@/lib/api-helpers";
import { authErrorResponse, requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  MAX_PLAYLISTS_PER_USER,
  MAX_PLAYLIST_DESCRIPTION_LENGTH,
  MAX_PLAYLIST_NAME_LENGTH,
  MAX_TRACKS_PER_PLAYLIST,
  normalizePlaylistDescription,
  normalizePlaylistName,
} from "@/lib/tracks/playlists";
import {
  PLAYLIST_INCLUDE_ITEMS,
  serializePlaylist,
} from "@/lib/tracks/playlist-server";

const createPlaylistSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Playlist name is required")
    .max(MAX_PLAYLIST_NAME_LENGTH),
  description: z
    .string()
    .trim()
    .max(MAX_PLAYLIST_DESCRIPTION_LENGTH)
    .optional()
    .nullable(),
  trackIds: z
    .array(z.string().trim().min(1))
    .max(MAX_TRACKS_PER_PLAYLIST)
    .optional(),
});

export async function GET() {
  try {
    const user = await requireUserId();
    const playlists = await prisma.trackPlaylist.findMany({
      where: { userId: user.id },
      orderBy: [{ position: "asc" }, { createdAt: "desc" }],
      include: PLAYLIST_INCLUDE_ITEMS,
      take: MAX_PLAYLISTS_PER_USER,
    });

    return privateJson({
      playlists: playlists.map(serializePlaylist),
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/playlists] GET error:", err);
    return privateJson(
      { error: "Failed to load playlists" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUserId();
    const body = await readJsonBody(request);
    const parsed = createPlaylistSchema.safeParse(body);

    if (!parsed.success) {
      return privateJson(
        { error: parsed.error.issues[0]?.message ?? "Invalid playlist payload" },
        { status: 400 }
      );
    }

    const name = normalizePlaylistName(parsed.data.name);
    if (!name) {
      return privateJson(
        { error: "Playlist name is required" },
        { status: 400 }
      );
    }

    const description = normalizePlaylistDescription(parsed.data.description);
    const requestedTrackIds = Array.from(
      new Set(parsed.data.trackIds ?? [])
    ).slice(0, MAX_TRACKS_PER_PLAYLIST);

    const [existingCount, lastPosition, ownedTracks] = await Promise.all([
      prisma.trackPlaylist.count({
        where: { userId: user.id },
      }),
      prisma.trackPlaylist.aggregate({
        where: { userId: user.id },
        _max: { position: true },
      }),
      requestedTrackIds.length > 0
        ? prisma.favoriteTrack.findMany({
            where: { userId: user.id, id: { in: requestedTrackIds } },
            select: { id: true },
          })
        : Promise.resolve([]),
    ]);

    if (existingCount >= MAX_PLAYLISTS_PER_USER) {
      return privateJson(
        { error: `Maximum of ${MAX_PLAYLISTS_PER_USER} playlists reached` },
        { status: 400 }
      );
    }

    // Strictly validate that every referenced trackId belongs to this user
    const ownedSet = new Set(ownedTracks.map((t) => t.id));
    const validTrackIds = requestedTrackIds.filter((id) => ownedSet.has(id));

    const nextPosition =
      lastPosition._max.position !== null ? lastPosition._max.position + 1 : 0;

    const created = await prisma.trackPlaylist.create({
      data: {
        userId: user.id,
        name,
        description,
        position: nextPosition,
        ...(validTrackIds.length > 0
          ? {
              items: {
                create: validTrackIds.map((trackId, index) => ({
                  trackId,
                  position: index,
                })),
              },
            }
          : {}),
      },
      include: PLAYLIST_INCLUDE_ITEMS,
    });

    return privateJson(
      { playlist: serializePlaylist(created) },
      { status: 201 }
    );
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/playlists] POST error:", err);
    return privateJson(
      { error: "Failed to create playlist" },
      { status: 500 }
    );
  }
}
