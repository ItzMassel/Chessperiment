const createNextIntlPlugin = require("next-intl/plugin");

const nextConfig = {
  serverExternalPackages: [
    'firebase-admin',
    'jsdom',
    'blockly',
  ],
  experimental: {
    serverActions: {
      // Raised from the 1MB default for avatar/marketplace-thumbnail uploads
      // (see app/actions/storage.ts), capped server-side at 5MB per file.
      bodySizeLimit: '6mb',
    },
  },
  // Redirects: www → non-www
  trailingSlash: false,
  compress: true,
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
        pathname: "/**",
      },
    ],
  },
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [
          {
            type: "host",
            value: "www.chessperiment.app",
          },
        ],
        destination: "https://chessperiment.app/:path*",
        permanent: true,
      },
      {
        source: "/:locale/editor/board/:path*",
        destination: "/:locale/editor",
        permanent: true,
      },
      {
        source: "/:locale/editor/piece/:path*",
        destination: "/:locale/editor",
        permanent: true,
      },
      {
        source: "/editor/board/:path*",
        destination: "/editor",
        permanent: true,
      },
      {
        source: "/editor/piece/:path*",
        destination: "/editor",
        permanent: true,
      },
    ];
  },

  // HSTS Header erzwingen
  async headers() {
    return [
      {
        // Conservative security headers for every route. No iframe/embed use exists in the
        // app (og-image is a plain image route), so same-origin framing only is safe.
        // No CSP on purpose: inline scripts (next-intl/theme), BotID, Vercel analytics,
        // Blockly and the Stockfish wasm worker would need an extensive, easy-to-break allowlist.
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
      {
        source: "/((?!api).*)",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          // No Access-Control-Allow-* here on purpose: pages, static assets and fonts are only
          // used same-origin (the www host redirects to the apex; the realtime server and the
          // Stockfish worker don't load assets from this origin), and "*" on page routes only
          // widens what other sites can read. Add a narrow rule below if a cross-origin use appears.
        ],
      },
      {
        source: "/api/:path*",
        headers: [
          {
            key: "Access-Control-Allow-Origin",
            value: "https://chessperiment.app",
          },
          {
            key: "Access-Control-Allow-Methods",
            value: "GET, POST, DELETE, OPTIONS",
          },
          {
            key: "Access-Control-Allow-Headers",
            value: "Content-Type, Authorization",
          },
          {
            key: "Access-Control-Allow-Credentials",
            value: "true",
          },
        ],
      },
    ];
  },
};

const withNextIntl = createNextIntlPlugin();
const { withBotId } = require("botid/next/config");

module.exports = withBotId(withNextIntl(nextConfig));
