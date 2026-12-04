import { z } from "zod";
import { privateJson, readJsonBody } from "@/lib/api-helpers";
import { authErrorResponse, requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const updateSessionSchema = z.object({
  note: z.string().trim().max(500).nullable(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUserId();
    const { id } = await context.params;
    const body = await readJsonBody(request);
    const parsed = updateSessionSchema.safeParse(body);

    if (!parsed.success) {
      return privateJson(
        { error: parsed.error.issues[0]?.message ?? "Invalid note" },
        { status: 400 }
      );
    }

    const existing = await prisma.meditationSession.findFirst({
      where: { id, userId: user.id },
      select: { id: true },
    });

    if (!existing) {
      return privateJson(
        { error: "Session not found" },
        { status: 404 }
      );
    }

    const updated = await prisma.meditationSession.update({
      where: { id: existing.id },
      data: { note: parsed.data.note?.trim() || null },
    });

    return privateJson({
      session: {
        id: updated.id,
        mode: updated.mode,
        trackId: updated.trackId,
        trackTitle: updated.trackTitle,
        trackProvider: updated.trackProvider,
        breathingPattern: updated.breathingPattern ?? null,
        plannedDurationSec: updated.plannedDurationSec,
        actualDurationSec: updated.actualDurationSec,
        completed: updated.completed,
        note: updated.note,
        startedAt: updated.startedAt.toISOString(),
        endedAt: updated.endedAt.toISOString(),
      },
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/sessions/:id] PATCH error:", err);
    return privateJson(
      { error: "Failed to update session note" },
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

    const deleted = await prisma.meditationSession.deleteMany({
      where: { id, userId: user.id },
    });

    if (deleted.count === 0) {
      return privateJson(
        { error: "Session not found" },
        { status: 404 }
      );
    }

    return privateJson({ deleted: true });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/sessions/:id] DELETE error:", err);
    return privateJson(
      { error: "Failed to delete session" },
      { status: 500 }
    );
  }
}
