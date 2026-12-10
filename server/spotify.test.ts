import assert from "node:assert/strict";
import test from "node:test";
import {
  PRODUCTION_REDIRECT_URI,
  LOCAL_REDIRECT_URI,
  SPOTIFY_SCOPES,
  getRedirectUri,
  isAllowedReturnUrl,
  signState,
  readState,
  syntheticAnalysis,
  toNowPlayingBody,
  handleAuth,
  handleCallback,
  handleNowPlaying,
  handleRefresh
} from "./spotify.ts";

const SECRET = "test-secret";
const CLIENT = "test-client";

function withSpotifyEnv(fn: () => Promise<void>): Promise<void> {
  const prev = {
    id: process.env.SPOTIFY_CLIENT_ID,
    secret: process.env.SPOTIFY_CLIENT_SECRET,
    redirect: process.env.SPOTIFY_REDIRECT_URI,
    vercel: process.env.VERCEL
  };
  process.env.SPOTIFY_CLIENT_ID = CLIENT;
  process.env.SPOTIFY_CLIENT_SECRET = SECRET;
  delete process.env.SPOTIFY_REDIRECT_URI;
  return fn().finally(() => {
    restore("SPOTIFY_CLIENT_ID", prev.id);
    restore("SPOTIFY_CLIENT_SECRET", prev.secret);
    restore("SPOTIFY_REDIRECT_URI", prev.redirect);
    restore("VERCEL", prev.vercel);
  });
}

function restore(key: "SPOTIFY_CLIENT_ID" | "SPOTIFY_CLIENT_SECRET" | "SPOTIFY_REDIRECT_URI" | "VERCEL", value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

test("redirect URI defaults", () => {
  delete process.env.SPOTIFY_REDIRECT_URI;
  const local = new Request("http://127.0.0.1:5173/api/spotify/auth?returnUrl=http://127.0.0.1:5173/visualizer");
  assert.equal(getRedirectUri(local), LOCAL_REDIRECT_URI);
  process.env.VERCEL = "1";
  const prod = new Request("https://kaleidosync-zeta.vercel.app/api/spotify/auth");
  assert.equal(getRedirectUri(prod), PRODUCTION_REDIRECT_URI);
  process.env.SPOTIFY_REDIRECT_URI = "https://example.com/api/spotify/callback";
  assert.equal(getRedirectUri(prod), "https://example.com/api/spotify/callback");
  delete process.env.SPOTIFY_REDIRECT_URI;
  delete process.env.VERCEL;
});

test("return URL allowlist rejects off-site redirects", () => {
  const request = new Request("https://kaleidosync-zeta.vercel.app/api/spotify/auth");
  assert.equal(isAllowedReturnUrl("https://kaleidosync-zeta.vercel.app/visualizer", request), true);
  assert.equal(isAllowedReturnUrl("http://127.0.0.1:5173/visualizer", request), true);
  assert.equal(isAllowedReturnUrl("https://evil.example/steal", request), false);
  assert.equal(isAllowedReturnUrl("http://kaleidosync-zeta.vercel.app/visualizer", request), false);
  assert.equal(isAllowedReturnUrl("javascript:alert(1)", request), false);
});

test("state round-trip and tamper rejection", () => {
  const signed = signState({ returnUrl: "http://127.0.0.1:5173/visualizer", exp: Date.now() + 60_000 }, SECRET);
  const read = readState(signed, SECRET);
  assert.equal(read?.returnUrl, "http://127.0.0.1:5173/visualizer");
  assert.equal(readState(signed, "other-secret"), null);
  assert.equal(readState(`${signed}x`, SECRET), null);
  const expired = signState({ returnUrl: "http://127.0.0.1:5173/visualizer", exp: Date.now() - 1 }, SECRET);
  assert.equal(readState(expired, SECRET), null);
});

test("auth redirect uses the callback path and the scopes this app calls", async () => {
  await withSpotifyEnv(async () => {
    const returnUrl = "http://127.0.0.1:5173/visualizer";
    const response = await handleAuth(new Request(`http://127.0.0.1:5173/api/spotify/auth?returnUrl=${encodeURIComponent(returnUrl)}`));
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get("location") ?? "");
    assert.equal(location.origin, "https://accounts.spotify.com");
    assert.equal(location.pathname, "/authorize");
    assert.equal(location.searchParams.get("redirect_uri"), LOCAL_REDIRECT_URI);
    assert.equal(location.searchParams.get("client_id"), CLIENT);
    assert.deepEqual(location.searchParams.get("scope")?.split(" "), [...SPOTIFY_SCOPES]);
    assert.equal(location.searchParams.get("response_type"), "code");
    const state = readState(location.searchParams.get("state") ?? "", SECRET);
    assert.equal(state?.returnUrl, returnUrl);
  });
});

