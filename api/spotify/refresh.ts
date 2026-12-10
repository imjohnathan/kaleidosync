import { handleRefresh } from "../../server/spotify.js";

export async function POST(request: Request): Promise<Response> {
  try {
    return await handleRefresh(request);
  } catch (error) {
    console.error("spotify refresh failed", error);
    return Response.json({ error: "internal_error" }, { status: 500 });
  }
}
