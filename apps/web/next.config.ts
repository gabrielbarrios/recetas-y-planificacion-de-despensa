import path from 'node:path';
import type { NextConfig } from 'next';

// Static export (ARCHITECTURE D-01): no server at runtime. The same `out/`
// folder is deployed as the web app and packaged by Capacitor.
const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  reactStrictMode: true,
  images: { unoptimized: true },
  turbopack: { root: path.join(__dirname, '..', '..') },
};

export default nextConfig;
