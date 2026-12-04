import type { FavoriteTrackItem } from "./types";

/** Minimum library size before the guided track search input is shown (Web & Mobile). */
export const TRACK_SEARCH_MIN_TRACKS = 8;

/**
 * Normalizes text for accent- and case-insensitive matching
 * (e.g., "Respiração" matches "respiracao").
 */
export function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Returns true when every whitespace-separated term of `query` appears in the
 * track title, author, or tags. An empty query matches everything.
 */
export function matchesTrackSearch(
  track: Pick<FavoriteTrackItem, "title" | "author" | "tags">,
  query: string
): boolean {
  const terms = normalizeSearchText(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = normalizeSearchText(
    [track.title, track.author ?? "", ...(track.tags ?? [])].join(" ")
  );
  return terms.every((term) => haystack.includes(term));
}

/** Filters tracks by `query`, preserving the original order. */
export function filterTracksBySearch<
  T extends Pick<FavoriteTrackItem, "title" | "author" | "tags">,
>(tracks: T[], query: string): T[] {
  if (!normalizeSearchText(query)) return tracks;
  return tracks.filter((track) => matchesTrackSearch(track, query));
}
