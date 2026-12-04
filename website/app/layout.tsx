import { Inter, JetBrains_Mono } from 'next/font/google';
import type { Metadata, Viewport } from 'next';
import { Provider } from '@/components/provider';
import { HOME_CARD, shareMetadata } from '@/lib/og-metadata';
import { appName, definition, siteUrl, tagline } from '@/lib/shared';
import './global.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
const jetbrains = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains' });

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: `${appName} — ${tagline}`, template: `%s | ${appName}` },
  description: definition,
  icons: {
    icon: [
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
  manifest: '/site.webmanifest',
  // Same path as the VitePress site so existing subscribers keep working.
  alternates: { types: { 'application/rss+xml': [{ url: '/feed.xml', title: 'Lynq Blog' }] } },
  robots: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 },
  ...shareMetadata({ path: HOME_CARD.path, title: HOME_CARD.title }),
  other: { 'google-site-verification': 'g7LPr3Wcm6hCm-Lm8iP5KVl11KvPv6Chxpjh3oNKHPw' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fafafa' },
    { media: '(prefers-color-scheme: dark)', color: '#0a0b0d' },
  ],
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrains.variable}`} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col font-sans">
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
