import Link from '@/components/i18n/locale';
import type { Metadata } from 'next';
import { Fragment } from 'react';
import { IllustrationSequence } from '@/components/localized-illustration';
import { Rich } from '@/components/i18n/rich';
import { msg } from '@/lib/i18n/config';
import { alternates, setLocale, t } from '@/lib/i18n/server';
import { playgroundMessages } from '@/lib/i18n/playground';
import { JsonLd } from '@/components/json-ld';
import { LandingDemo } from '@/components/landing/landing-demo';
import { DashboardShot } from '@/components/reference';
import { CopyCommand } from '@/components/landing/copy-command';
import { RowSwitch } from '@/components/landing/row-switch';
import { heroHubFiles, replProps, rowSwitchProps } from '@/lib/rendered';
import { HOME_CARD, shareMetadata } from '@/lib/og-metadata';
import { getExamples } from '@/lib/source';
import { appName, definition, githubUrl, siteUrl } from '@/lib/shared';

// Copy comes from website/POSITIONING.md. Inputs come from examples/customer-web.
const HEADLINE = msg('Provision Kubernetes resources from database rows.');
const SUBHEADLINE =
  msg('Lynq is a Kubernetes operator. It creates a stack from your template for each active row, applies changes as rows and templates change, and removes the stack when the row is deactivated or deleted.');

/**
 * What the landing terminal types by itself. Every row state it reaches is prerendered by
 * scripts/render-examples.mjs (the seed rows, and 'delta' with column defaults), so autoplay
 * never downloads the engine.
 */
const HERO_SCRIPT = [
  "UPDATE customers SET active = TRUE WHERE id = 'beta';",
  'kubectl get lynqnodes',
  "INSERT INTO customers (id) VALUES ('delta');",
  "UPDATE customers SET active = FALSE WHERE id = 'acme';",
  'kubectl get deployments,services',
];
/** A real Dashboard screen from the capture cluster (scripts/capture/capture.sh, part dashboard). */
const DASHBOARD_ALT =
  msg('Topology view in Problem Mode reporting 8 problems: the typo, slow and settings LynqForms and the failed LynqNodes acme-typo, gamma-typo, acme-slow, gamma-slow and acme-settings are outlined in red; the healthy hub, the web LynqForm and its nodes are faded.');

const INSTALL = 'helm repo add lynq https://k8s-lynq.github.io/lynq\nhelm install lynq lynq/lynq -n lynq-system --create-namespace';

export async function generateMetadata({ params }: { params: Promise<{ lang?: string }> }): Promise<Metadata> {
  const locale = await setLocale(params);
  return {
    title: { absolute: t('Lynq | Infrastructure as Data for Kubernetes') },
    description: t(definition),
    alternates: alternates('/'),
    ...shareMetadata({ path: HOME_CARD.path, title: t(HOME_CARD.title), socialTitle: t(HOME_CARD.title), canonical: '/', locale }),
  };
}

