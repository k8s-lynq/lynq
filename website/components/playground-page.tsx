import type { Metadata } from 'next';
import { Rich } from '@/components/i18n/rich';
import { LocaleSuggest } from '@/components/i18n/locale-suggest';
import { LocaleSwitcher } from '@/components/i18n/locale-switcher';
import { Scenario } from '@/components/repl/scenario';
import { arrivalScript } from '@/components/repl/arrival';
import { locales, localeInfo, localePath, type Locale } from '@/lib/i18n/config';
import { playgroundMessages, workbenchMessages } from '@/lib/i18n/playground';
import { datasets, formPresets, replProps, rowsSql, tableSnapshot } from '@/lib/rendered';
import { PLAYGROUND_CARD, shareMetadata } from '@/lib/og-metadata';
import { feedLink, siteUrl } from '@/lib/shared';

const PATH = '/playground';

export function playgroundMetadata(locale: Locale): Metadata {
  const m = playgroundMessages[locale].meta;
  return {
    title: m.title,
    description: m.description,
    alternates: {
      canonical: `${siteUrl}${localePath(locale, PATH)}`,
      languages: {
        ...Object.fromEntries(locales.map((l) => [localeInfo[l].tag, `${siteUrl}${localePath(l, PATH)}`])),
        'x-default': `${siteUrl}${PATH}`,
      },
      types: feedLink,
    },
    ...shareMetadata({ path: PLAYGROUND_CARD.path, title: m.title, canonical: PATH, locale }),
  };
}

/** The Playground in one locale. */
export function PlaygroundPage({ locale }: { locale: Locale }) {
  const m = playgroundMessages[locale];
  return (
    <div id="nd-page" lang={localeInfo[locale].tag} className="flex w-full flex-col">
      <script dangerouslySetInnerHTML={{ __html: arrivalScript(formPresets().map((p) => p.id)) }} />
      <Scenario
        {...replProps()}
        presets={formPresets()}
        rowsSql={rowsSql()}
        datasets={datasets()}
        snapshot={tableSnapshot()}
        locale={locale}
        title={m.page.title}
        messages={{ scenario: m.scenario, repl: m.repl, workspace: m.workspace, topology: m.topology, tour: m.tour, sample: m.sample }}
        workbench={workbenchMessages(locale)}
        intro={
          <>
            <Rich text={m.page.intro} />
          </>
        }
        actions={
          <>
            <LocaleSuggest locale={locale} path={PATH} compact />
            <LocaleSwitcher locale={locale} path={PATH} label={m.page.language} />
          </>
        }
      />
    </div>
  );
}
