import Link from 'next/link';
import type { Metadata } from 'next';
import { Fragment } from 'react';
import { Illustration } from '@/components/illustration';
import { IllustrationSequence } from '@/components/illustration-sequence';
import { JsonLd } from '@/components/json-ld';
import { LandingDemo } from '@/components/landing/landing-demo';
import { CopyCommand } from '@/components/landing/copy-command';
import { heroHubFiles, replProps } from '@/lib/rendered';
import { HOME_CARD, shareMetadata } from '@/lib/og-metadata';
import { examplesSource } from '@/lib/source';
import { appName, definition, githubUrl, siteUrl } from '@/lib/shared';

// Copy comes from website/POSITIONING.md. Inputs come from examples/customer-web.
const HEADLINE = 'Provision Kubernetes resources from rows in your datasource.';
const SUBHEADLINE =
  'Define a template once. Lynq creates, updates and removes each customer’s stack as their database row changes.';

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
/** Real Dashboard screens from the capture cluster (scripts/capture/capture.sh, part dashboard). */
const DASHBOARD_SHOTS = [
  {
    name: 'topology',
    caption: 'Topology view: Hub → Form → Node.',
    alt: 'Lynq Dashboard Topology view. Two LynqHubs named customers: the one in namespace customers has 2 of 2 nodes ready, acme-web and gamma-web under the web LynqForm; the one in troubleshoot has 1 of 6 ready, under the typo, slow and settings LynqForms, and its failed nodes are red.',
  },
  {
    name: 'topology-problems',
    caption: 'Problem Mode: only what needs attention.',
    alt: 'Topology view in Problem Mode reporting 8 problems: the typo, slow and settings LynqForms and the failed LynqNodes acme-typo, gamma-typo, acme-slow, gamma-slow and acme-settings are outlined in red; the healthy hub, the web LynqForm and its nodes are faded.',
  },
];

const INSTALL = 'helm repo add lynq https://k8s-lynq.github.io/lynq\nhelm install lynq lynq/lynq -n lynq-system --create-namespace';

export const metadata: Metadata = {
  title: { absolute: `${appName} | Infrastructure as Data for Kubernetes` },
  description: definition,
  alternates: { canonical: '/' },
  ...shareMetadata({ ...HOME_CARD, socialTitle: HOME_CARD.title, canonical: '/' }),
};

