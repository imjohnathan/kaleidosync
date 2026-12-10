import { handleNowPlaying } from "../../server/spotify.js";

export async function GET(request: Request): Promise<Response> {
  try {
    return await handleNowPlaying(request);
  } catch (error) {
    console.error("spotify now-playing failed", error);
    return Response.json({ error: "internal_error" }, { status: 500 });
  }
}
