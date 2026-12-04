import { z } from "zod";
import { privateJson, readJsonBody } from "@/lib/api-helpers";
import { authErrorResponse, requireUserId } from "@/lib/auth";
import { resolveTrackMetadata } from "@/lib/tracks/oembed";

const resolveSchema = z.object({
  url: z.string().trim().min(1, "Track URL is required").max(500),
});

export async function POST(request: Request) {
  try {
    await requireUserId();
    const body = await readJsonBody(request);
    const parsed = resolveSchema.safeParse(body);

    if (!parsed.success) {
      return privateJson(
        { error: parsed.error.issues[0]?.message ?? "Invalid URL" },
        { status: 400 }
      );
    }

    const metadata = await resolveTrackMetadata(parsed.data.url);
    if (!metadata) {
      return privateJson(
        {
          error:
            "Unsupported URL. Paste a valid YouTube, SoundCloud, Google Drive, or direct audio (.mp3/.m4a) link.",
        },
        { status: 400 }
      );
    }

    return privateJson({ metadata });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("[api/tracks/resolve] POST error:", err);
    return privateJson(
      { error: "Failed to resolve track metadata" },
      { status: 500 }
    );
  }
}
