import { z } from "zod";
import { privateJson, readJsonBody } from "@/lib/api-helpers";
import { authErrorResponse, requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { normalizeTrackTags } from "@/lib/tracks/providers";

const updateTrackSchema = z
  .object({
    title: z.string().trim().min(1, "Title cannot be empty").max(160).optional(),
    tags: z.array(z.string().max(40)).max(10).optional(),
    isFavorite: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.tags !== undefined ||
      data.isFavorite !== undefined,
    {
      message: "Provide a title, tags, or favorite status to update",
    }
  );

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUserId();
    const { id } = await context.params;
    const body = await readJsonBody(request);
    const parsed = updateTrackSchema.safeParse(body);

    if (!parsed.success) {
      return privateJson(
        { error: parsed.error.issues[0]?.message ?? "Invalid payload" },
        { status: 400 }
      );
    }

    const existing = await prisma.favoriteTrack.findFirst({
      where: { id, userId: user.id },
      select: { id: true, isFavorite: true },
    });

    if (!existing) {
      return privateJson({ error: "Track not found" }, { status: 404 });
    }

    let nextPosition: number | undefined;
    if (
      parsed.data.isFavorite !== undefined &&
      parsed.data.isFavorite !== existing.isFavorite
    ) {
      const firstInDestinationGroup = await prisma.favoriteTrack.aggregate({
        where: { userId: user.id, isFavorite: parsed.data.isFavorite },
        _min: { position: true },
      });
      nextPosition =
        firstInDestinationGroup._min.position !== null
          ? firstInDestinationGroup._min.position - 1
          : 0;
    }

    const updated = await prisma.favoriteTrack.update({
      where: { id: existing.id },
      data: {
        ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
        ...(parsed.data.tags !== undefined
          ? { tags: normalizeTrackTags(parsed.data.tags) }
          : {}),
        ...(parsed.data.isFavorite !== undefined
          ? { isFavorite: parsed.data.isFavorite }
          : {}),
        ...(nextPosition !== undefined ? { position: nextPosition } : {}),
      },
    });

    return privateJson({
      track: {
        id: updated.id,
        provider: updated.provider,
        url: updated.url,
        externalId: updated.externalId,
        title: updated.title,
        author: updated.author,
        thumbnailUrl: updated.thumbnailUrl,
        tags: updated.tags,
        isFavorite: updated.isFavorite,
        createdAt: updated.createdAt.toISOString(),
      },
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/tracks/:id] PATCH error:", err);
    return privateJson(
      { error: "Failed to update track" },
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

    const deleted = await prisma.favoriteTrack.deleteMany({
      where: { id, userId: user.id },
    });

    if (deleted.count === 0) {
      return privateJson({ error: "Track not found" }, { status: 404 });
    }

    return privateJson({ deleted: true });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/tracks/:id] DELETE error:", err);
    return privateJson(
      { error: "Failed to delete track" },
      { status: 500 }
    );
  }
}
