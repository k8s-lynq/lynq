import { ImageResponse } from 'next/og';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import tokens from '@/tokens/lynq.json';

const MAX_TITLE = 90;
const MAX_DESCRIPTION = 200;

/**
 * 1200×630 Open Graph card in the Lynq style, rendered at build time for every page.
 * A title or description that would not fit fails the build instead of being silently cut
 * (CONTENT.md: never truncate to make something fit).
 */
export async function lynqOgImage({ title, description, section }: {
  title: string; description?: string; section: string;
}) {
  if (title.length > MAX_TITLE) {
    throw new Error(`OG card: title is ${title.length} chars (max ${MAX_TITLE}): "${title}"`);
  }
  if (description && description.length > MAX_DESCRIPTION) {
    throw new Error(`OG card: description is ${description.length} chars (max ${MAX_DESCRIPTION}) for "${title}". Shorten the frontmatter description.`);
  }
  const t = tokens.themes.dark;
  const logo = await readFile(join(process.cwd(), 'public/logo-128.png'));
  const logoSrc = `data:image/png;base64,${logo.toString('base64')}`;

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
          background: t.background, color: t.foreground, padding: '64px 72px', fontFamily: 'sans-serif',
          backgroundImage: `radial-gradient(${t.border} 1.5px, transparent 1.5px)`, backgroundSize: '32px 32px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoSrc} width={56} height={56} alt="" />
          <span style={{ fontSize: 34, fontWeight: 700 }}>Lynq</span>
          <span style={{ fontSize: 26, color: t.foregroundMuted, marginLeft: 12 }}>{section}</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22, borderLeft: `8px solid ${tokens.brand.teal}`, paddingLeft: 32 }}>
          <div style={{ fontSize: title.length > 50 ? 56 : 68, fontWeight: 700, lineHeight: 1.1, letterSpacing: -1 }}>{title}</div>
          {description ? (
            <div style={{ fontSize: 28, color: t.foregroundMuted, lineHeight: 1.35 }}>{description}</div>
          ) : null}
        </div>
        <div style={{ display: 'flex', fontSize: 24, color: t.primary }}>lynq.sh · Infrastructure as Data</div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