function Section({ id, title, lede, children }: {
  id: string; title: string; lede?: string; children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-title`} className="mx-auto w-full max-w-6xl px-4 py-20 md:py-24">
      <h2 id={`${id}-title`} className="max-w-3xl text-3xl font-semibold tracking-tight text-balance md:text-4xl">
        {title}
      </h2>
      {lede ? <p className="mt-4 max-w-2xl text-lg text-pretty text-lynq-muted">{lede}</p> : null}
      <div className="mt-10">{children}</div>
    </section>
  );
}

const LOOP = [
  { step: msg('Insert a row'), how: msg('The LynqHub reads it on the next sync (every 30s by default).'), href: '/docs/concepts/how-it-works' },
  { step: msg('Apply resources'), how: msg('Lynq uses Server-Side Apply in dependIds order.'), href: '/docs/concepts/dependencies' },
  { step: msg('Wait for readiness'), how: msg('Lynq checks readiness by resource kind, with a timeout.'), href: '/docs/concepts/dependencies' },
  { step: msg('Correct drift'), how: msg('Watches and periodic reapply restore the template’s values.'), href: '/docs/concepts/lifecycle' },
  { step: msg('Deactivate the row'), how: msg('Lynq deletes the LynqNode and cleans up its resources. Use deletionPolicy: Retain to keep a resource.'), href: '/docs/concepts/policies' },
];

const CONTRASTS = [
  { title: msg('Scripts and CI jobs'), body: msg('A script or CI job acts once. Lynq keeps reconciling, reversing drift and cleaning up resources when rows are deleted.') },
  { title: msg('Helm per customer'), body: msg('Helm gives you one release per row to install, upgrade and delete. With Lynq the row drives that lifecycle, and maxSkew paces template changes.') },
  { title: msg('Your own operator'), body: msg('You maintain the controller, CRDs, RBAC and upgrades. Lynq ships with lifecycle policies and hooks, metrics and runbooks.') },
];

const LANDING_EXAMPLE_SUMMARIES: Record<string, string> = {
  'blue-green': msg('Run blue and green Deployments per node and point the Service at one with a SQL UPDATE. Revert it with another.'),
  'custom-domains': msg('Set a domain per node in a database column. ExternalDNS and cert-manager handle DNS and TLS.'),
  'developer-sandboxes': msg('Give each developer a namespace of their own. Lynq creates, updates and removes it as the account changes.'),
  'feature-flags': msg('Flip a database flag to provision or remove Kubernetes resources per node.'),
  'multi-tier': msg('Use one database row per node to provision a web, API, worker and database stack.'),
};

export default async function HomePage({ params }: { params: Promise<{ lang?: string }> }) {
  const locale = await setLocale(params);
  const headline = t(HEADLINE);
  const session = {
    ...replProps(),
    messages: {
      ...playgroundMessages[locale].repl,
      simulated: t('The table and cluster are simulated. Lynq renders each object. A live LynqHub syncs every {interval}.', { interval: '{interval}' }),
      runForReal: t('Run on a real cluster →'),
      youreIn: t('Type SQL or kubectl. Enter help for commands.'),
    },
  };
  const examples = getExamples(locale).getPages().filter((p) => p.slugs.length > 0).slice(0, 6);

  return (
    <div id="nd-page" className="flex flex-col">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'SoftwareSourceCode',
          name: appName,
          description: t(definition),
          url: siteUrl,
          codeRepository: githubUrl,
          programmingLanguage: 'Go',
          license: 'https://www.apache.org/licenses/LICENSE-2.0',
        }}
      />

      <LandingDemo
        session={{ ...session, script: HERO_SCRIPT }}
        hubs={heroHubFiles(session.files['lynqhub.yaml'])}
        install={
          <div className="hero-rise mt-6 rounded-xl border border-lynq-border bg-lynq-surface p-4 md:p-5" style={{ animationDelay: '0.8s' }}>
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
              <div>
                <p className="font-medium">{t('Run it on your cluster')}</p>
                <p className="mt-1 text-sm text-lynq-muted">
                  <Rich text={t('[Kubernetes 1.28+](/docs/install).')} />
                </p>
              </div>
              <Link href="/docs/quickstart" className="text-sm font-medium text-lynq-primary underline-offset-2 hover:underline">
                {t('Local Quick Start →')}
              </Link>
            </div>
            <div className="lynq-term mt-3 min-w-0 rounded-lg [&>div]:border-lynq-border [&>div]:bg-transparent [&_code]:text-[12.5px]">
              <CopyCommand command={INSTALL} label={t('Copy the Helm install command')} />
            </div>
          </div>
        }
      >
        <div className="pointer-events-none relative z-10 mx-auto flex max-w-4xl flex-col items-center text-center">
          <h1 aria-label={headline} className={`relative z-10 text-[clamp(1.75rem,8vw,2.25rem)] leading-[1.08] font-semibold tracking-tight text-balance sm:text-5xl ${headline.length > 60 ? '' : 'lg:text-6xl'}`}>
            {headline.split(/(?<=[\s，、])/).map((word, i) => (
              <Fragment key={i}>
                <span aria-hidden className="hero-word" style={{ animationDelay: `${0.08 + i * 0.07}s` }}>{word.trimEnd()}</span>
                {/\s$/.test(word) && ' '}
              </Fragment>
            ))}
          </h1>
          <p className="hero-rise mt-4 max-w-2xl text-base text-balance text-lynq-muted sm:text-lg" style={{ animationDelay: '0.45s' }}>
            {t(SUBHEADLINE)}
          </p>
          <div className="hero-rise mt-6 flex flex-wrap justify-center gap-3 [&_a]:pointer-events-auto" style={{ animationDelay: '0.6s' }}>
            <Link
              href="/playground"
              className="rounded-full bg-lynq-primary px-5 py-2.5 text-sm font-medium text-[var(--lynq-primary-foreground)] hover:opacity-90"
            >
              {t('Try the guided demo')} <span aria-hidden>→</span>
            </Link>
            <Link href="/docs/quickstart" className="rounded-full border border-lynq-border bg-lynq-surface px-5 py-2.5 text-sm font-medium hover:border-lynq-primary">
              {t('Local Quick Start')}
            </Link>
          </div>
        </div>
      </LandingDemo>

      {/* 3. The Lynq loop */}
      <Section
        id="loop"
        title={t('Change a row. The cluster follows.')}
        lede={t('Switch a row off and Lynq removes its stack. Switch it back on and the stack returns.')}
      >
        <div className="mb-10">
          <RowSwitch {...rowSwitchProps()} />
        </div>
        <ol className="divide-y divide-lynq-border border-y border-lynq-border">
          {LOOP.map((s) => (
            <li key={s.step} className="grid gap-x-8 gap-y-1 py-4 sm:grid-cols-[14rem_1fr]">
              <Link href={s.href} className="font-medium underline-offset-4 hover:text-lynq-primary hover:underline">{t(s.step)}</Link>
              <span className="text-pretty text-lynq-muted">{t(s.how)}</span>
            </li>
          ))}
        </ol>
      </Section>

      {/* 4. Why not a script, Helm, or your own operator? */}
      <Section id="why" title={t('Why not a script, Helm, or your own operator?')}>
        <div className="grid gap-8 md:grid-cols-3">
          {CONTRASTS.map((c) => (
            <div key={c.title} className="border-t border-lynq-border pt-4">
              <h3 className="font-semibold">{t(c.title)}</h3>
              <p className="mt-2 text-sm text-pretty text-lynq-muted">{t(c.body)}</p>
            </div>
          ))}
        </div>
        <p className="mt-6 text-sm text-pretty text-lynq-muted">
          <Rich text={t('Lynq is not the right tool for everything. [See when to use Lynq](/docs/why).')} />
        </p>
      </Section>

      {/* 5. Safe at hundreds of rows */}
      <Section
        id="scale"
        title={t('Roll out template changes gradually.')}
        lede={t('maxSkew limits how many LynqNodes take a template change at once, so a change across hundreds of them does not land on the cluster all at the same moment.')}
      >
        <IllustrationSequence
          label={t('maxSkew: why and how')}
          items={[
            {
              id: 'rollout-contrast',
              tab: t('Why'),
              scenario: t('500 LynqNodes, maxSkew: 30'),
              caption: t('Without a limit, one template change reaches every LynqNode at once and outgrows the cluster.'),
            },
            {
              id: 'rollout-maxskew',
              tab: t('How'),
              scenario: t('9 LynqNodes, maxSkew: 3'),
              caption: t('Each LynqNode holds its slot until it is Ready; then the next one starts.'),
            },
          ]}
        />
        <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Link href="/docs/concepts/policies" className="text-lynq-primary underline-offset-4 hover:underline">{t('Lifecycle policies →')}</Link>
          <Link href="/docs/reference/lynqform" className="text-lynq-primary underline-offset-4 hover:underline">{t('Rollout settings →')}</Link>
          <Link href="/blog/maxskew-implementation-lessons" className="text-lynq-primary underline-offset-4 hover:underline">{t('How maxSkew was built →')}</Link>
        </div>
      </Section>

      {/* 6. Know when it breaks */}
      <Section
        id="observe"
        title={t('See what failed and how to fix it.')}
        lede={t('Failed, conflicted and degraded LynqNodes show up in metrics, and each alert rule links to a runbook. The Lynq Dashboard shows every Hub, Form and Node and marks the ones that need attention.')}
      >
        <DashboardShot name="topology-problems" alt={t(DASHBOARD_ALT)} />
        <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Link href="/docs/operate/monitoring" className="text-lynq-primary underline-offset-4 hover:underline">{t('Monitoring →')}</Link>
          <Link href="/docs/operate/runbooks" className="text-lynq-primary underline-offset-4 hover:underline">{t('Alert runbooks →')}</Link>
          <Link href="/docs/operate/dashboard" className="text-lynq-primary underline-offset-4 hover:underline">{t('Dashboard →')}</Link>
        </div>
      </Section>

      {/* 7. Examples */}
      <Section id="examples" title={t('What people build with it.')}>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {examples.map((e) => {
            const summary = LANDING_EXAMPLE_SUMMARIES[e.slugs[0]] ? t(LANDING_EXAMPLE_SUMMARIES[e.slugs[0]]) : e.data.description;
            return (
              <li key={e.url}>
                <Link href={e.url} className="block h-full rounded-xl border border-lynq-border bg-lynq-surface p-5 transition-colors hover:border-lynq-primary">
                  <span className="block font-semibold text-balance">{e.slugs[0] === 'developer-sandboxes' ? t('Developer Sandboxes') : e.data.title}</span>
                  {summary ? <span className="mt-2 block text-sm text-pretty text-lynq-muted">{summary}</span> : null}
                </Link>
              </li>
            );
          })}
        </ul>
        <Link href="/examples" className="mt-6 inline-block text-sm text-lynq-primary underline-offset-4 hover:underline">
          {t('All examples →')}
        </Link>
      </Section>

      {/* 8. Get started */}
      <section aria-labelledby="start-title" className="border-t border-lynq-border bg-lynq-surface">
        <div className="mx-auto w-full max-w-3xl px-4 py-20 text-center">
          <h2 id="start-title" className="text-3xl font-semibold tracking-tight">{t('Start with one table.')}</h2>
          <p className="mx-auto mt-4 max-w-prose text-pretty text-lynq-muted">
            {t('Install Lynq with Helm, connect a LynqHub to a table, and apply a LynqForm. The Local Quick Start takes about 10 minutes.')}
          </p>
          <CopyCommand command={INSTALL} label={t('Copy the Helm install command')} className="mx-auto mt-8 max-w-2xl text-left" />
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link href="/docs/quickstart" className="rounded-full bg-lynq-primary px-5 py-2.5 text-sm font-medium text-[var(--lynq-primary-foreground)] hover:opacity-90">
              {t('Local Quick Start →')}
            </Link>
            <a href={githubUrl} className="rounded-full border border-lynq-border px-5 py-2.5 text-sm font-medium hover:border-lynq-primary">
              {t('View on GitHub')}
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
