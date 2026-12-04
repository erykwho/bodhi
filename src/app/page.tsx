import { parseAppRouteFromSearch } from "@bodhi/core/navigation";
import { isAuthConfigured } from "@/auth.config";
import { BodhiShell } from "@/components/bodhi-shell";
import { getOptionalSessionUser } from "@/lib/auth";
import type { MeditationSessionItem } from "@/lib/history/types";
import { prisma } from "@/lib/prisma";
import { parseTimerPreferences } from "@/lib/timer/preferences";
import { MAX_TIMER_PRESETS, type TimerPresetItem } from "@/lib/timer/presets";
import {
  PLAYLIST_INCLUDE_ITEMS,
  serializePlaylist,
} from "@/lib/tracks/playlist-server";
import type { FavoriteTrackItem, TrackPlaylistItem } from "@/lib/tracks/types";

export const dynamic = "force-dynamic";

export default async function HomePage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const searchParams = await props.searchParams;
  const authError =
    typeof searchParams.error === "string" ? searchParams.error : null;

  const urlParams = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (typeof value === "string") {
      urlParams.set(key, value);
    } else if (Array.isArray(value) && typeof value[0] === "string") {
      urlParams.set(key, value[0]);
    }
  }
  const initialRoute = parseAppRouteFromSearch(urlParams.toString());

  const authConfigured = isAuthConfigured();
  const user = await getOptionalSessionUser();

  let initialTracks: FavoriteTrackItem[] = [];
  let initialPlaylists: TrackPlaylistItem[] = [];
  let initialSessions: MeditationSessionItem[] = [];
  let initialPresets: TimerPresetItem[] = [];
  const shouldLoadAllOnSsr = initialRoute.tab !== "timer";

  if (user) {
    try {
      if (shouldLoadAllOnSsr) {
        const [trackRows, playlistRows, sessionRows, presetRows] =
          await Promise.all([
            prisma.favoriteTrack.findMany({
              where: { userId: user.id },
              orderBy: [
                { isFavorite: "desc" },
                { position: "asc" },
                { createdAt: "desc" },
              ],
            }),
            prisma.trackPlaylist.findMany({
              where: { userId: user.id },
              orderBy: [{ position: "asc" }, { createdAt: "desc" }],
              include: PLAYLIST_INCLUDE_ITEMS,
            }),
            prisma.meditationSession.findMany({
              where: { userId: user.id },
              orderBy: { endedAt: "desc" },
              take: 200,
            }),
            prisma.timerPreset.findMany({
              where: { userId: user.id },
              orderBy: { createdAt: "asc" },
              take: MAX_TIMER_PRESETS,
            }),
          ]);

        initialTracks = trackRows.map((track) => ({
          id: track.id,
          provider: track.provider,
          url: track.url,
          externalId: track.externalId,
          title: track.title,
          author: track.author,
          thumbnailUrl: track.thumbnailUrl,
          tags: track.tags,
          isFavorite: track.isFavorite,
          createdAt: track.createdAt.toISOString(),
        }));

        initialPlaylists = playlistRows.map(serializePlaylist);

        initialSessions = sessionRows.map((session) => ({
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
        }));

        initialPresets = presetRows.map((preset) => ({
          id: preset.id,
          name: preset.name,
          preferences: parseTimerPreferences(preset.config),
          createdAt: preset.createdAt.toISOString(),
        }));
      } else {
        const presetRows = await prisma.timerPreset.findMany({
          where: { userId: user.id },
          orderBy: { createdAt: "asc" },
          take: MAX_TIMER_PRESETS,
        });

        initialPresets = presetRows.map((preset) => ({
          id: preset.id,
          name: preset.name,
          preferences: parseTimerPreferences(preset.config),
          createdAt: preset.createdAt.toISOString(),
        }));
      }
    } catch (err) {
      console.error("[HomePage] Failed to load user data:", err);
    }
  }

  return (
    <BodhiShell
      user={user}
      authConfigured={authConfigured}
      initialTracks={initialTracks}
      initialPlaylists={initialPlaylists}
      initialSessions={initialSessions}
      initialPresets={initialPresets}
      initialDataLoaded={{
        tracks: !user || shouldLoadAllOnSsr,
        sessions: !user || shouldLoadAllOnSsr,
      }}
      authError={authError}
      initialRoute={initialRoute}
    />
  );
}
