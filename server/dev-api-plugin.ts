import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { handleAuth, handleCallback, handleNowPlaying, handleRefresh, LOCAL_REDIRECT_URI } from "./spotify.js";

type Handler = (request: Request) => Promise<Response>;

const ROUTES: Record<string, Partial<Record<string, Handler>>> = {
  "/api/spotify/auth": { GET: handleAuth },
  "/api/spotify/callback": { GET: handleCallback },
  "/api/spotify/refresh": { POST: handleRefresh },
  "/api/spotify/now-playing": { GET: handleNowPlaying }
};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function toWebRequest(req: IncomingMessage): Promise<Request> {
  const host = req.headers.host ?? "127.0.0.1:5173";
  const url = `http://${host}${req.url ?? "/"}`;
  const method = req.method ?? "GET";
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) headers.set(key, value.join(", "));
  }
  const hasBody = method !== "GET" && method !== "HEAD";
  if (!hasBody) return new Request(url, { method, headers });
  return new Request(url, { method, headers, body: await readBody(req) });
}

async function send(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    if (key === "transfer-encoding") return;
    res.setHeader(key, value);
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  res.end(bytes);
}

async function handleNodeRequest(req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void): Promise<void> {
  const path = (req.url ?? "").split("?")[0] ?? "";
  const route = ROUTES[path];
  if (!route) {
    next();
    return;
  }
  const method = req.method ?? "GET";
  const handler = route[method];
  if (!handler) {
    res.statusCode = 405;
    res.setHeader("allow", Object.keys(route).join(", "));
    res.end(JSON.stringify({ error: "method_not_allowed" }));
    return;
  }
  try {
    const response = await handler(await toWebRequest(req));
    await send(res, response);
  } catch (error) {
    console.error("spotify dev api failed", error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: "internal_error" }));
    }
  }
}

/** Serves /api/spotify/* from the Vite dev server so the OAuth callback can be 127.0.0.1:5173. */
export function spotifyDevApiPlugin(): Plugin {
  return {
    name: "spotify-dev-api",
    configureServer(server) {
      if (!process.env.SPOTIFY_CLIENT_ID || !process.env.SPOTIFY_CLIENT_SECRET) {
        server.config.logger.warn("Spotify login needs SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET (see .env.example).");
      }
      server.config.logger.info(`Spotify redirect URI for this dev server: ${process.env.SPOTIFY_REDIRECT_URI?.trim() || LOCAL_REDIRECT_URI}`);
      server.middlewares.use((req, res, next) => {
        void handleNodeRequest(req, res, next);
      });
    }
  };
}