test("callback stores tokens on the return URL the frontend already reads", async () => {
  await withSpotifyEnv(async () => {
    const returnUrl = "https://kaleidosync-zeta.vercel.app/visualizer";
    const state = signState({ returnUrl, exp: Date.now() + 60_000 }, SECRET);
    const original = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600 }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    try {
      const response = await handleCallback(
        new Request(`https://kaleidosync-zeta.vercel.app/api/spotify/callback?code=abc&state=${encodeURIComponent(state)}`)
      );
      assert.equal(response.status, 302);
      const dest = new URL(response.headers.get("location") ?? "");
      assert.equal(dest.origin + dest.pathname, returnUrl);
      assert.equal(dest.searchParams.get("spotify"), "connected");
      assert.equal(dest.searchParams.get("spotify_access_token"), "access-1");
      assert.equal(dest.searchParams.get("spotify_refresh_token"), "refresh-1");
    } finally {
      globalThis.fetch = original;
    }
  });
});

test("refresh returns access_token and now-playing degrades when analysis is forbidden", async () => {
  await withSpotifyEnv(async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("/api/token")) {
        return new Response(JSON.stringify({ access_token: "next-access", expires_in: 3600 }), { status: 200 });
      }
      if (url.includes("/currently-playing")) {
        return new Response(
          JSON.stringify({
            is_playing: true,
            progress_ms: 1500,
            currently_playing_type: "track",
            item: { id: "track1", name: "Song", duration_ms: 180000, artists: [{ name: "Artist" }] }
          }),
          { status: 200 }
        );
      }
      if (url.includes("/audio-analysis/")) return new Response(JSON.stringify({ error: { status: 403 } }), { status: 403 });
      if (url.includes("/audio-features")) throw new Error("audio-features should not be called");
      throw new Error(`unexpected fetch ${url}`);
    };
    try {
      const refreshed = await handleRefresh(
        new Request("https://kaleidosync-zeta.vercel.app/api/spotify/refresh", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ refreshToken: "refresh-1" })
        })
      );
      assert.equal(refreshed.status, 200);
      const refreshBody = (await refreshed.json()) as { access_token: string };
      assert.equal(refreshBody.access_token, "next-access");

      const playing = await handleNowPlaying(
        new Request("https://kaleidosync-zeta.vercel.app/api/spotify/now-playing", {
          headers: { authorization: "Bearer access-1" }
        })
      );
      assert.equal(playing.status, 200);
      const body = (await playing.json()) as {
        isPlaying: boolean;
        analysisSource: string;
        audioFeatures: null;
        track: { timestamp: number; item: { duration_ms: number } };
        audioAnalysis: { segments: unknown[]; beats: unknown[] };
      };
      assert.equal(body.isPlaying, true);
      assert.equal(body.analysisSource, "synthetic");
      assert.equal(body.audioFeatures, null);
      assert.equal(body.track.item.duration_ms, 180000);
      assert.ok(body.track.timestamp <= Date.now() - 1500);
      assert.ok(body.audioAnalysis.segments.length > 0);
      assert.ok(body.audioAnalysis.beats.length > 0);
      for (const group of [body.audioAnalysis.segments, body.audioAnalysis.beats]) {
        assert.equal(typeof (group[0] as { start: number }).start, "number");
      }
    } finally {
      globalThis.fetch = original;
    }
  });
});

test("now-playing returns 204 and 401 the store already handles", async () => {
  const missing = await handleNowPlaying(new Request("https://kaleidosync-zeta.vercel.app/api/spotify/now-playing"));
  assert.equal(missing.status, 401);

  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 204 });
  try {
    const empty = await handleNowPlaying(
      new Request("https://kaleidosync-zeta.vercel.app/api/spotify/now-playing", {
        headers: { authorization: "Bearer access-1" }
      })
    );
    assert.equal(empty.status, 204);
  } finally {
    globalThis.fetch = original;
  }
});

test("synthetic grid stays bounded and has the loudness fields the visualizer reads", () => {
  const analysis = syntheticAnalysis(10_000);
  assert.ok(analysis.segments.length >= 2);
  assert.equal(analysis.segments.length, analysis.beats.length);
  const last = analysis.segments[analysis.segments.length - 1];
  assert.ok(last);
  assert.ok(last.start + last.duration <= 10.01);
  assert.equal(typeof last.loudness_max_time, "number");
  const long = syntheticAnalysis(5 * 60 * 60 * 1000);
  const end = long.beats[long.beats.length - 1];
  assert.ok(end);
  assert.ok(end.start < 60 * 60);
});

test("playback timestamp is the track start, which useEchoNest subtracts from now", () => {
  const now = 1_700_000_000_000;
  const body = toNowPlayingBody(
    { is_playing: true, progress_ms: 2500 },
    { id: "track1", duration_ms: 1000 },
    { analysisSource: "synthetic", audioAnalysis: syntheticAnalysis(1000) },
    now
  );
  assert.equal(body.track.timestamp, now - 2500);
  assert.equal(now - body.track.timestamp, 2500);
});
