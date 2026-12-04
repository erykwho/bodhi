import { describe, expect, it } from "vitest";
import {
  filterTracksBySearch,
  matchesTrackSearch,
  normalizeSearchText,
} from "./search";

const track = (title: string, author: string | null, tags: string[] = []) => ({
  title,
  author,
  tags,
});

describe("track search", () => {
  it("normalizes accents and case", () => {
    expect(normalizeSearchText("  Respiração ")).toBe("respiracao");
  });

  it("matches title, author, and tags with every term", () => {
    const t = track("Body Scan Profundo", "Monja Coen", ["Sono"]);
    expect(matchesTrackSearch(t, "")).toBe(true);
    expect(matchesTrackSearch(t, "body")).toBe(true);
    expect(matchesTrackSearch(t, "coen")).toBe(true);
    expect(matchesTrackSearch(t, "sono scan")).toBe(true);
    expect(matchesTrackSearch(t, "sono yoga")).toBe(false);
  });

  it("filters while preserving order and handles null authors", () => {
    const tracks = [
      track("Respiração 4-7-8", null),
      track("Ocean calm", "Ana"),
      track("Respiracao guiada", "Leo"),
    ];
    expect(filterTracksBySearch(tracks, "RESPIRAÇÃO").map((t) => t.title)).toEqual([
      "Respiração 4-7-8",
      "Respiracao guiada",
    ]);
    expect(filterTracksBySearch(tracks, "   ")).toBe(tracks);
  });
});
