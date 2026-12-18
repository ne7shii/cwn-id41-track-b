/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ['pg', 'sharp'],
  experimental: { cpus: 2 }
};

export default nextConfig;
