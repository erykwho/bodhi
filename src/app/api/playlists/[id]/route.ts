import { z } from "zod";
import { privateJson, readJsonBody } from "@/lib/api-helpers";
import { authErrorResponse, requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  MAX_PLAYLIST_DESCRIPTION_LENGTH,
  MAX_PLAYLIST_NAME_LENGTH,
  normalizePlaylistDescription,
  normalizePlaylistName,
} from "@/lib/tracks/playlists";
import {
  PLAYLIST_INCLUDE_ITEMS,
  serializePlaylist,
} from "@/lib/tracks/playlist-server";

const updatePlaylistSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Playlist name cannot be empty")
      .max(MAX_PLAYLIST_NAME_LENGTH)
      .optional(),
    description: z
      .string()
      .trim()
      .max(MAX_PLAYLIST_DESCRIPTION_LENGTH)
      .optional()
      .nullable(),
  })
  .refine(
    (data) => data.name !== undefined || data.description !== undefined,
    { message: "Provide a playlist name or description to update" }
  );

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUserId();
    const { id } = await context.params;
    const body = await readJsonBody(request);
    const parsed = updatePlaylistSchema.safeParse(body);

    if (!parsed.success) {
      return privateJson(
        { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
        { status: 400 }
      );
    }

    const existing = await prisma.trackPlaylist.findFirst({
      where: { id, userId: user.id },
      select: { id: true },
    });
    if (!existing) {
      return privateJson({ error: "Playlist not found" }, { status: 404 });
    }

    const nextName =
      parsed.data.name !== undefined
        ? normalizePlaylistName(parsed.data.name)
        : undefined;
    if (nextName !== undefined && !nextName) {
      return privateJson(
        { error: "Playlist name cannot be empty" },
        { status: 400 }
      );
    }

    const updated = await prisma.trackPlaylist.update({
      where: { id: existing.id },
      data: {
        ...(nextName !== undefined ? { name: nextName } : {}),
        ...(parsed.data.description !== undefined
          ? { description: normalizePlaylistDescription(parsed.data.description) }
          : {}),
      },
      include: PLAYLIST_INCLUDE_ITEMS,
    });

    return privateJson({ playlist: serializePlaylist(updated) });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/playlists/:id] PATCH error:", err);
    return privateJson(
      { error: "Failed to update playlist" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUserId();
    const { id } = await context.params;

    const deleted = await prisma.trackPlaylist.deleteMany({
      where: { id, userId: user.id },
    });
    if (deleted.count === 0) {
      return privateJson({ error: "Playlist not found" }, { status: 404 });
    }

    return privateJson({ deleted: true });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/playlists/:id] DELETE error:", err);
    return privateJson(
      { error: "Failed to delete playlist" },
      { status: 500 }
    );
  }
}
