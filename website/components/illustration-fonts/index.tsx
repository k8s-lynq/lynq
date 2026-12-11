'use client';

// The paper video's handwriting (remotion/paper.tsx), in a font that has the page's language. A
// file per font, so a page loads the CSS of only its own (a CJK font's is 30 KB gzipped).
import dynamic from 'next/dynamic';
import { useLocale } from '@/components/i18n/locale';

const fonts = {
  latin: dynamic(() => import('./latin')),
  ko: dynamic(() => import('./ko')),
  ja: dynamic(() => import('./ja')),
  zh: dynamic(() => import('./zh')),
};

export function PaperFont() {
  const locale = useLocale();
  const Font = fonts[locale as keyof typeof fonts] ?? fonts.latin;
  return <Font />;
}
