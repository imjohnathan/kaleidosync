import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Spotify Web API helpers for the Kaleidosync visualizer.
 *
 * The frontend (`@wearesage/vue` spotify store) calls:
 *   GET  /api/spotify/auth?returnUrl=...     navigates the browser here
 *   GET  /api/spotify/callback               Spotify redirects here
 *   POST /api/spotify/refresh                { refreshToken } -> { access_token }
 *   GET  /api/spotify/now-playing            Authorization: Bearer <access>
 *
 * Tokens are handed back on `returnUrl` as `spotify_access_token` and
 * `spotify_refresh_token` query params, which that store copies into
 * localStorage. `spotify=connected` tells the visualizer page to select
 * the Spotify source.
 *
 * Authorization Code (confidential client). PKCE is for public clients
 * that cannot hold a client secret; this server holds SPOTIFY_CLIENT_SECRET
 * and exchanges the code itself.
 */

export const PRODUCTION_REDIRECT_URI = "https://kaleidosync-zeta.vercel.app/api/spotify/callback";
export const LOCAL_REDIRECT_URI = "http://127.0.0.1:5173/api/spotify/callback";

/**
 * Scopes this build actually calls.
 * - user-read-currently-playing: GET /me/player/currently-playing
 * - user-read-playback-state: play/pause flag, progress, and the player payload
 *
 * Not requested, because this frontend does not call them:
 * streaming and user-modify-playback-state (Web Playback SDK is not wired),
 * user-read-email and user-read-private (no Spotify profile request).
 */
export const SPOTIFY_SCOPES = ["user-read-currently-playing", "user-read-playback-state"] as const;

const STATE_TTL_MS = 10 * 60 * 1000;
const SYNTHETIC_BPM = 120;
const MAX_ANALYSIS_SECONDS = 60 * 60;

const ALLOWED_RETURN_ORIGINS = new Set([
  "https://kaleidosync-zeta.vercel.app",
  "http://127.0.0.1:5173",
  // Spotify rejects `localhost` as a Redirect URI, but a user who opened the
  // site that way can still land back here after the 127.0.0.1 callback.
  "http://localhost:5173"
]);

export interface StatePayload {
  returnUrl: string;
  exp: number;
}

export interface AudioInterval {
  start: number;
  duration: number;
  confidence: number;
}

export interface AudioSegment extends AudioInterval {
  loudness_start: number;
  loudness_max: number;
  loudness_max_time: number;
  loudness_end: number;
}

export interface AudioAnalysis {
  bars: AudioInterval[];
  beats: AudioInterval[];
  sections: AudioInterval[];
  segments: AudioSegment[];
  tatums: AudioInterval[];
}

export type AnalysisSource = "spotify" | "synthetic";

export interface NowPlayingBody {
  isPlaying: boolean;
  progress_ms: number;
  timestamp: number;
  track: {
    /** Estimated track start in epoch ms. The client does `Date.now() - timestamp`. */
    timestamp: number;
    item: Record<string, unknown>;
    progress_ms: number;
  };
  audioAnalysis: AudioAnalysis;
  /** Nov 2024 Web API removal. Always null; the visualizer does not read this. */
  audioFeatures: null;
  analysisSource: AnalysisSource;
}

interface SpotifyConfig {
  clientId: string;
  clientSecret: string;
}

interface CurrentlyPlaying {
  is_playing?: boolean;
  progress_ms?: number | null;
  currently_playing_type?: string;
  item?: Record<string, unknown> | null;
}

function noStoreJson(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store" }
  });
}

function text(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}

export function getRedirectUri(request?: Request): string {
  const configured = process.env.SPOTIFY_REDIRECT_URI?.trim();
  if (configured) return configured;
  if (request) {
    try {
      const host = new URL(request.url).hostname;
      if (host === "127.0.0.1" || host === "localhost") return LOCAL_REDIRECT_URI;
    } catch {
      // Fall through to the deployment default.
    }
  }
  if (process.env.VERCEL || process.env.NODE_ENV === "production") return PRODUCTION_REDIRECT_URI;
  return LOCAL_REDIRECT_URI;
}

function readConfig(): SpotifyConfig | Response {
  const clientId = process.env.SPOTIFY_CLIENT_ID?.trim();
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return text("Spotify login is not configured. Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET.", 500);
  }
  return { clientId, clientSecret };
}

function isConfig(value: SpotifyConfig | Response): value is SpotifyConfig {
  return !(value instanceof Response);
}

