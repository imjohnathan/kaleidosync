/**
 * `@wearesage/vue`'s `useEchoNest` imports `SpotifyAnalysis` from a module
 * that is not shipped in the published package. The import is a value import,
 * so Vite cannot erase it. This shim only exists to make that import resolve.
 * The visualizer reads the fields structurally; it does not construct this type.
 */
export interface SpotifyAnalysis {
  isPlaying: boolean;
  track: {
    timestamp: number;
    progress_ms?: number;
    item: {
      duration_ms: number;
      id?: string;
      name?: string;
    };
  };
  audioAnalysis: {
    segments: Array<{
      start: number;
      duration: number;
      loudness_start: number;
      loudness_max: number;
      loudness_max_time: number;
    }>;
    beats: Array<{
      start: number;
      duration: number;
    }>;
  };
}

export const SpotifyAnalysis = {};
