import { defineConfig } from "vitest/config";

// Node 25+ ships its own (unconfigured) `localStorage` global that shadows the
// jsdom one, which made every test fail. Older Node rejects the flag.
const nodeMajor = Number(process.versions.node.split(".")[0]);
const execArgv = nodeMajor >= 25 ? ["--no-experimental-webstorage"] : [];

export default defineConfig({
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: "./tests/setup.ts",
    css: true,
    poolOptions: { forks: { execArgv } },
    exclude: ["tests/e2e/**", "node_modules/**", "dist/**"],
    env: {
      VITE_SUPABASE_URL: "",
      VITE_SUPABASE_PUBLISHABLE_KEY: "",
      VITE_SUPABASE_ANON_KEY: ""
    }
  }
});
