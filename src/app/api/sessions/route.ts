import { z } from "zod";
import { privateJson, readJsonBody } from "@/lib/api-helpers";
import { authErrorResponse, requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  DEFAULT_SESSION_PAGE_SIZE,
  SESSION_LIST_SELECT,
  parseSessionPageQuery,
} from "@/lib/api-selects";

const createSessionSchema = z.object({
  mode: z.enum(["TIMER", "TRACK", "BREATHING"]),
  trackId: z.string().trim().min(1).max(100).optional().nullable(),
  trackTitle: z.string().trim().max(160).optional().nullable(),
  trackProvider: z
    .enum(["YOUTUBE", "SOUNDCLOUD", "DIRECT_AUDIO", "GOOGLE_DRIVE"])
    .optional()
    .nullable(),
  breathingPattern: z.string().trim().max(80).optional().nullable(),
  plannedDurationSec: z
    .number()
    .int()
    .min(1)
    .max(60 * 60 * 6)
    .optional()
    .nullable(),
  actualDurationSec: z
    .number()
    .int()
    .min(1)
    .max(60 * 60 * 6),
  completed: z.boolean().default(true),
  note: z.string().trim().max(500).optional().nullable(),
  startedAt: z.string().datetime().optional(),
  endedAt: z.string().datetime().optional(),
});

function serializeSession(session: {
  id: string;
  mode: "TIMER" | "TRACK" | "BREATHING";
  trackId: string | null;
  trackTitle: string | null;
  trackProvider:
    | "YOUTUBE"
    | "SOUNDCLOUD"
    | "DIRECT_AUDIO"
    | "GOOGLE_DRIVE"
    | null;
  breathingPattern?: string | null;
  plannedDurationSec: number | null;
  actualDurationSec: number;
  completed: boolean;
  note: string | null;
  startedAt: Date;
  endedAt: Date;
}) {
  return {
    id: session.id,
    mode: session.mode,
    trackId: session.trackId,
    trackTitle: session.trackTitle,
    trackProvider: session.trackProvider,
    breathingPattern: session.breathingPattern ?? null,
    plannedDurationSec: session.plannedDurationSec,
    actualDurationSec: session.actualDurationSec,
    completed: session.completed,
    note: session.note,
    startedAt: session.startedAt.toISOString(),
    endedAt: session.endedAt.toISOString(),
  };
}

export async function GET(request?: Request) {
  try {
    const user = await requireUserId();
    const searchParams = request
      ? new URL(request.url).searchParams
      : new URLSearchParams();
    const query = parseSessionPageQuery(searchParams);
    if (!query.success) {
      return privateJson(
        { error: query.error.issues[0]?.message ?? "Invalid pagination query" },
        { status: 400 }
      );
    }

    const { limit, cursor } = query.data;
    const pageSize = limit ?? DEFAULT_SESSION_PAGE_SIZE;

    if (cursor) {
      // Only accept cursors that belong to the caller (zero IDOR).
      const ownedCursor = await prisma.meditationSession.findFirst({
        where: { id: cursor, userId: user.id },
        select: { id: true },
      });
      if (!ownedCursor) {
        return privateJson({ error: "Invalid cursor" }, { status: 400 });
      }
    }

    const rows = await prisma.meditationSession.findMany({
      where: { userId: user.id },
      orderBy: [{ endedAt: "desc" }, { id: "desc" }],
      take: pageSize + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: SESSION_LIST_SELECT,
    });

    const hasMore = rows.length > pageSize;
    const sessions = hasMore ? rows.slice(0, pageSize) : rows;

    return privateJson({
      sessions: sessions.map(serializeSession),
      nextCursor: hasMore ? (sessions[sessions.length - 1]?.id ?? null) : null,
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/sessions] GET error:", err);
    return privateJson(
      { error: "Failed to load meditation history" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUserId();
    const body = await readJsonBody(request);
    const parsed = createSessionSchema.safeParse(body);

    if (!parsed.success) {
      return privateJson(
        { error: parsed.error.issues[0]?.message ?? "Invalid session payload" },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const endedAt = data.endedAt ? new Date(data.endedAt) : new Date();
    const startedAt = data.startedAt
      ? new Date(data.startedAt)
      : new Date(endedAt.getTime() - data.actualDurationSec * 1000);

    let verifiedTrackId: string | null = null;
    let resolvedTrackTitle = data.trackTitle ?? null;
    let resolvedTrackProvider = data.trackProvider ?? null;

    if (data.trackId) {
      const ownedTrack = await prisma.favoriteTrack.findFirst({
        where: { id: data.trackId, userId: user.id },
        select: { id: true, title: true, provider: true },
      });
      if (ownedTrack) {
        verifiedTrackId = ownedTrack.id;
        resolvedTrackTitle = resolvedTrackTitle ?? ownedTrack.title;
        resolvedTrackProvider = resolvedTrackProvider ?? ownedTrack.provider;
      }
    }

    const created = await prisma.meditationSession.create({
      data: {
        userId: user.id,
        mode: data.mode,
        trackId: verifiedTrackId,
        trackTitle: resolvedTrackTitle,
        trackProvider: resolvedTrackProvider,
        breathingPattern: data.breathingPattern?.trim() || null,
        plannedDurationSec: data.plannedDurationSec ?? null,
        actualDurationSec: data.actualDurationSec,
        completed: data.completed,
        note: data.note?.trim() || null,
        startedAt,
        endedAt,
      },
    });

    return privateJson(
      { session: serializeSession(created) },
      { status: 201 }
    );
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/sessions] POST error:", err);
    return privateJson(
      { error: "Failed to save meditation session" },
      { status: 500 }
    );
  }
}
