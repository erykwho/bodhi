import { z } from "zod";

/**
 * Shared Prisma `select` projections and pagination helpers for read-heavy
 * API routes. Projections fetch only the columns serialized in responses so
 * Postgres can avoid reading unused data (e.g., `userId`, `position`, `updatedAt`).
 */

export const TRACK_LIST_SELECT = {
  id: true,
  provider: true,
  url: true,
  externalId: true,
  title: true,
  author: true,
  thumbnailUrl: true,
  tags: true,
  isFavorite: true,
  createdAt: true,
} as const;

export const SESSION_LIST_SELECT = {
  id: true,
  mode: true,
  trackId: true,
  trackTitle: true,
  trackProvider: true,
  breathingPattern: true,
  plannedDurationSec: true,
  actualDurationSec: true,
  completed: true,
  note: true,
  startedAt: true,
  endedAt: true,
} as const;

/** Defensive upper bound for the guided track library response. */
export const MAX_TRACK_LIST_RESULTS = 1000;

/** Default number of sessions returned when no `limit` is provided (legacy contract). */
export const DEFAULT_SESSION_PAGE_SIZE = 200;

/** Maximum page size accepted by `GET /api/sessions?limit=`. */
export const MAX_SESSION_PAGE_SIZE = 500;

export const sessionPageQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_SESSION_PAGE_SIZE)
    .optional(),
  cursor: z.string().trim().min(1).max(100).optional(),
});

export type SessionPageQuery = z.infer<typeof sessionPageQuerySchema>;

/**
 * Parses optional `limit` / `cursor` search params. Empty values are ignored
 * so `GET /api/sessions` keeps returning the legacy 200 most recent sessions.
 */
export function parseSessionPageQuery(
  searchParams: URLSearchParams
): ReturnType<typeof sessionPageQuerySchema.safeParse> {
  const raw: Record<string, string> = {};
  const limit = searchParams.get("limit");
  const cursor = searchParams.get("cursor");
  if (limit) raw.limit = limit;
  if (cursor) raw.cursor = cursor;
  return sessionPageQuerySchema.safeParse(raw);
}
