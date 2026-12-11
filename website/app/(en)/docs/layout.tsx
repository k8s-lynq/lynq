import { getDocs } from '@/lib/source';
import { setLocale } from '@/lib/i18n/server';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { baseOptions } from '@/lib/layout.shared';

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ lang?: string }> }) {
  const locale = await setLocale(params);
  return (
    <DocsLayout tree={getDocs(locale).getPageTree()} {...baseOptions()}>
      {children}
    </DocsLayout>
  );
}