export function isAllowedReturnUrl(returnUrl: string, request?: Request): boolean {
  let url: URL;
  try {
    url = new URL(returnUrl);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.protocol === "http:" && url.hostname !== "127.0.0.1" && url.hostname !== "localhost") return false;
  if (ALLOWED_RETURN_ORIGINS.has(url.origin)) return true;
  if (!request) return false;
  try {
    return url.origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export function signState(payload: StatePayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function readState(state: string, secret: string): StatePayload | null {
  const dot = state.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = state.slice(0, dot);
  const sig = state.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const got = Buffer.from(sig);
  const want = Buffer.from(expected);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as { returnUrl?: unknown; exp?: unknown };
    if (typeof record.returnUrl !== "string" || typeof record.exp !== "number") return null;
    if (record.exp < Date.now()) return null;
    return { returnUrl: record.returnUrl, exp: record.exp };
  } catch {
    return null;
  }
}

function redirectToReturn(returnUrl: string, params: Record<string, string>): Response {
  const dest = new URL(returnUrl);
  for (const [key, value] of Object.entries(params)) dest.searchParams.set(key, value);
  return new Response(null, {
    status: 302,
    headers: {
      location: dest.toString(),
      "cache-control": "no-store"
    }
  });
}

export function syntheticAnalysis(durationMs: number): AudioAnalysis {
  const durationSec = Math.min(Math.max((durationMs > 0 ? durationMs : 180_000) / 1000, 0.5), MAX_ANALYSIS_SECONDS);
  const beatDur = 60 / SYNTHETIC_BPM;
  const beats: AudioInterval[] = [];
  const segments: AudioSegment[] = [];
  for (let start = 0, i = 0; start < durationSec - 0.001; start += beatDur, i += 1) {
    const duration = Math.min(beatDur, durationSec - start);
    const accent = i % 4 === 0;
    beats.push({ start, duration, confidence: 0.4 });
    segments.push({
      start,
      duration,
      confidence: 0.4,
      loudness_start: accent ? -18 : -24,
      loudness_max: accent ? -6 : -14,
      loudness_max_time: Math.min(duration * 0.2, 0.08),
      loudness_end: -22
    });
  }
  return { bars: [], beats, sections: [], segments, tatums: beats };
}

function basicAuthHeader(config: SpotifyConfig): string {
  return `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`, "utf8").toString("base64")}`;
}

async function spotifyToken(config: SpotifyConfig, body: URLSearchParams): Promise<Response> {
  return fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      authorization: basicAuthHeader(config),
      "content-type": "application/x-www-form-urlencoded"
    },
    body
  });
}

export async function handleAuth(request: Request): Promise<Response> {
  const config = readConfig();
  if (!isConfig(config)) return config;

  const returnUrl = new URL(request.url).searchParams.get("returnUrl") ?? "";
  if (!isAllowedReturnUrl(returnUrl, request)) {
    return text("Invalid returnUrl. Start Spotify login from this site.", 400);
  }

  const state = signState({ returnUrl, exp: Date.now() + STATE_TTL_MS }, config.clientSecret);
  const redirectUri = getRedirectUri(request);
  const params = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: redirectUri,
    scope: SPOTIFY_SCOPES.join(" "),
    state
  });
  return new Response(null, {
    status: 302,
    headers: {
      location: `https://accounts.spotify.com/authorize?${params.toString()}`,
      "cache-control": "no-store"
    }
  });
}

export async function handleCallback(request: Request): Promise<Response> {
  const config = readConfig();
  if (!isConfig(config)) return config;

  const url = new URL(request.url);
  const state = readState(url.searchParams.get("state") ?? "", config.clientSecret);
  if (!state || !isAllowedReturnUrl(state.returnUrl, request)) {
    return text("Spotify login expired or the return URL was rejected. Try again from the visualizer.", 400);
  }

  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    console.error("spotify authorize rejected", oauthError);
    return redirectToReturn(state.returnUrl, { spotify_error: oauthError });
  }

  const code = url.searchParams.get("code");
  if (!code) return redirectToReturn(state.returnUrl, { spotify_error: "missing_code" });

  const tokenRes = await spotifyToken(
    config,
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: getRedirectUri(request)
    })
  );
  const tokenJson: unknown = await tokenRes.json().catch(() => null);
  if (!tokenRes.ok || !tokenJson || typeof tokenJson !== "object") {
    const description =
      tokenJson && typeof tokenJson === "object" && "error_description" in tokenJson
        ? String((tokenJson as { error_description?: unknown }).error_description ?? "")
        : "";
    console.error("spotify token exchange failed", tokenRes.status, description);
    return redirectToReturn(state.returnUrl, { spotify_error: "token_exchange_failed" });
  }

  const access = (tokenJson as { access_token?: unknown }).access_token;
  const refresh = (tokenJson as { refresh_token?: unknown }).refresh_token;
  if (typeof access !== "string" || typeof refresh !== "string") {
    console.error("spotify token exchange missing tokens", tokenRes.status);
    return redirectToReturn(state.returnUrl, { spotify_error: "token_exchange_failed" });
  }

  return redirectToReturn(state.returnUrl, {
    spotify: "connected",
    spotify_access_token: access,
    spotify_refresh_token: refresh
  });
}

