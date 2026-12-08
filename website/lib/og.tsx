import { ImageResponse } from 'next/og';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OG_SIZE } from '@/lib/og-metadata';
import tokens from '@/tokens/lynq.json';

const MAX_TITLE = 90;
const MAX_DESCRIPTION = 200;
const t = tokens.themes.dark;
const teal = tokens.brand.tealBright;
const blue = '#8bb5f5';

async function readMark(file: string, type: 'png' | 'svg') {
  let bytes = await readFile(join(process.cwd(), 'public', file));
  if (file === 'mysql-icon.svg') {
    // Keep the mark's silhouette and lift its contrast on the charcoal tile.
    bytes = Buffer.from(bytes.toString().replaceAll('#00618A', teal));
  } else if (type === 'svg') {
    // The card is always dark: apply the mark's own dark-scheme rules unconditionally.
    const svg = bytes.toString();
    const dark = svg.replace(/@media \(prefers-color-scheme: dark\) \{\s*((?:[^{}]*\{[^{}]*\})*)\s*\}/g, '$1');
    if (dark.includes('prefers-color-scheme')) {
      throw new Error(`OG card: could not apply the dark-scheme rules in ${file}`);
    }
    bytes = Buffer.from(dark);
  }
  return `data:image/${type === 'svg' ? 'svg+xml' : type};base64,${bytes.toString('base64')}`;
}

/** Render the full title and description of each share card at build time. */
export async function lynqOgImage({ title, description, section }: {
  title: string; description?: string; section: string;
}) {
  if (title.length > MAX_TITLE) {
    throw new Error(`OG card: title is ${title.length} chars (max ${MAX_TITLE}): "${title}"`);
  }
  if (description && description.length > MAX_DESCRIPTION) {
    throw new Error(`OG card: description is ${description.length} chars (max ${MAX_DESCRIPTION}) for "${title}". Shorten the frontmatter description.`);
  }
  const [lynq, postgresql, mysql, sqlite, kubernetes] = await Promise.all([
    readMark('logo-128.png', 'png'),
    readMark('hero/postgresql.svg', 'svg'),
    readMark('mysql-icon.svg', 'svg'),
    readMark('hero/sqlite.svg', 'svg'),
    readMark('k8s-logo.svg', 'svg'),
  ]);
  // The three supported datasources share the source slot, centered where the row path starts.
  const nodes = [
    { image: postgresql, x: 832, y: 187, size: 64, mark: 38, color: teal },
    { image: mysql, x: 906, y: 187, size: 64, mark: 38, color: teal },
    { image: sqlite, x: 980, y: 187, size: 64, mark: 38, color: teal },
    { image: lynq, x: 954, y: 278, size: 106, mark: 72, color: teal },
    { image: kubernetes, x: 887, y: 425, size: 82, mark: 56, color: blue },
  ];

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', background: t.codeBackground, color: t.foreground, fontFamily: 'sans-serif' }}>
        <div style={{
          position: 'absolute', left: 0, top: 0, width: OG_SIZE.width, height: OG_SIZE.height,
          backgroundImage: 'radial-gradient(ellipse at 84% 45%, #153537 0%, #111c24 29%, #0e1013 66%)',
        }} />
        <svg width="450" height="490" viewBox="0 0 450 490" style={{ position: 'absolute', left: 729, top: 94 }}>
          <path d={Array.from({ length: 13 }, (_, i) => `M${35 + 30 * i} 36V456M35 ${66 + 30 * i}H395`).join(' ')}
            fill="none" stroke={blue} strokeWidth="1" opacity=".085" />
          <path d="M202 125C203 168 282 155 282 218M282 268C282 330 199 296 199 368"
            fill="none" stroke={teal} strokeWidth="15" opacity=".08" strokeLinecap="round" />
          <path d="M202 125C203 168 282 155 282 218" fill="none" stroke={teal} strokeWidth="3" opacity=".86" strokeLinecap="round" />
          <path d="M282 268C282 330 199 296 199 368" fill="none" stroke={blue} strokeWidth="3" opacity=".8" strokeLinecap="round" />
          <path d="M18 157C83 160 140 222 231 235M433 156C373 169 361 220 328 232"
            fill="none" stroke={teal} strokeWidth="2" strokeDasharray="3 8" opacity=".29" strokeLinecap="round" />
          <rect x="64" y="355" width="282" height="110" rx="24" fill="#12202c" stroke={blue} strokeWidth="1.5" strokeOpacity=".48" />
          <path d="M199 391C199 416 120 400 120 423M199 391v32M199 391c0 25 79 9 79 32"
            fill="none" stroke={blue} strokeWidth="2" strokeOpacity=".56" />
          {[120, 199, 278].map((x) => (
            <rect key={x} x={x - 22} y="423" width="44" height="22" rx="6" fill="#213947" stroke={blue} strokeWidth="1.5" strokeOpacity=".63" />
          ))}
          <path d="M113 434h14m65 0h14m65 0h14" stroke={blue} strokeWidth="2" strokeLinecap="round" />
        </svg>
        {nodes.map(({ image, x, y, size, mark, color }) => (
          <div key={image} style={{
            position: 'absolute', left: x, top: y, width: size, height: size, display: 'flex', alignItems: 'center',
            justifyContent: 'center', borderRadius: 23, background: '#17252a', border: `1.5px solid ${color}`,
            boxShadow: `0 0 30px ${color}26`,
          }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image} width={mark} height={mark} alt="" />
          </div>
        ))}
        <div style={{ position: 'absolute', left: 64, top: 54, display: 'flex', alignItems: 'center', gap: 14 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={lynq} width={42} height={42} alt="" />
          <span style={{ fontSize: 31, fontWeight: 700 }}>Lynq</span>
          <span style={{ background: '#345157', width: 1, height: 26, marginLeft: 7, marginRight: 7 }} />
          <span style={{ fontSize: 23, color: t.accentForeground }}>{section}</span>
        </div>
        <div style={{ position: 'absolute', left: 64, top: 127, bottom: 114, width: 705, display: 'flex', justifyContent: 'center', flexDirection: 'column', gap: 19 }}>
          <div style={{ fontSize: title.length > 72 ? 44 : title.length > 43 ? 52 : 61, fontWeight: 700, lineHeight: 1.09, letterSpacing: -1.8 }}>
            {title.replace(/\bLynq vs (\S+)$/u, 'Lynq\u00a0vs\u00a0$1')}
          </div>
          {description && <div style={{ fontSize: 24, lineHeight: 1.34, color: '#b4c3c9' }}>{description}</div>}
        </div>
        <div style={{ position: 'absolute', left: 64, bottom: 53, display: 'flex', alignItems: 'center', gap: 10, fontSize: 23, color: t.accentForeground }}>
          <span style={{ width: 7, height: 7, borderRadius: 4, background: teal }} />
          lynq.sh
        </div>
      </div>
    ),
    OG_SIZE,
  );
}
