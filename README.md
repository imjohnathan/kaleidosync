# KALEIDOSYNC: music visualzation for the web

#### Try it out at [https://www.kaleidosync.com](https://www.kaleidosync.com)!

![](https://beta.kaleidosync.com/images/og.jpg)

## Deploy on Vercel

This fork serves the Vite build (`dist`) and Spotify login from same-origin `/api` on Vercel. `public/music` is deployed with the site; no `/music` proxy is required.

1. Create an app at [Spotify for Developers](https://developer.spotify.com/dashboard).
2. Add **both** Redirect URIs. Spotify rejects `localhost`, so local dev uses `127.0.0.1`:
   - Production: `https://kaleidosync-zeta.vercel.app/api/spotify/callback`
   - Local: `http://127.0.0.1:5173/api/spotify/callback`
3. In the Vercel project (`kaleidosync`), set:
   - `SPOTIFY_CLIENT_ID`
   - `SPOTIFY_CLIENT_SECRET`
   - `SPOTIFY_REDIRECT_URI` — optional. In production it defaults to `https://kaleidosync-zeta.vercel.app/api/spotify/callback`. Local `npm run dev` defaults to `http://127.0.0.1:5173/api/spotify/callback`.
4. Leave `VITE_API` empty (or unset) so the built frontend calls same-origin `/api`. Set it to an absolute origin only if the API lives on another host. The old `http://localhost:2223` value is ignored.
5. Deploy from git. `vercel.json` builds with `npm run build`, publishes `dist`, and rewrites SPA routes to `/index.html` without taking `/api/*` or real files.

Local login: copy `.env.example` to `.env.local`, fill in the Spotify credentials, run `npm run dev`, and open **`http://127.0.0.1:5173`** (not `localhost`).

The server uses the Authorization Code flow with the client secret. The browser is sent to `/api/spotify/auth`, Spotify redirects to `/api/spotify/callback`, and the callback returns `spotify_access_token` and `spotify_refresh_token` to the page that started login. Those are the query names `@wearesage/vue` already stores in `localStorage`.

Scopes requested, matching what this build calls:

- `user-read-currently-playing`
- `user-read-playback-state`

`streaming`, `user-modify-playback-state`, `user-read-email`, and `user-read-private` are not requested. This package does not start the Web Playback SDK or read the Spotify profile.

### Spotify audio analysis

Since November 2024, new Spotify apps cannot call Audio Analysis or Audio Features. The visualizer's Spotify mode was built on Audio Analysis (segments and beats). `GET /api/spotify/now-playing` still returns the playing track. When analysis is rejected, it fills a steady 120 BPM grid so the shaders keep a pulse and do not crash. That grid is not the track's real structure. Audio Features are not used.

In-browser realtime analysis still runs for the microphone and local files. Spotify mode does not play audio in the page, so there is no Spotify stream to analyse here. Wiring the Web Playback SDK would be separate work, and it only plays for Spotify Premium in supported browsers.

A Spotify app in development mode only accepts users you allowlist on the app. Playback on a user's own device is what this integration reads; it does not transfer or control playback.

Audius and the other `/api` helpers inside `@wearesage/vue` are not part of this server. With `VITE_API` empty, those calls hit this host and do not resolve. Spotify login does.

## Background

`The Echo Nest`, before their acquisition by Spotify, represented the comprehensive algorithmic analysis of music. Each song within Spotify's [track analysis API](https://developer.spotify.com/documentation/web-api/reference/tracks/get-audio-analysis/) has been meticulously pre-analyzed: broken up into individual beats, segments, tatums, bars, and sections. With some clever elbow grease, it's possible to leverage these values with enough granularity to create meaningful visual experiences.

Since then, moving beyond the Echo Nest: I've developed a suite of tooling for _realtime_ audio analysis, right in the browser: on **any** device.

## Changelog

#### Version 10.0

> this one's actually [kaleidosync.com](https://www.kaleidosync.com), y'all

- Introduces the infrastructure for a Web3-native, realtime creative coding platform – supporting Spotify, Audius, Radio Paradise, KEXP, and more. Working on / coming soon: ShaderToy interoperability, our first browser extension, realtime creative coding events, educational workshops, and more.

#### Version 6.2 - 9.9

_~ frustrated apple noises ~_

#### Version 6.1

- Introduces dev mode, allowing live-editing of shaders and the creation of editable uniforms.

#### Version 6.0

- Complete re-write.
- Sketches have been removed from the codebase and are now stored in a database.
- New architecture connects directly with my visualizer authoring tools, enabling the publishing of new visualizers with the push of a button.
- Leverages the Spotify Web Playback SDK ([when available](https://developer.spotify.com/documentation/web-playback-sdk/#supported-browsers)), and falls back to legacy polling in browsers that are unsupported.

#### Version 5.5

- Cleanup / bug fixes.
- There are now 8 visualizers to choose from.

#### Version 5.4

- Reduces the complexity of adding new visualizers.
- Reverts back to the traditional polling when running the dev server.
- Surfaces a control interface for WebGL scenes.

#### Version 5.3

- There are now 7 visualizers to choose from.

#### Version 5.2

- Refactor / rate limit debugging.

#### Version 5.1

- There are now 6 visualizers to choose from.

#### Version 5.0

- Major refactor.
- There are now 5 visualizers to choose from.
- Includes an interface for rendering fragment shaders.

#### Version 4.0

- Project backbone has been abstracted away into its own library, [spotify-viz](https://github.com/zachwinter/spotify-viz).
- Adoped [@vue/cli](https://cli.vuejs.org) for the UI layer.
- There are now 4 visualizers to choose from.
- User settings now persist when revisiting the site.
- More graceful error handling and authentication flow.
- This project now fully represents what's hosted on [www.kaleidosync.com](https://www.kaleidosync.com), instead of the bare-bones implementation that it was before.

#### Version 3.0

- Complete refactor with no front end dependencies.
- Transitioned to webpack from gulp.
- Reactive data store using ES6 Proxies, semi-inspired by Vuex.
- (Hopefully) less spaghetti and more comments.

#### Version 2.0

- Re-implemented with `requestAnimationFrame()`
- Now mobile-friendly, even on older devices.
- Improved tweening.
- Adjusts itself on window resize.
- More accurate syncing with Spotify, including automatic self-correction.

#### Version 1.0

- Holy shit, it's working... kind of.

#### Version 0.1

- [( leaving this here )](https://codepen.io/anon/pen/RgZMPN)
