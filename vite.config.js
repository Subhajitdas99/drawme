
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss()
  ],
  server: {
    proxy: {
      "/api/ai": {
        target: "http://localhost:3001",
        changeOrigin: true,
      },
      "/api/auth": {
        target: "http://localhost:3001",
        changeOrigin: true,
      },
      "/api/credits": {
        target: "http://localhost:3001",
        changeOrigin: true,
      },
    },
  },
});

