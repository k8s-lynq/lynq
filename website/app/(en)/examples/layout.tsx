import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { baseOptions } from '@/lib/layout.shared';
import { getExamples } from '@/lib/source';
import { setLocale } from '@/lib/i18n/server';

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ lang?: string }> }) {
  const locale = await setLocale(params);
  return (
    <DocsLayout tree={getExamples(locale).getPageTree()} {...baseOptions()}>
      {children}
    </DocsLayout>
  );
}
