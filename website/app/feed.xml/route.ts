import { getPosts } from '@/lib/blog';
import { appName, siteUrl } from '@/lib/shared';

// Same URL as the VitePress site, so existing subscribers keep receiving posts.
export const revalidate = false;

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function GET() {
  const items = getPosts()
    .map(
      (p) => `    <item>
      <title>${esc(p.title)}</title>
      <link>${siteUrl}${p.url}</link>
      <guid isPermaLink="true">${siteUrl}${p.url}</guid>
      <pubDate>${p.date.toUTCString()}</pubDate>
      <dc:creator>${esc(p.author)}</dc:creator>
      <description>${esc(p.description ?? '')}</description>
    </item>`,
    )
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>${appName} Blog</title>
    <link>${siteUrl}/blog</link>
    <description>Tutorials, design notes and release write-ups from the Lynq project.</description>
    <language>en</language>
    <atom:link href="${siteUrl}/feed.xml" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>
`;
  return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
}
