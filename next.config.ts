import type { NextConfig } from "next";

// Every page shows live call data, so nothing here should be cached.
const nextConfig: NextConfig = { cacheComponents: false };

export default nextConfig;
