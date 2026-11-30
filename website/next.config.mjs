import { createMDX } from 'fumadocs-mdx/next';

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  // Static export: the site is served from GitHub Pages next to the Helm repo index.
  output: 'export',
  // Clean URLs without trailing slashes, matching the VitePress site (cleanUrls).
  trailingSlash: false,
  // No image server on GitHub Pages; images are served as-is.
  images: { unoptimized: true },
  reactStrictMode: true,
};

export default withMDX(config);
