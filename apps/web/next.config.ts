import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@restaurant-os/i18n",
    "@restaurant-os/offline",
    "@restaurant-os/types",
    "@restaurant-os/utils",
  ],
};

export default nextConfig;
