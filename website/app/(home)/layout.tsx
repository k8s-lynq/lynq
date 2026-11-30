import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { baseOptions } from '@/lib/layout.shared';
import { SkipLink } from '@/components/skip-link';
import { SiteFooter } from '@/components/site-footer';

export default function Layout({ children }: LayoutProps<'/'>) {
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