export async function handleRefresh(request: Request): Promise<Response> {
  const config = readConfig();
  if (!isConfig(config)) return noStoreJson({ error: "spotify_not_configured" }, 500);

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    payload = null;
  }
  const refreshToken =
    payload && typeof payload === "object" && "refreshToken" in payload
      ? (payload as { refreshToken?: unknown }).refreshToken
      : undefined;
  if (typeof refreshToken !== "string" || refreshToken.length === 0) {
    return noStoreJson({ error: "missing_refresh_token" }, 400);
  }

  const tokenRes = await spotifyToken(
    config,
    new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken
    })
  );
  const tokenJson: unknown = await tokenRes.json().catch(() => null);
  const access =
    tokenJson && typeof tokenJson === "object" ? (tokenJson as { access_token?: unknown }).access_token : undefined;
  if (!tokenRes.ok || typeof access !== "string") {
    console.error("spotify refresh failed", tokenRes.status);
    return noStoreJson({ error: "refresh_failed" }, tokenRes.status === 400 ? 401 : tokenRes.status);
  }

  const expiresIn =
    tokenJson && typeof tokenJson === "object" ? (tokenJson as { expires_in?: unknown }).expires_in : undefined;
  return noStoreJson({
    access_token: access,
    token_type: "Bearer",
    expires_in: typeof expiresIn === "number" ? expiresIn : undefined
  });
}

async function loadAnalysis(accessToken: string, trackId: string, durationMs: number): Promise<{
  audioAnalysis: AudioAnalysis;
  analysisSource: AnalysisSource;
}> {
  try {
    const res = await fetch(`https://api.spotify.com/v1/audio-analysis/${encodeURIComponent(trackId)}`, {
      headers: { authorization: `Bearer ${accessToken}` }
    });
    if (res.ok) {
      const raw: unknown = await res.json();
      const segments = raw && typeof raw === "object" ? (raw as { segments?: unknown }).segments : undefined;
      const beats = raw && typeof raw === "object" ? (raw as { beats?: unknown }).beats : undefined;
      if (Array.isArray(segments) && segments.length > 0 && Array.isArray(beats) && beats.length > 0) {
        const record = raw as {
          bars?: AudioInterval[];
          sections?: AudioInterval[];
          tatums?: AudioInterval[];
        };
        return {
          analysisSource: "spotify",
          audioAnalysis: {
            bars: Array.isArray(record.bars) ? record.bars : [],
            beats: beats as AudioInterval[],
            sections: Array.isArray(record.sections) ? record.sections : [],
            segments: segments as AudioSegment[],
            tatums: Array.isArray(record.tatums) ? record.tatums : []
          }
        };
      }
      console.error("spotify audio-analysis missing segments or beats");
    } else {
      // New Spotify apps receive 403 for audio-analysis (removed November 2024).
      console.error("spotify audio-analysis unavailable", res.status);
    }
  } catch (error) {
    console.error("spotify audio-analysis request failed", error);
  }
  return { analysisSource: "synthetic", audioAnalysis: syntheticAnalysis(durationMs) };
}

export function toNowPlayingBody(
  playing: CurrentlyPlaying,
  item: Record<string, unknown>,
  analysis: { audioAnalysis: AudioAnalysis; analysisSource: AnalysisSource },
  now = Date.now()
): NowPlayingBody {
  const progress = typeof playing.progress_ms === "number" && playing.progress_ms > 0 ? playing.progress_ms : 0;
  return {
    isPlaying: Boolean(playing.is_playing),
    progress_ms: progress,
    timestamp: now,
    track: {
      timestamp: now - progress,
      item,
      progress_ms: progress
    },
    audioAnalysis: analysis.audioAnalysis,
    audioFeatures: null,
    analysisSource: analysis.analysisSource
  };
}

export async function handleNowPlaying(request: Request): Promise<Response> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match?.[1]) return noStoreJson({ error: "missing_token" }, 401);
  const accessToken = match[1].trim();

  const playerRes = await fetch("https://api.spotify.com/v1/me/player/currently-playing", {
    headers: { authorization: `Bearer ${accessToken}` }
  });
  if (playerRes.status === 204 || playerRes.status === 202) return new Response(null, { status: 204 });
  if (playerRes.status === 401) return new Response(null, { status: 401 });
  if (!playerRes.ok) {
    console.error("spotify currently-playing failed", playerRes.status);
    return noStoreJson({ error: "spotify_player_error" }, playerRes.status);
  }

  const playing = (await playerRes.json()) as CurrentlyPlaying;
  const item = playing.item;
  const trackId = item && typeof item.id === "string" ? item.id : "";
  const durationMs = item && typeof item.duration_ms === "number" ? item.duration_ms : 0;
  if (!item || playing.currently_playing_type !== "track" || !trackId) {
    return new Response(null, { status: 204 });
  }

  const analysis = await loadAnalysis(accessToken, trackId, durationMs);
  return noStoreJson(toNowPlayingBody(playing, item, analysis));
}
