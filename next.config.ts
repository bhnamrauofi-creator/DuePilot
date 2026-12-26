import type { NextConfig } from "next";

const devOrigins = process.env.ALLOWED_DEV_ORIGINS?.split(",")
  .map((value) => value.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // Only used by `next dev`. Production has no dev-server resources.
  allowedDevOrigins: devOrigins && devOrigins.length > 0 ? devOrigins : undefined,
  async headers() {
    const productionHeaders =
      process.env.NODE_ENV === "production"
        ? [
            {
              key: "Content-Security-Policy",
              value:
                "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
            },
            { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          ]
        : [];
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          ...productionHeaders,
        ],
      },
    ];
  },
};

export default nextConfig;
