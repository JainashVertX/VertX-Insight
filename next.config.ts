import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Deze pakketten draaien alleen op de server en hoeven niet gebundeld te worden.
  serverExternalPackages: ['mammoth', 'unpdf'],
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
