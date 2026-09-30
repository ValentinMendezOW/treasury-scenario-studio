import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3", "mammoth", "unpdf"],
  poweredByHeader: false,
  devIndicators: false,
};

export default nextConfig;
