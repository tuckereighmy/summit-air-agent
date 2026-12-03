import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page shows live call data, so nothing here should be cached.
  cacheComponents: false,
  turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } } },
};

export default nextConfig;
