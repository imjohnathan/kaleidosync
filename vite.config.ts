import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { createSageConfig } from "@wearesage/vue/vite";
import { config } from "dotenv";
import { spotifyDevApiPlugin } from "./server/dev-api-plugin";

config();

const root = path.dirname(fileURLToPath(import.meta.url));

/** The published package still calls the author's machine. Same-origin /api replaces it. */
const LEGACY_API_ORIGINS = new Set(["http://localhost:2223", "http://127.0.0.1:2223"]);

function resolveApiBase(): string {
  const raw = (process.env.VITE_API ?? "").trim().replace(/\/$/, "");
  if (!raw || LEGACY_API_ORIGINS.has(raw)) return "";
  return raw;
}

function spotifyAnalysisShim(): Plugin {
  const shim = path.resolve(root, "src/shims/spotify-analysis.ts");
  return {
    name: "spotify-analysis-shim",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer) return null;
      const file = (importer.split("?")[0] ?? "").replace(/\\/g, "/");
      const fromEchoNest = file.endsWith("/composables/audio/useEchoNest.ts");
      if (fromEchoNest && (source === "../../api/spotify" || source.endsWith("/api/spotify"))) return shim;
      return null;
    }
  };
}

export default defineConfig(async () => {
  const baseConfig = await createSageConfig({
    router: true
  });
  const apiBase = resolveApiBase();

  return {
    ...baseConfig,
    define: {
      ...baseConfig.define,
      "import.meta.env.VITE_API": JSON.stringify(apiBase)
    },
    plugins: [spotifyAnalysisShim(), ...(Array.isArray(baseConfig.plugins) ? baseConfig.plugins : []), spotifyDevApiPlugin()],
    server: {
      ...baseConfig.server,
      host: true,
      port: 5173,
      strictPort: true
    },
    optimizeDeps: {
      ...baseConfig.optimizeDeps,
      include: [...(baseConfig.optimizeDeps?.include || []), "dayjs", "dayjs/locale/en", "dayjs/esm/locale/en"]
    }
  };
});
