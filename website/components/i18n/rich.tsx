import Link from '@/components/i18n/locale';
import { Fragment } from 'react';
import { fmt } from '@/lib/i18n/config';

/**
 * Renders a translated string's inline markup — `code` and [text](/path) — after filling {name}
 * placeholders. Translations stay plain strings, so they can be passed to client components.
 */
export function Rich({ text, vars = {} }: { text: string; vars?: Record<string, string | number> }) {
  const parts = fmt(text, vars).split(/(`[^`]+`|\[[^\]]+\]\([^)]+\))/g);
  return (
    <>
      {parts.map((p, i) => {
        const code = /^`([^`]+)`$/.exec(p);
        if (code) return <code key={i}>{code[1]}</code>;
        const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(p);
        // A file or another site: a plain link, so the browser fetches it.
        if (link && /^https?:|\.(xml|txt)$/.test(link[2]))
          return <a key={i} href={link[2]} className="text-lynq-primary underline underline-offset-4">{link[1]}</a>;
        if (link)
          return (
            <Link key={i} href={link[2]} className="text-lynq-primary underline-offset-2 hover:underline">
              <Rich text={link[1]} />
            </Link>
          );
        return <Fragment key={i}>{p}</Fragment>;
      })}
    </>
  );
}
