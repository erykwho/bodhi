import { z } from "zod";
import { privateJson, readJsonBody } from "@/lib/api-helpers";
import { authErrorResponse, requireUserId } from "@/lib/auth";
import { resolveExternalPlaylist } from "@/lib/tracks/playlist-resolver";
import {
  MAX_EXTERNAL_PLAYLIST_IMPORT_TRACKS,
  parsePlaylistUrl,
} from "@/lib/tracks/playlists";

const resolvePlaylistSchema = z.object({
  url: z.string().trim().min(1, "Playlist URL is required").max(500),
});

export async function POST(request: Request) {
  try {
    await requireUserId();
    const body = await readJsonBody(request);
    const parsed = resolvePlaylistSchema.safeParse(body);

    if (!parsed.success) {
      return privateJson(
        { error: parsed.error.issues[0]?.message ?? "Invalid URL" },
        { status: 400 }
      );
    }

    const parsedUrl = parsePlaylistUrl(parsed.data.url);
    if (!parsedUrl) {
      return privateJson(
        {
          error:
            "Unsupported playlist URL. Paste a public YouTube playlist or SoundCloud set link.",
        },
        { status: 400 }
      );
    }

    const playlist = await resolveExternalPlaylist(
      parsedUrl.canonicalUrl,
      MAX_EXTERNAL_PLAYLIST_IMPORT_TRACKS
    );
    if (!playlist || playlist.tracks.length === 0) {
      return privateJson(
        {
          error:
            "Could not load playable tracks from this playlist. Make sure the playlist is public.",
        },
        { status: 422 }
      );
    }

    return privateJson({ playlist });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/playlists/resolve] POST error:", err);
    return privateJson(
      { error: "Failed to resolve external playlist" },
      { status: 500 }
    );
  }
}
