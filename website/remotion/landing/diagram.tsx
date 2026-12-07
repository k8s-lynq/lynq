import type { ReactNode } from 'react';
import { staticFile } from 'remotion';
import { between } from '../kit';
import { HEIGHT, WIDTH, type Theme } from '../theme';

export function tint(color: string, opacity: number) {
  return `color-mix(in srgb, ${color} ${opacity}%, transparent)`;
}

export function Diagram({ frame, duration, name, children }: {
  frame: number;
  duration: number;
  name: string;
  children: ReactNode;
}) {
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      width={WIDTH}
      height={HEIGHT}
      aria-hidden
      data-landing-scene={name}
      style={{ opacity: 1 - between(frame, duration - 0.45, duration) }}
    >
      {children}
    </svg>
  );
}

const MARKS = {
  mysql: 'mysql-icon.svg',
  postgresql: 'hero/postgresql.svg',
  sqlite: 'hero/sqlite.svg',
  lynq: 'logo-128.png',
  kubernetes: 'k8s-logo.svg',
};

export function BrandBadge({ t, mark, x, y, size = 96, opacity = 1, depth = 0 }: {
  t: Theme;
  mark: keyof typeof MARKS;
  x: number;
  y: number;
  size?: number;
  opacity?: number;
  depth?: number;
}) {
  const muted = Math.min(1, depth);
  const border = tint(mark === 'kubernetes' ? t.kind.hub : t.primary, 65);
  const markSize = size * 0.62;
  return (
    <g transform={`translate(${x} ${y})${depth ? ` rotate(${5 * depth})` : ''}`} opacity={opacity} data-brand={mark}
      style={depth > 0 ? { filter: `grayscale(${muted})` } : undefined}>
      <rect
        x={-size / 2} y={-size / 2} width={size} height={size} rx={size * 0.23}
        fill={depth ? `color-mix(in srgb, ${t.surfaceMuted} ${muted * 100}%, ${t.surface})` : t.surface}
        stroke={depth ? `color-mix(in srgb, ${tint(t.muted, 42)} ${muted * 100}%, ${border})` : border}
        strokeWidth={3}
      />
      <image
        href={staticFile(MARKS[mark])}
        opacity={depth ? 1 - 0.28 * muted - 0.17 * (depth - muted) : undefined}
        x={-markSize / 2} y={-markSize / 2} width={markSize} height={markSize}
        style={{
          colorScheme: mark === 'postgresql' || mark === 'sqlite' ? t.name : undefined,
          filter: mark === 'mysql' && t.name === 'dark' ? 'brightness(2.3) saturate(.8)' : undefined,
        }}
      />
    </g>
  );
}

export type IdentityShape = 'circle' | 'diamond' | 'square' | 'triangle';

export function Identity({ shape, x, y, color, size = 34 }: {
  shape: IdentityShape;
  x: number;
  y: number;
  color: string;
  size?: number;
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size / 34})`} fill={color}>
      {shape === 'circle' && <circle r="16" />}
      {shape === 'diamond' && <path d="M0 -17 17 0 0 17 -17 0Z" />}
      {shape === 'square' && <rect x="-15" y="-15" width="30" height="30" rx="5" />}
      {shape === 'triangle' && <path d="M0 -18 18 15H-18Z" />}
    </g>
  );
}

export function Check({ x, y, color }: { x: number; y: number; color: string }) {
  return (
    <path
      d="M-8 0l5 5 11-12"
      transform={`translate(${x} ${y})`}
      fill="none" stroke={color} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round"
    />
  );
}
