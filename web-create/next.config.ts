import type { NextConfig } from "next";

/**
 * Firebase redirect sign-in on a custom domain: browsers that partition third-party storage
 * (Safari, Chrome with 3P-cookie phase-out) break signInWithRedirect when authDomain is
 * *.firebaseapp.com. Proxying /__/auth/* lets NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN be
 * create.anchorintentions.com itself. See README → "Auth domain".
 */
const firebaseProject = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    if (!firebaseProject) return [];
    return [
      {
        source: "/__/auth/:path*",
        destination: `https://${firebaseProject}.firebaseapp.com/__/auth/:path*`,
      },
      {
        source: "/__/firebase/:path*",
        destination: `https://${firebaseProject}.firebaseapp.com/__/firebase/:path*`,
      },
    ];
  },
};

export default nextConfig;
