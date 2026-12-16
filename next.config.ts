import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  output: "standalone",
  // Only the e2e suite sets this, to run a second `next dev` beside the first
  // (see playwright.config.ts): a dev server locks its build directory. Its
  // own tsconfig lists that directory's types, so tsconfig.json stays as is.
  ...(process.env.NEXT_DIST_DIR === ".next-e2e-strava"
    ? { distDir: ".next-e2e-strava", typescript: { tsconfigPath: "tsconfig.e2e.json" } }
    : {}),
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: !process.env.CI,
  widenClientFileUpload: true,
  telemetry: false,
});
