import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  compress: true,

  // shown on the test site only (src/lib/version.ts)
  env: {
    NEXT_PUBLIC_DEPLOY_ENV: process.env.VERCEL_ENV ?? "local",
    NEXT_PUBLIC_COMMIT: process.env.VERCEL_GIT_COMMIT_SHA ?? "",
    NEXT_PUBLIC_BUILT_AT: new Date().toISOString(),
  },

  turbopack: {
    root: __dirname,
  },

  images: {
    formats: ["image/avif", "image/webp"],
    minimumCacheTTL: 86400,
  },

  // Keep @anthropic-ai/sdk server-side only — never in client bundle
  serverExternalPackages: ["@anthropic-ai/sdk"],

  async redirects() {
    return [
      { source: "/:locale(fr|en)/accounts", destination: "/:locale/comptes", permanent: true },
      { source: "/:locale(fr|en)/accounts/:path*", destination: "/:locale/comptes/:path*", permanent: true },
    ]
  },

  async headers() {
    return [
      {
        source: "/_next/static/(.*)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      {
        source: "/(.*)\\.(svg|png|jpg|jpeg|webp|avif|ico|woff2|woff)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" },
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
