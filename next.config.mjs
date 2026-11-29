/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    domains: [],
  },

  // nodemailer resolves parts of itself with computed require() paths, which
  // webpack cannot follow. Bundling it works until it doesn't, and when it
  // breaks it breaks at build time with an error that names a page rather than
  // the package. Leaving it external means it is required from node_modules at
  // runtime, the way it expects.
  experimental: {
    serverComponentsExternalPackages: ['nodemailer'],
  },
};

export default nextConfig;
