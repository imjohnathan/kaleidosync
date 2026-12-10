const STORAGE_KEY = "kaleidosync:spotify-connected";

/**
 * The Spotify store copies tokens out of the query string and then wipes it
 * during setup, before the visualizer's mounted hook can see `spotify=connected`.
 * Remember the flag first, at module init, which runs before the app mounts.
 */
function rememberConnectedFlag(): void {
  if (typeof window === "undefined") return;
  if (new URLSearchParams(window.location.search).get("spotify") === "connected") {
    sessionStorage.setItem(STORAGE_KEY, "1");
  }
}

rememberConnectedFlag();

export function consumeSpotifyConnected(): boolean {
  if (typeof window === "undefined") return false;
  const inUrl = new URLSearchParams(window.location.search).get("spotify") === "connected";
  const stored = sessionStorage.getItem(STORAGE_KEY) === "1";
  if (!inUrl && !stored) return false;
  sessionStorage.removeItem(STORAGE_KEY);
  return true;
}
