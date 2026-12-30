import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    dedupe: ["lexical"],
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    css: { include: [/motion-tokens\.css/] },
    setupFiles: ["./vitest.setup.ts"],
  },
});
