import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { setLocale } from '@/lib/i18n/server';
import { baseOptions } from '@/lib/layout.shared';
import { SkipLink } from '@/components/skip-link';
import { SiteFooter } from '@/components/site-footer';

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ lang?: string }> }) {
  await setLocale(params);
  return (
    <>
      <SkipLink />
      <HomeLayout {...baseOptions()}>
      {children}
      <SiteFooter />
      </HomeLayout>
    </>
  );
}
