import { handleCallback } from "../../server/spotify.js";

export async function GET(request: Request): Promise<Response> {
  try {
    return await handleCallback(request);
  } catch (error) {
    console.error("spotify callback failed", error);
    return Response.json({ error: "internal_error" }, { status: 500 });
  }
}
