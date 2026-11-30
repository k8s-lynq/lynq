import tokens from '../tokens/lynq.json';

export type ThemeName = 'light' | 'dark';

export type Kind = 'hub' | 'form' | 'node' | 'resource' | 'row';
export type Status = 'ready' | 'progressing' | 'failed' | 'skipped' | 'info' | 'none';

/** Everything a composition may use for color, type and timing. Never hard-code a hex value. */
export function theme(name: ThemeName) {
  const t = tokens.themes[name];
  const isDark = name === 'dark';
  return {
    name,
    bg: t.background,
    surface: t.surface,
    surfaceMuted: t.surfaceMuted,
    fg: t.foreground,
    muted: t.foregroundMuted,
    border: t.border,
    primary: t.primary,
    /** Skeleton placeholder bars (text that is not the point of the scene). */
    skeleton: isDark ? '#2a2f36' : '#e3e7ea',
    /** Faint dot grid behind every scene. */
    grid: isDark ? '#1a1d22' : '#eceff1',
    kind: tokens.kinds as Record<Kind, string>,
    status: { ...(tokens.status as Record<Exclude<Status, 'none'>, string>), none: t.border } as Record<
      Status,
      string
    >,
    // In the site's Player the fonts are next/font variables; renders fall back to the token stack.
    font: {
      sans: `var(--font-inter, Inter), ${tokens.font.sans}`,
      mono: `var(--font-jetbrains, 'JetBrains Mono'), ${tokens.font.mono}`,
    },
    radius: { sm: 6, md: 10, lg: 16 },
  };
}

export type Theme = ReturnType<typeof theme>;

export const FPS = tokens.motion.fps;
export const WIDTH = 1280;
export const HEIGHT = 720;
