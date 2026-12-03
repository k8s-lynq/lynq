import Link from 'next/link';
import type { Metadata } from 'next';
import { Illustration } from '@/components/illustration';
import { JsonLd } from '@/components/json-ld';
import { CopyCommand } from '@/components/landing/copy-command';
import { LynqRepl } from '@/components/repl/lynq-repl';
import { replProps } from '@/lib/rendered';
import { examplesSource } from '@/lib/source';
import { appName, definition, githubUrl, siteUrl } from '@/lib/shared';

// Copy comes from website/POSITIONING.md. Inputs come from examples/customer-web.
const HEADLINE = 'Your database already knows what should run.';
const SUBHEADLINE =
  'Lynq turns each row into a complete set of Kubernetes resources, keeps it in sync as the row changes, and cleans it up when the row goes away — without writing a controller.';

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

const INSTALL = 'helm repo add lynq https://k8s-lynq.github.io/lynq\nhelm install lynq lynq/lynq -n lynq-system --create-namespace --set namespace.create=false';

export const metadata: Metadata = {
  title: { absolute: `${appName} — Infrastructure as Data for Kubernetes` },
  description: definition,
  alternates: { canonical: '/' },
  openGraph: { images: [{ url: '/og-image.png', width: 2400, height: 1260, alt: 'Lynq — Infrastructure as Data for Kubernetes' }] },
};

