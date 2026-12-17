import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // En Docker (Windows/macOS) los cambios de archivos no generan eventos dentro del
  // contenedor: el compose define WATCHPACK_POLLING=true y Turbopack pasa a sondear.
  watchOptions:
    process.env.WATCHPACK_POLLING === "true" ? { pollIntervalMs: 1000 } : undefined,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
