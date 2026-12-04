import { Prisma } from "@prisma/client";
import { z } from "zod";
import { privateJson, readJsonBody } from "@/lib/api-helpers";
import { authErrorResponse, requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { mergeGroupedTrackOrder } from "@/lib/tracks/reorder";

const reorderTracksSchema = z.object({
  orderedIds: z
    .array(z.string().trim().min(1))
    .min(1, "At least one track ID is required")
    .max(500),
});

export async function PATCH(request: Request) {
  try {
    const user = await requireUserId();
    const body = await readJsonBody(request);
    const parsed = reorderTracksSchema.safeParse(body);

    if (!parsed.success) {
      return privateJson(
        { error: parsed.error.issues[0]?.message ?? "Invalid track order" },
        { status: 400 }
      );
    }

    const existing = await prisma.favoriteTrack.findMany({
      where: { userId: user.id },
      select: { id: true, isFavorite: true, position: true },
      orderBy: [
        { isFavorite: "desc" },
        { position: "asc" },
        { createdAt: "desc" },
      ],
    });

    const currentPositionById = new Map(
      existing.map((track) => [track.id, track.position])
    );

    const { favoriteIds, otherIds, orderedIds: finalIds } =
      mergeGroupedTrackOrder(parsed.data.orderedIds, existing);

    const changedRows: Array<{ id: string; position: number }> = [];
    favoriteIds.forEach((id, index) => {
      if (currentPositionById.get(id) !== index) {
        changedRows.push({ id, position: index });
      }
    });
    otherIds.forEach((id, index) => {
      if (currentPositionById.get(id) !== index) {
        changedRows.push({ id, position: index });
      }
    });

    if (changedRows.length === 1) {
      await prisma.favoriteTrack.update({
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
        UPDATE "FavoriteTrack" AS ft
        SET "position" = v."position", "updatedAt" = NOW()
        FROM (VALUES ${values}) AS v("id", "position")
        WHERE ft."id" = v."id" AND ft."userId" = ${user.id}
      `;
    }

    return privateJson({ orderedIds: finalIds });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/tracks/reorder] PATCH error:", err);
    return privateJson(
      { error: "Failed to save track order" },
      { status: 500 }
    );
  }
}
