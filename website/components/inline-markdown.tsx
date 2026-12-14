import Link from '@/components/i18n/locale';
import { Fragment } from 'react';

/** Renders one line of Markdown's inline markup — `code`, **bold** and [text](url) — and nothing else. */
export function InlineMarkdown({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g);
  return (
    <>
      {parts.map((p, i) => {
        const code = /^`([^`]+)`$/.exec(p);
        if (code) return <code key={i}>{code[1]}</code>;
        const bold = /^\*\*([^*]+)\*\*$/.exec(p);
        if (bold) return <strong key={i}>{bold[1]}</strong>;
        const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(p);
        if (link) {
          const cls = 'text-lynq-primary underline-offset-2 hover:underline';
          return link[2].startsWith('/') ? (
            <Link key={i} href={link[2]} className={cls}>
              <InlineMarkdown text={link[1]} />
            </Link>
          ) : (
            <a key={i} href={link[2]} className={cls}>
              <InlineMarkdown text={link[1]} />
            </a>
          );
        }
        return <Fragment key={i}>{p}</Fragment>;
      })}
    </>
  );
}
