import Link from 'next/link';
import Image from 'next/image';
import type { Metadata } from 'next';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import { ServerCodeBlock } from 'fumadocs-ui/components/codeblock.rsc';
import { Illustration } from '@/components/illustration';
import { JsonLd } from '@/components/json-ld';
import { CopyCommand } from '@/components/landing/copy-command';
import { repoFile } from '@/lib/repo';
import { examplesSource } from '@/lib/source';
import { appName, definition, githubUrl, siteUrl } from '@/lib/shared';

// Copy comes from website/POSITIONING.md. Inputs come from examples/customer-web.
const HEADLINE = 'Your database already knows what should run.';
const SUBHEADLINE =
  'Lynq turns each row into a complete set of Kubernetes resources, keeps it in sync as the row changes, and cleans it up when the row goes away — without writing a controller.';
const INSTALL = 'helm repo add lynq https://k8s-lynq.github.io/lynq\nhelm install lynq lynq/lynq -n lynq-system --create-namespace';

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
  const sql = repoFile('examples/customer-web/rows.sql');
  const hub = repoFile('examples/customer-web/lynqhub.yaml');
  const form = repoFile('examples/customer-web/lynqform.yaml');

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

      {/* 1. Hero */}
      <section className="mx-auto grid w-full max-w-6xl gap-12 px-4 pt-16 pb-12 md:pt-24 lg:grid-cols-[1fr_1.1fr] lg:items-center">
        <div className="min-w-0">
          <p className="font-mono text-xs uppercase tracking-widest text-lynq-primary">Infrastructure as Data</p>
          <h1 className="mt-4 text-4xl font-semibold tracking-tight md:text-5xl">{HEADLINE}</h1>
          <p className="mt-6 text-lg text-lynq-muted">{SUBHEADLINE}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/docs/quickstart"
              className="rounded-full bg-lynq-primary px-5 py-2.5 text-sm font-medium text-[var(--lynq-primary-foreground)] hover:opacity-90"
            >
              Get started →
            </Link>
            <Link href="/docs/try" className="rounded-full border border-lynq-border px-5 py-2.5 text-sm font-medium hover:border-lynq-primary">
              Try it in your browser
            </Link>
            <Link href="/docs/why" className="rounded-full px-5 py-2.5 text-sm font-medium text-lynq-muted hover:text-lynq-fg">
              Why Lynq?
            </Link>
          </div>
          <CopyCommand command={INSTALL} label="Copy the Helm install command" className="mt-8" />
        </div>
        <div className="min-w-0">
          <Tabs items={['1 · Rows', '2 · LynqHub', '3 · LynqForm', '4 · What Lynq creates']}>
            <Tab value="1 · Rows">
              <ServerCodeBlock code={sql} lang="sql" codeblock={{ title: 'examples/customer-web/rows.sql' }} />
            </Tab>
            <Tab value="2 · LynqHub">
              <ServerCodeBlock code={hub} lang="yaml" codeblock={{ title: 'examples/customer-web/lynqhub.yaml' }} />
            </Tab>
            <Tab value="3 · LynqForm">
              <ServerCodeBlock code={form} lang="yaml" codeblock={{ title: 'examples/customer-web/lynqform.yaml' }} />
            </Tab>
            <Tab value="4 · What Lynq creates">
              <Illustration id="lynq-loop" />
            </Tab>
          </Tabs>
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
          <figure className="overflow-hidden rounded-xl border border-lynq-border">
            <Image
              src="/blog-assets/dashboard-topology-view.png"
              alt="Lynq Dashboard topology view of 1 LynqHub, 2 LynqForms and 10 LynqNodes, all green. One node is expanded to show the resources it owns — KafkaTopics, a Deployment, a Service, an Ingress and a Job — and an orphaned Job is listed on its own."
              width={3084}
              height={2002}
              className="h-auto w-full"
            />
            <figcaption className="p-3 text-sm text-lynq-muted">Topology view: Hub → Form → Node.</figcaption>
          </figure>
          <figure className="overflow-hidden rounded-xl border border-lynq-border">
            <Image
              src="/blog-assets/dashboard-topology-problem.png"
              alt="Lynq Dashboard in Problem Mode reporting 2 problems: the core-api LynqForm (4 of 5 nodes ready) and its one failing LynqNode are outlined in red, and every healthy object is dimmed."
              width={3084}
              height={2002}
              className="h-auto w-full"
            />
            <figcaption className="p-3 text-sm text-lynq-muted">Problem Mode: only the nodes that need attention.</figcaption>
          </figure>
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
