import { handleAuth } from "../../server/spotify.js";

export async function GET(request: Request): Promise<Response> {
  try {
    return await handleAuth(request);
  } catch (error) {
    console.error("spotify auth failed", error);
    return Response.json({ error: "internal_error" }, { status: 500 });
  }
}
