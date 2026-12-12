import { t } from '@/lib/i18n/server';

/** Skip link for pages outside the docs layout (the docs layout renders its own). */
export function SkipLink() {
  return (
    <a href="#nd-page" className="skip-link">
      {t('Skip to content')}
    </a>
  );
}
