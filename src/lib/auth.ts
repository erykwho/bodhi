import { headers } from "next/headers";
import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig, isAuthConfigured, isEmailAllowed } from "@/auth.config";
import {
  extractBearerToken,
  verifyMobileAccessToken,
} from "@/lib/mobile-token";
import { prisma } from "@/lib/prisma";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    async signIn({ user }) {
      if (!isEmailAllowed(user.email)) {
        return false;
      }

      const email = user.email!.toLowerCase();
      const dbUser = await prisma.user.upsert({
        where: { email },
        update: {
          name: user.name ?? undefined,
          image: user.image ?? undefined,
        },
        create: {
          email,
          name: user.name ?? null,
          image: user.image ?? null,
        },
        select: { id: true },
      });

      user.id = dbUser.id;
      return true;
    },
    async jwt({ token, user }) {
      if (user?.id) {
        token.userId = user.id;
      } else if (user?.email) {
        const dbUser = await prisma.user.findUnique({
          where: { email: user.email.toLowerCase() },
          select: { id: true },
        });
        if (dbUser) {
          token.userId = dbUser.id;
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && typeof token.userId === "string") {
        session.user.id = token.userId;
      }
      return session;
    },
  },
});

export interface SessionUserSummary {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
}

/**
 * Safely resolves the signed-in user for optional-auth pages.
 * Returns null when unauthenticated or when Auth/DB env vars are not configured.
 */
export async function getOptionalSessionUser(): Promise<SessionUserSummary | null> {
  if (!isAuthConfigured() || !process.env.DATABASE_URL?.trim()) {
    return null;
  }

  try {
    const session = await auth();
    const sessionUserId = session?.user?.id;
    const email = session?.user?.email?.toLowerCase();
    if (!sessionUserId && !email) return null;

    const dbUser = sessionUserId
      ? await prisma.user.findUnique({
          where: { id: sessionUserId },
          select: { id: true, email: true, name: true, image: true },
        })
      : await prisma.user.findUnique({
          where: { email: email! },
          select: { id: true, email: true, name: true, image: true },
        });

    return dbUser ?? null;
  } catch {
    return null;
  }
}

async function readAuthorizationHeader(): Promise<string | null> {
  try {
    const hdrs = await headers();
    return hdrs.get("authorization");
  } catch {
    return null;
  }
}

/**
 * Lightweight tenant check for routes that only need the verified `user.id`.
 * Fails closed (`UNAUTHORIZED`) when the referenced user row no longer exists.
 */
export async function requireUserId(): Promise<{ id: string }> {
  if (!process.env.AUTH_SECRET?.trim() || !process.env.DATABASE_URL?.trim()) {
    throw new Error("AUTH_NOT_CONFIGURED");
  }

  // 1. Native Mobile Bearer JWT authentication (fail closed if header is present)
  const authHeader = await readAuthorizationHeader();
  if (authHeader?.trim()) {
    const bearerToken = extractBearerToken(authHeader);
    if (!bearerToken) {
      throw new Error("UNAUTHORIZED");
    }

    const payload = await verifyMobileAccessToken(bearerToken);
    if (!payload) {
      throw new Error("UNAUTHORIZED");
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true },
    });
    if (!dbUser) {
      throw new Error("UNAUTHORIZED");
    }

    return dbUser;
  }

  // 2. Web Auth.js cookie session authentication
  if (!isAuthConfigured()) {
    throw new Error("AUTH_NOT_CONFIGURED");
  }

  const session = await auth();
  const sessionUserId = session?.user?.id;
  const email = session?.user?.email?.toLowerCase();
  if (!sessionUserId && !email) {
    throw new Error("UNAUTHORIZED");
  }

  const dbUser = sessionUserId
    ? await prisma.user.findUnique({
        where: { id: sessionUserId },
        select: { id: true },
      })
    : await prisma.user.findUnique({
        where: { email: email! },
        select: { id: true },
      });

  if (!dbUser) {
    throw new Error("UNAUTHORIZED");
  }

  return dbUser;
}

export async function requireUser() {
  if (!process.env.AUTH_SECRET?.trim() || !process.env.DATABASE_URL?.trim()) {
    throw new Error("AUTH_NOT_CONFIGURED");
  }

  // 1. Native Mobile Bearer JWT authentication (fail closed if header is present)
  const authHeader = await readAuthorizationHeader();
  if (authHeader?.trim()) {
    const bearerToken = extractBearerToken(authHeader);
    if (!bearerToken) {
      throw new Error("UNAUTHORIZED");
    }

    const payload = await verifyMobileAccessToken(bearerToken);
    if (!payload) {
      throw new Error("UNAUTHORIZED");
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: payload.userId },
    });
    if (!dbUser) {
      throw new Error("UNAUTHORIZED");
    }

    return dbUser;
  }

  // 2. Web Auth.js cookie session authentication
  if (!isAuthConfigured()) {
    throw new Error("AUTH_NOT_CONFIGURED");
  }

  const session = await auth();
  const email = session?.user?.email?.toLowerCase();
  if (!email) {
    throw new Error("UNAUTHORIZED");
  }

  const dbUser = await prisma.user.findUnique({
    where: { email },
  });

  if (!dbUser) {
    throw new Error("UNAUTHORIZED");
  }

  return dbUser;
}

export function authErrorResponse(err: unknown): NextResponse | null {
  if (!(err instanceof Error)) return null;
  if (err.message === "UNAUTHORIZED") {
    return NextResponse.json(
      { error: "Not authenticated" },
      { status: 401, headers: { "Cache-Control": "private, no-store" } }
    );
  }
  if (err.message === "AUTH_NOT_CONFIGURED") {
    return NextResponse.json(
      { error: "Authentication and database are not configured yet" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } }
    );
  }
  return null;
}