function Section({ id, eyebrow, title, lede, children }: {
  id: string; eyebrow: string; title: string; lede?: string; children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-title`} className="mx-auto w-full max-w-6xl px-4 py-20 md:py-24">
      <p className="font-mono text-xs uppercase tracking-widest text-lynq-primary">{eyebrow}</p>
      <h2 id={`${id}-title`} className="mt-3 max-w-3xl text-3xl font-semibold tracking-tight md:text-4xl">
        {title}
      </h2>
      {lede ? <p className="mt-4 max-w-2xl text-lg text-lynq-muted">{lede}</p> : null}
      <div className="mt-10">{children}</div>
    </section>
  );
}

const LOOP = [
  { step: 'Insert a row', detail: 'INSERT INTO customers … active = TRUE', how: 'The LynqHub reads it on its next sync (default every 30s).', href: '/docs/concepts/how-it-works' },
  { step: 'Lynq applies the resources', detail: 'LynqNode acme-web → Deployment, Service', how: 'Server-Side Apply in dependency order (dependIds).', href: '/docs/concepts/dependencies' },
  { step: 'They become Ready', detail: 'Ready=True on the LynqNode', how: 'Each resource is checked with its kind’s readiness rule, with a timeout.', href: '/docs/concepts/dependencies' },
  { step: 'Someone edits one by hand', detail: 'kubectl edit deployment acme-web', how: 'Watches and a periodic re-apply put the template’s values back.', href: '/docs/concepts/lifecycle' },
  { step: 'Deactivate the row', detail: 'UPDATE customers SET active = FALSE', how: 'The LynqNode is deleted and its resources are cleaned up — or kept, with deletionPolicy: Retain.', href: '/docs/concepts/policies' },
];

const CONTRASTS = [
  { title: 'A script or CI job per change', body: 'Runs once and forgets. Lynq keeps reconciling: drift is reverted and deleted rows are cleaned up.' },
  { title: 'Helm releases per customer', body: 'One release per row to install, upgrade and delete. With Lynq the row is the release; a template change rolls out gradually with maxSkew.' },
  { title: 'Your own operator', body: 'A controller, CRDs, RBAC and upgrades to own forever. Lynq is that operator, with lifecycle policies, metrics and runbooks included.' },
];

export default async function HomePage() {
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

      {/* 1. Hero. One centred column the eye reads top to bottom — what Lynq is, what to click — then
          the session at full width, then the next step for a real cluster, aligned to the same width. */}
      <section className="relative mx-auto w-full max-w-6xl px-4 pt-10 pb-16 md:pt-12">
        <div
          aria-hidden
          className="hero-glow pointer-events-none absolute inset-x-0 top-72 -z-10 mx-auto h-[420px] max-w-4xl rounded-full bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--lynq-primary)_26%,transparent),transparent)] blur-3xl"
        />

        <div className="mx-auto flex max-w-3xl flex-col items-center text-center">
          <p className="hero-rise inline-flex items-center gap-2 rounded-full border border-lynq-border bg-lynq-surface px-3 py-1 font-mono text-[11px] uppercase tracking-widest text-lynq-primary">
            <span aria-hidden className="size-1.5 rounded-full bg-lynq-primary" />
            Infrastructure as Data
          </p>
          <h1 aria-label={HEADLINE} className="relative z-10 mt-4 text-4xl font-semibold tracking-tight text-balance sm:text-5xl lg:text-6xl">
            {HEADLINE.split(' ').map((word, i) => (
              <span key={i} aria-hidden className="hero-word" style={{ animationDelay: `${0.08 + i * 0.07}s` }}>
                {word}
                {'\u00a0'}
              </span>
            ))}
          </h1>
          <p className="hero-rise mt-4 max-w-2xl text-base text-pretty text-lynq-muted sm:text-lg" style={{ animationDelay: '0.45s' }}>
            {SUBHEADLINE}
          </p>
          <div className="hero-rise mt-6 flex flex-wrap justify-center gap-3" style={{ animationDelay: '0.6s' }}>
            <Link
              href="/docs/quickstart"
              className="rounded-full bg-lynq-primary px-5 py-2.5 text-sm font-medium text-[var(--lynq-primary-foreground)] hover:opacity-90"
            >
              Get started →
            </Link>
            <Link href="/playground" className="rounded-full border border-lynq-border bg-lynq-surface px-5 py-2.5 text-sm font-medium hover:border-lynq-primary">
              Try it in your browser
            </Link>
            <Link href="/docs/why" className="rounded-full px-4 py-2.5 text-sm font-medium text-lynq-muted hover:text-lynq-fg">
              Why Lynq?
            </Link>
          </div>
        </div>

        <div className="hero-window mt-10" style={{ animationDelay: '0.3s' }}>
          <LynqRepl variant="hero" script={HERO_SCRIPT} tryHref="/playground" {...replProps()} />
        </div>

        {/* After watching it: the same thing on a real cluster, aligned to the terminal above. */}
        <div className="hero-rise mt-6 rounded-xl border border-lynq-border bg-lynq-surface p-4 md:p-5" style={{ animationDelay: '0.8s' }}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
            <p className="text-sm text-lynq-muted">
              <span className="mr-2 font-mono text-[11px] uppercase tracking-widest text-lynq-primary">Run it on your cluster</span>
              Needs Kubernetes 1.28+ and{' '}
              <Link href="/docs/install" className="text-lynq-fg underline-offset-2 hover:underline">
                cert-manager
              </Link>
              .
            </p>
            <Link href="/docs/quickstart" className="text-sm font-medium text-lynq-primary underline-offset-2 hover:underline">
              Then follow the Quick Start →
            </Link>
          </div>
          <div className="lynq-term mt-3 min-w-0 rounded-lg [&>div]:border-lynq-border [&>div]:bg-transparent [&_code]:text-[12.5px]">
            <CopyCommand command={INSTALL} label="Copy the Helm install command" />
          </div>
        </div>
      </section>

      {/* 3. The Lynq loop */}
      <Section
        id="loop"
        eyebrow="How it works"
        title="Change a row. The cluster follows."
        lede="One loop, from insert to cleanup. Each step links to the page that explains it."
      >
        <div className="mb-10">
          <Illustration id="lynq-loop" />
        </div>
        <ol className="grid gap-4 md:grid-cols-5">
          {LOOP.map((s, i) => (
            <li key={s.step} className="flex flex-col rounded-xl border border-lynq-border bg-lynq-surface p-5">
              <span className="font-mono text-xs text-lynq-primary">{String(i + 1).padStart(2, '0')}</span>
              <span className="mt-2 font-semibold">{s.step}</span>
              <code className="mt-2 rounded bg-lynq-surface-muted px-2 py-1 font-mono text-xs text-lynq-muted">{s.detail}</code>
              <span className="mt-3 flex-1 text-sm text-lynq-muted">{s.how}</span>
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
            <div key={c.title} className="rounded-xl border border-lynq-border bg-lynq-surface p-6">
              <h3 className="font-semibold">{c.title}</h3>
              <p className="mt-2 text-sm text-lynq-muted">{c.body}</p>
            </div>
          ))}
        </div>
        <p className="mt-6 text-sm text-lynq-muted">
          Lynq is not the right tool for everything.{' '}
          <Link href="/docs/why" className="text-lynq-primary underline underline-offset-4">
            See when it fits and what it does not do
          </Link>
          .
        </p>
      </Section>

      {/* 5. Safe at hundreds of rows */}
      <Section
        id="scale"
        eyebrow="Safe at scale"
        title="A template change does not hit every row at once."
        lede="maxSkew lets only a few LynqNodes update at a time. One that is not Ready holds its slot, so the rollout waits for it."
      >
        <Illustration id="rollout-maxskew" />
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
        title="Know when it breaks, and what to do."
        lede="Every failure state has a metric, an alert and a runbook that says what to do. The Lynq Dashboard shows every Hub, Form and Node and highlights the ones that need you."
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
        <ul className="grid gap-4 md:grid-cols-3">
          {examples.map((e) => (
            <li key={e.url}>
              <Link href={e.url} className="block h-full rounded-xl border border-lynq-border bg-lynq-surface p-5 transition-colors hover:border-lynq-primary">
                <span className="font-semibold">{e.data.title}</span>
                {e.data.description ? <span className="mt-2 block text-sm text-lynq-muted">{e.data.description}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
        <Link href="/examples" className="mt-6 inline-block text-sm text-lynq-primary underline-offset-4 hover:underline">
          All examples →
        </Link>
      </Section>

      {/* 8. Get started */}
      <section aria-labelledby="start-title" className="border-t border-lynq-border bg-lynq-surface">
        <div className="mx-auto w-full max-w-3xl px-4 py-20 text-center">
          <h2 id="start-title" className="text-3xl font-semibold tracking-tight">Start with one table.</h2>
          <p className="mt-4 text-lynq-muted">
            Install Lynq with Helm, point a LynqHub at a table, and apply a LynqForm. The Quick Start does it on a local cluster in about five minutes.
          </p>
          <CopyCommand command={INSTALL} label="Copy the Helm install command" className="mx-auto mt-8 max-w-2xl text-left" />
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link href="/docs/quickstart" className="rounded-full bg-lynq-primary px-5 py-2.5 text-sm font-medium text-[var(--lynq-primary-foreground)] hover:opacity-90">
              Quick Start →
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