function Section({ id, eyebrow, title, lede, children }: {
  id: string; eyebrow: string; title: string; lede?: string; children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-title`} className="mx-auto w-full max-w-6xl px-4 py-20 md:py-24">
      <p className="font-mono text-xs uppercase tracking-widest text-lynq-primary">{eyebrow}</p>
      <h2 id={`${id}-title`} className="mt-3 max-w-3xl text-3xl font-semibold tracking-tight text-balance md:text-4xl">
        {title}
      </h2>
      {lede ? <p className="mt-4 max-w-2xl text-lg text-pretty text-lynq-muted">{lede}</p> : null}
      <div className="mt-10">{children}</div>
    </section>
  );
}

const LOOP = [
  { step: 'Insert a row', detail: 'INSERT INTO customers … active = TRUE', how: 'The LynqHub reads it on the next sync (every 30s by default).', href: '/docs/concepts/how-it-works' },
  { step: 'Apply resources', detail: 'LynqNode acme-web → Deployment, Service', how: 'Lynq uses Server-Side Apply in dependIds order.', href: '/docs/concepts/dependencies' },
  { step: 'Wait for readiness', detail: 'Ready=True on the LynqNode', how: 'Lynq checks readiness by resource kind, with a timeout.', href: '/docs/concepts/dependencies' },
  { step: 'Correct drift', detail: 'kubectl edit deployment acme-web', how: 'Watches and periodic reapply restore the template’s values.', href: '/docs/concepts/lifecycle' },
  { step: 'Deactivate the row', detail: 'UPDATE customers SET active = FALSE', how: 'Lynq deletes the LynqNode and cleans up its resources. Use deletionPolicy: Retain to keep a resource.', href: '/docs/concepts/policies' },
];

const CONTRASTS = [
  { title: 'Scripts and CI jobs', body: 'A script or CI job acts once. Lynq keeps reconciling, reversing drift and cleaning up resources when rows are deleted.' },
  { title: 'Helm per customer', body: 'Helm gives you one release per row to install, upgrade and delete. With Lynq the row drives that lifecycle, and maxSkew paces template changes.' },
  { title: 'Your own operator', body: 'You maintain the controller, CRDs, RBAC and upgrades. Lynq ships with lifecycle policies and hooks, metrics and runbooks.' },
];

const LANDING_EXAMPLE_SUMMARIES: Record<string, string> = {
  'blue-green': 'Run blue and green Deployments per node and point the Service at one with a SQL UPDATE. Revert it with another.',
  'custom-domains': 'Set a domain per node in a database column. ExternalDNS and cert-manager handle DNS and TLS.',
  'developer-sandboxes': 'Give each developer a namespace of their own. Lynq creates, updates and removes it as the account changes.',
  'feature-flags': 'Flip a database flag to provision or remove Kubernetes resources per node.',
  'multi-tier': 'Use one database row per node to provision a web, API, worker and database stack.',
};

export default async function HomePage() {
  const session = replProps();
  const examples = examplesSource.getPages().filter((p) => p.slugs.length > 0).slice(0, 6);

  return (
    <div id="nd-page" className="flex flex-col">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'SoftwareSourceCode',
          name: appName,
          description: definition,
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
                <p className="font-mono text-[11px] uppercase tracking-widest text-lynq-primary">Run it on your cluster</p>
                <p className="mt-1 text-sm text-lynq-muted">
                  Kubernetes 1.28+ with <Link href="/docs/install" className="text-lynq-fg underline-offset-2 hover:underline">cert-manager</Link>.
                </p>
              </div>
              <Link href="/docs/quickstart" className="text-sm font-medium text-lynq-primary underline-offset-2 hover:underline">
                Local Quick Start →
              </Link>
            </div>
            <div className="lynq-term mt-3 min-w-0 rounded-lg [&>div]:border-lynq-border [&>div]:bg-transparent [&_code]:text-[12.5px]">
              <CopyCommand command={INSTALL} label="Copy the Helm install command" />
            </div>
          </div>
        }
      >
        <div className="pointer-events-none relative z-10 mx-auto flex max-w-4xl flex-col items-center text-center">
          <p className="hero-rise inline-flex items-center gap-2 rounded-full border border-lynq-border bg-lynq-surface px-3 py-1 font-mono text-[11px] uppercase tracking-widest text-lynq-primary">
            <span aria-hidden className="size-1.5 rounded-full bg-lynq-primary" />
            Infrastructure as Data
          </p>
          <h1 aria-label={HEADLINE} className="relative z-10 mt-4 text-[clamp(1.75rem,8vw,2.25rem)] leading-[1.08] font-semibold tracking-tight text-balance sm:text-5xl lg:text-6xl">
            {HEADLINE.split(' ').map((word, i) => (
              <Fragment key={i}>
                {i > 0 && ' '}
                <span aria-hidden className="hero-word" style={{ animationDelay: `${0.08 + i * 0.07}s` }}>{word}</span>
              </Fragment>
            ))}
          </h1>
          <p className="hero-rise mt-4 max-w-2xl text-base text-balance text-lynq-muted sm:text-lg" style={{ animationDelay: '0.45s' }}>
            {SUBHEADLINE}
          </p>
          <div className="hero-rise mt-6 flex flex-wrap justify-center gap-3 [&_a]:pointer-events-auto" style={{ animationDelay: '0.6s' }}>
            <Link
              href="/playground"
              className="rounded-full bg-lynq-primary px-5 py-2.5 text-sm font-medium text-[var(--lynq-primary-foreground)] hover:opacity-90"
            >
              Try the Playground <span aria-hidden>→</span>
            </Link>
            <Link href="/docs/quickstart" className="rounded-full border border-lynq-border bg-lynq-surface px-5 py-2.5 text-sm font-medium hover:border-lynq-primary">
              Local Quick Start
            </Link>
            <Link href="/docs/why" className="rounded-full px-4 py-2.5 text-sm font-medium text-lynq-muted hover:text-lynq-fg">
              Why Lynq?
            </Link>
          </div>
        </div>
      </LandingDemo>

      {/* 3. The Lynq loop */}
      <Section
        id="loop"
        eyebrow="How it works"
        title="Change a row. The cluster follows."
        lede="Follow one row from insert to cleanup."
      >
        <div className="mb-10">
          <Illustration id="lynq-loop" inline />
        </div>
        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {LOOP.map((s, i) => (
            <li key={s.step} className="flex flex-col rounded-xl border border-lynq-border bg-lynq-surface p-4">
              <span className="font-mono text-xs text-lynq-primary">{String(i + 1).padStart(2, '0')}</span>
              <span className="mt-2 font-semibold">{s.step}</span>
              <code className="mt-2 rounded bg-lynq-surface-muted px-2 py-1 font-mono text-xs text-lynq-muted">{s.detail}</code>
              <span className="mt-3 flex-1 text-sm text-pretty text-lynq-muted">{s.how}</span>
              <Link href={s.href} className="mt-4 text-sm text-lynq-primary underline-offset-4 hover:underline">
                Read more<span className="sr-only">: {s.step}</span> →
              </Link>
            </li>
          ))}
        </ol>
      </Section>

      {/* 4. Why not a script, Helm, or your own operator? */}
      <Section id="why" eyebrow="Why Lynq" title="Why not a script, Helm, or your own operator?">
        <div className="grid gap-4 md:grid-cols-3">
          {CONTRASTS.map((c) => (
            <div key={c.title} className="rounded-xl border border-lynq-border bg-lynq-surface p-5">
              <h3 className="font-semibold">{c.title}</h3>
              <p className="mt-2 text-sm text-pretty text-lynq-muted">{c.body}</p>
            </div>
          ))}
        </div>
        <p className="mt-6 text-sm text-pretty text-lynq-muted">
          Lynq is not the right tool for everything.{' '}
          <Link href="/docs/why" className="text-lynq-primary underline underline-offset-4">
            See when to use Lynq
          </Link>
          .
        </p>
      </Section>

      {/* 5. Safe at hundreds of rows */}
      <Section
        id="scale"
        eyebrow="Rollouts"
        title="Roll out template changes gradually."
        lede="maxSkew limits how many LynqNodes take a template change at once, so a change across hundreds of them does not land on the cluster all at the same moment."
      >
        <IllustrationSequence
          label="maxSkew: why and how"
          items={[
            {
              id: 'rollout-contrast',
              tab: 'Why',
              scenario: '500 LynqNodes, maxSkew: 30',
              caption: 'Without a limit, one template change reaches every LynqNode at once and outgrows the cluster.',
            },
            {
              id: 'rollout-maxskew',
              tab: 'How',
              scenario: '9 LynqNodes, maxSkew: 3',
              caption: 'Each LynqNode holds its slot until it is Ready; then the next one starts.',
            },
          ]}
        />
        <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Link href="/docs/concepts/policies" className="text-lynq-primary underline-offset-4 hover:underline">Lifecycle policies →</Link>
          <Link href="/docs/reference/lynqform" className="text-lynq-primary underline-offset-4 hover:underline">Rollout settings →</Link>
          <Link href="/blog/maxskew-implementation-lessons" className="text-lynq-primary underline-offset-4 hover:underline">How maxSkew was built →</Link>
        </div>
      </Section>

      {/* 6. Know when it breaks */}
      <Section
        id="observe"
        eyebrow="Operate it"
        title="See what failed and how to fix it."
        lede="Failed, conflicted and degraded LynqNodes show up in metrics, and each alert rule links to a runbook. The Lynq Dashboard shows every Hub, Form and Node and marks the ones that need attention."
      >
        <div className="grid gap-4 md:grid-cols-2">
          {DASHBOARD_SHOTS.map((shot) => (
            <figure key={shot.name} className="overflow-hidden rounded-xl border border-lynq-border">
              {/* Captured by scripts/capture/capture.sh (part dashboard) on a kind cluster; light and dark. */}
              {/* eslint-disable-next-line @next/next/no-img-element -- static export: no image optimizer */}
              <img src={`/captures/dashboard/${shot.name}-light.png`} alt={shot.alt} width={1440} height={900} loading="lazy" className="h-auto w-full dark:hidden" />
              {/* eslint-disable-next-line @next/next/no-img-element -- static export: no image optimizer */}
              <img src={`/captures/dashboard/${shot.name}-dark.png`} alt={shot.alt} width={1440} height={900} loading="lazy" className="hidden h-auto w-full dark:block" />
              <figcaption className="p-3 text-sm text-lynq-muted">{shot.caption}</figcaption>
            </figure>
          ))}
        </div>
        <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <Link href="/docs/operate/monitoring" className="text-lynq-primary underline-offset-4 hover:underline">Monitoring →</Link>
          <Link href="/docs/operate/runbooks" className="text-lynq-primary underline-offset-4 hover:underline">Alert runbooks →</Link>
          <Link href="/docs/operate/dashboard" className="text-lynq-primary underline-offset-4 hover:underline">Dashboard →</Link>
        </div>
      </Section>

      {/* 7. Examples */}
      <Section id="examples" eyebrow="Examples" title="What people build with it.">
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {examples.map((e) => {
            const summary = LANDING_EXAMPLE_SUMMARIES[e.slugs[0]] ?? e.data.description;
            return (
              <li key={e.url}>
                <Link href={e.url} className="block h-full rounded-xl border border-lynq-border bg-lynq-surface p-5 transition-colors hover:border-lynq-primary">
                  <span className="block font-semibold text-balance">{e.slugs[0] === 'developer-sandboxes' ? 'Developer Sandboxes' : e.data.title}</span>
                  {summary ? <span className="mt-2 block text-sm text-pretty text-lynq-muted">{summary}</span> : null}
                </Link>
              </li>
            );
          })}
        </ul>
        <Link href="/examples" className="mt-6 inline-block text-sm text-lynq-primary underline-offset-4 hover:underline">
          All examples →
        </Link>
      </Section>

      {/* 8. Get started */}
      <section aria-labelledby="start-title" className="border-t border-lynq-border bg-lynq-surface">
        <div className="mx-auto w-full max-w-3xl px-4 py-20 text-center">
          <h2 id="start-title" className="text-3xl font-semibold tracking-tight">Start with one table.</h2>
          <p className="mx-auto mt-4 max-w-prose text-pretty text-lynq-muted">
            Install Lynq with Helm, connect a LynqHub to a table, and apply a LynqForm. The Local Quick Start takes about 10 minutes.
          </p>
          <CopyCommand command={INSTALL} label="Copy the Helm install command" className="mx-auto mt-8 max-w-2xl text-left" />
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link href="/docs/quickstart" className="rounded-full bg-lynq-primary px-5 py-2.5 text-sm font-medium text-[var(--lynq-primary-foreground)] hover:opacity-90">
              Local Quick Start →
            </Link>
            <a href={githubUrl} className="rounded-full border border-lynq-border px-5 py-2.5 text-sm font-medium hover:border-lynq-primary">
              View on GitHub
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
