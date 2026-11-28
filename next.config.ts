import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // firebase-admin ships dual CJS/ESM exports per subpath. Next.js server
  // functions run on a CommonJS Node runtime, so firebase-admin must be
  // externalized (not bundled) so Node's native require() resolves the CJS
  // entry (./lib/*/index.js) instead of the ESM entry, which would throw
  // ERR_REQUIRE_ESM in production (affects /api/profile and /api/ai/assistant).
  serverExternalPackages: ["firebase-admin"],
  cacheComponents: true,
  partialPrefetching: true,
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
      },
      {
        protocol: "https",
        hostname: "d2ol7oe51mr4n9.cloudfront.net",
      },
    ],
  },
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
