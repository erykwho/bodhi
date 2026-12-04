import { privateJson } from "@/lib/api-helpers";
import { authErrorResponse, requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireUserId();
    const { id } = await context.params;

    const deleted = await prisma.timerPreset.deleteMany({
      where: { id, userId: user.id },
    });

    if (deleted.count === 0) {
      return privateJson({ error: "Preset not found" }, { status: 404 });
    }

    return privateJson({ deleted: true });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/presets/:id] DELETE error:", err);
    return privateJson(
      { error: "Failed to delete preset" },
      { status: 500 }
    );
  }
}
