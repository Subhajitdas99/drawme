import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["backend/tests/**/*.test.js"],
    environment: "node",
    globals: true,
    setupFiles: [],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
