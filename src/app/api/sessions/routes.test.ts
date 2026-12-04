import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireUserMock, prismaMock } = vi.hoisted(() => ({
  requireUserMock: vi.fn(),
  prismaMock: {
    meditationSession: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    favoriteTrack: {
      findFirst: vi.fn(),
    },
  },
}));

vi.mock("@/lib/auth", () => ({
  requireUser: requireUserMock,
  requireUserId: requireUserMock,
  authErrorResponse: (err: unknown) => {
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    return null;
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
}));

import { GET, POST } from "@/app/api/sessions/route";
import { SESSION_LIST_SELECT } from "@/lib/api-selects";
import { DELETE, PATCH } from "@/app/api/sessions/[id]/route";

const USER_A = { id: "user-a", email: "a@example.com" };

function jsonRequest(url: string, method: string, body: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("API /api/sessions/**", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireUserMock.mockResolvedValue(USER_A);
  });

  describe("Authentication (401)", () => {
    beforeEach(() => {
      requireUserMock.mockRejectedValue(new Error("UNAUTHORIZED"));
    });

    it("returns 401 for unauthenticated requests across all session routes", async () => {
      expect((await GET()).status).toBe(401);

      expect(
        (
          await POST(
            jsonRequest("http://localhost/api/sessions", "POST", {
              mode: "TIMER",
              actualDurationSec: 600,
            })
          )
        ).status
      ).toBe(401);

      expect(
        (
          await PATCH(
            jsonRequest("http://localhost/api/sessions/s1", "PATCH", {
              note: "Calm",
            }),
            { params: Promise.resolve({ id: "s1" }) }
          )
        ).status
      ).toBe(401);

      expect(
        (
          await DELETE(
            new Request("http://localhost/api/sessions/s1", {
              method: "DELETE",
            }),
            { params: Promise.resolve({ id: "s1" }) }
          )
        ).status
      ).toBe(401);
    });
  });

  describe("GET & POST /api/sessions", () => {
    it("scopes GET queries strictly by userId", async () => {
      prismaMock.meditationSession.findMany.mockResolvedValue([]);

      const res = await GET();
      expect(res.status).toBe(200);
      expect(prismaMock.meditationSession.findMany).toHaveBeenCalledWith({
        where: { userId: USER_A.id },
        orderBy: [{ endedAt: "desc" }, { id: "desc" }],
        take: 201,
        select: SESSION_LIST_SELECT,
      });
      const data = (await res.json()) as { nextCursor: string | null };
      expect(data.nextCursor).toBeNull();
    });

    it("paginates with an owned cursor and returns nextCursor", async () => {
      const row = (id: string) => ({
        id,
        mode: "TIMER" as const,
        trackId: null,
        trackTitle: null,
        trackProvider: null,
        breathingPattern: null,
        plannedDurationSec: 600,
        actualDurationSec: 600,
        completed: true,
        note: null,
        startedAt: new Date("2026-01-01T10:00:00Z"),
        endedAt: new Date("2026-01-01T10:10:00Z"),
      });
      prismaMock.meditationSession.findFirst.mockResolvedValue({ id: "s0" });
      prismaMock.meditationSession.findMany.mockResolvedValue([
        row("s1"),
        row("s2"),
        row("s3"),
      ]);

      const res = await GET(
        new Request("http://localhost/api/sessions?limit=2&cursor=s0")
      );
      expect(res.status).toBe(200);
      expect(prismaMock.meditationSession.findFirst).toHaveBeenCalledWith({
        where: { id: "s0", userId: USER_A.id },
        select: { id: true },
      });
      expect(prismaMock.meditationSession.findMany).toHaveBeenCalledWith({
        where: { userId: USER_A.id },
        orderBy: [{ endedAt: "desc" }, { id: "desc" }],
        take: 3,
        cursor: { id: "s0" },
        skip: 1,
        select: SESSION_LIST_SELECT,
      });
      const data = (await res.json()) as {
        sessions: Array<{ id: string }>;
        nextCursor: string | null;
      };
      expect(data.sessions.map((s) => s.id)).toEqual(["s1", "s2"]);
      expect(data.nextCursor).toBe("s2");
    });

    it("rejects foreign cursors and invalid limits with 400", async () => {
      prismaMock.meditationSession.findFirst.mockResolvedValue(null);
      const foreign = await GET(
        new Request("http://localhost/api/sessions?cursor=foreign")
      );
      expect(foreign.status).toBe(400);

      const tooLarge = await GET(
        new Request("http://localhost/api/sessions?limit=9999")
      );
      expect(tooLarge.status).toBe(400);
      expect(prismaMock.meditationSession.findMany).not.toHaveBeenCalled();
    });

    it("rejects invalid payloads with 400", async () => {
      const zeroDur = await POST(
        jsonRequest("http://localhost/api/sessions", "POST", {
          mode: "TIMER",
          actualDurationSec: 0,
        })
      );
      expect(zeroDur.status).toBe(400);

      const badMode = await POST(
        jsonRequest("http://localhost/api/sessions", "POST", {
          mode: "INVALID",
          actualDurationSec: 300,
        })
      );
      expect(badMode.status).toBe(400);
      expect(prismaMock.meditationSession.create).not.toHaveBeenCalled();
    });

    it("does not attach a foreign user's trackId when logging a session", async () => {
      const now = new Date("2026-01-10T10:15:00.000Z");
      const started = new Date("2026-01-10T10:00:00.000Z");
      prismaMock.favoriteTrack.findFirst.mockResolvedValue(null);
      prismaMock.meditationSession.create.mockResolvedValue({
        id: "s-new",
        userId: USER_A.id,
        mode: "TRACK",
        trackId: null,
        trackTitle: "Fallback Title",
        trackProvider: "YOUTUBE",
        plannedDurationSec: null,
        actualDurationSec: 900,
        completed: true,
        note: null,
        startedAt: started,
        endedAt: now,
      });

      const res = await POST(
        jsonRequest("http://localhost/api/sessions", "POST", {
          mode: "TRACK",
          trackId: "foreign-track-id",
          trackTitle: "Fallback Title",
          trackProvider: "YOUTUBE",
          actualDurationSec: 900,
          completed: true,
        })
      );

      expect(res.status).toBe(201);
      expect(prismaMock.favoriteTrack.findFirst).toHaveBeenCalledWith({
        where: { id: "foreign-track-id", userId: USER_A.id },
        select: { id: true, title: true, provider: true },
      });
      expect(prismaMock.meditationSession.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: USER_A.id,
            trackId: null,
          }),
        })
      );
    });

    it("accepts BREATHING mode with breathingPattern and open-ended TIMER sessions", async () => {
      const now = new Date("2026-01-10T10:03:00.000Z");
      const started = new Date("2026-01-10T10:00:00.000Z");
      prismaMock.meditationSession.create.mockResolvedValue({
        id: "s-breath",
        userId: USER_A.id,
        mode: "BREATHING",
        trackId: null,
        trackTitle: null,
        trackProvider: null,
        breathingPattern: "Box 4-4-4-4",
        plannedDurationSec: 180,
        actualDurationSec: 180,
        completed: true,
        note: null,
        startedAt: started,
        endedAt: now,
      });

      const res = await POST(
        jsonRequest("http://localhost/api/sessions", "POST", {
          mode: "BREATHING",
          breathingPattern: "Box 4-4-4-4",
          plannedDurationSec: 180,
          actualDurationSec: 180,
          completed: true,
        })
      );

      expect(res.status).toBe(201);
      const body = (await res.json()) as {
        session: { mode: string; breathingPattern: string | null };
      };
      expect(body.session.mode).toBe("BREATHING");
      expect(body.session.breathingPattern).toBe("Box 4-4-4-4");
    });
  });

  describe("PATCH & DELETE /api/sessions/[id] (IDOR protection)", () => {
    it("rejects overly long notes with 400", async () => {
      const res = await PATCH(
        jsonRequest("http://localhost/api/sessions/s1", "PATCH", {
          note: "x".repeat(501),
        }),
        { params: Promise.resolve({ id: "s1" }) }
      );
      expect(res.status).toBe(400);
      expect(prismaMock.meditationSession.findFirst).not.toHaveBeenCalled();
    });

    it("returns 404 on PATCH when session belongs to another user", async () => {
      prismaMock.meditationSession.findFirst.mockResolvedValue(null);

      const res = await PATCH(
        jsonRequest("http://localhost/api/sessions/other-s", "PATCH", {
          note: "Attempt",
        }),
        { params: Promise.resolve({ id: "other-s" }) }
      );

      expect(res.status).toBe(404);
      expect(prismaMock.meditationSession.findFirst).toHaveBeenCalledWith({
        where: { id: "other-s", userId: USER_A.id },
        select: { id: true },
      });
      expect(prismaMock.meditationSession.update).not.toHaveBeenCalled();
    });

    it("returns 404 on DELETE when session belongs to another user", async () => {
      prismaMock.meditationSession.deleteMany.mockResolvedValue({ count: 0 });

      const res = await DELETE(
        new Request("http://localhost/api/sessions/other-s", {
          method: "DELETE",
        }),
        { params: Promise.resolve({ id: "other-s" }) }
      );

      expect(res.status).toBe(404);
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
      expect(prismaMock.meditationSession.deleteMany).toHaveBeenCalledWith({
        where: { id: "other-s", userId: USER_A.id },
      });
    });

    it("returns 400 on malformed JSON body instead of 500", async () => {
      const res = await POST(
        new Request("http://localhost/api/sessions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{not-json",
        })
      );
      expect(res.status).toBe(400);
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    });
  });
});
