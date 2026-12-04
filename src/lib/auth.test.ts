import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  authMock,
  headersMock,
  verifyMobileAccessTokenMock,
  prismaMock,
} = vi.hoisted(() => ({
  authMock: vi.fn(),
  headersMock: vi.fn(),
  verifyMobileAccessTokenMock: vi.fn(),
  prismaMock: {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
    },
  },
}));

vi.mock("next-auth", () => ({
  default: () => ({
    handlers: {},
    auth: authMock,
    signIn: vi.fn(),
    signOut: vi.fn(),
  }),
}));

vi.mock("next/headers", () => ({
  headers: headersMock,
}));

vi.mock("@/lib/mobile-token", () => ({
  extractBearerToken: (header: string | null) => {
    if (!header?.startsWith("Bearer ")) return null;
    return header.slice(7).trim() || null;
  },
  verifyMobileAccessToken: verifyMobileAccessTokenMock,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
}));

import { getOptionalSessionUser, requireUser } from "@/lib/auth";

const EXISTING_USER = {
  id: "user-1",
  email: "deleted-check@example.com",
  name: "Bodhi User",
  image: null,
};

describe("auth session resolution (non-resurrection of deleted users)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AUTH_SECRET = "test-secret-32-chars-minimum-value";
    process.env.AUTH_GOOGLE_ID = "google-client-id";
    process.env.AUTH_GOOGLE_SECRET = "google-client-secret";
    process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/bodhi";
    headersMock.mockResolvedValue(new Headers());
  });

  describe("getOptionalSessionUser", () => {
    it("returns null without creating a user when session references a deleted DB row", async () => {
      authMock.mockResolvedValue({
        user: {
          email: "deleted@example.com",
          name: "Deleted User",
          image: null,
        },
      });
      prismaMock.user.findUnique.mockResolvedValue(null);

      const result = await getOptionalSessionUser();

      expect(result).toBeNull();
      expect(prismaMock.user.findUnique).toHaveBeenCalledWith({
        where: { email: "deleted@example.com" },
        select: { id: true, email: true, name: true, image: true },
      });
      expect(prismaMock.user.create).not.toHaveBeenCalled();
      expect(prismaMock.user.upsert).not.toHaveBeenCalled();
    });

    it("returns the existing user summary when the DB row exists", async () => {
      authMock.mockResolvedValue({
        user: { email: EXISTING_USER.email },
      });
      prismaMock.user.findUnique.mockResolvedValue(EXISTING_USER);

      const result = await getOptionalSessionUser();

      expect(result).toEqual(EXISTING_USER);
      expect(prismaMock.user.create).not.toHaveBeenCalled();
    });
  });

  describe("requireUser", () => {
    it("throws UNAUTHORIZED without creating a user when a Web cookie session references a deleted DB row", async () => {
      authMock.mockResolvedValue({
        user: {
          email: "deleted@example.com",
          name: "Deleted User",
          image: null,
        },
      });
      prismaMock.user.findUnique.mockResolvedValue(null);

      await expect(requireUser()).rejects.toThrow("UNAUTHORIZED");
      expect(prismaMock.user.create).not.toHaveBeenCalled();
      expect(prismaMock.user.upsert).not.toHaveBeenCalled();
    });

    it("throws UNAUTHORIZED without creating a user when a Mobile Bearer JWT references a deleted DB row", async () => {
      headersMock.mockResolvedValue(
        new Headers({ authorization: "Bearer valid-mobile-jwt" })
      );
      verifyMobileAccessTokenMock.mockResolvedValue({
        userId: "deleted-user-id",
        email: "deleted@example.com",
      });
      prismaMock.user.findUnique.mockResolvedValue(null);

      await expect(requireUser()).rejects.toThrow("UNAUTHORIZED");
      expect(prismaMock.user.findUnique).toHaveBeenCalledWith({
        where: { id: "deleted-user-id" },
      });
      expect(prismaMock.user.create).not.toHaveBeenCalled();
      expect(prismaMock.user.upsert).not.toHaveBeenCalled();
    });

    it("returns the existing user for a valid Web session", async () => {
      authMock.mockResolvedValue({
        user: { email: EXISTING_USER.email },
      });
      prismaMock.user.findUnique.mockResolvedValue(EXISTING_USER);

      const result = await requireUser();

      expect(result).toEqual(EXISTING_USER);
      expect(prismaMock.user.create).not.toHaveBeenCalled();
    });
  });
});
