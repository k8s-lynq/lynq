import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ServerCodeBlock } from 'fumadocs-ui/components/codeblock.rsc';
import { alerts, conditionReasons, crdFields, events, metrics, templateFunctions, type CrdKind } from '@/lib/reference';
import { InlineMarkdown } from '@/components/inline-markdown';
import { href, t } from '@/lib/i18n/server';
import { repoFile } from '@/lib/repo';
import { siteRender } from '@/lib/rendered';
import { githubUrl } from '@/lib/shared';

/**
 * Reference blocks generated from the operator's sources at build time (lib/reference.ts), and
 * terminal output captured from a real cluster (scripts/capture/capture.sh). Each one says where
 * it came from, so a reader can tell generated or captured content from prose.
 */

const Source = ({ path, children }: { path: string; children?: React.ReactNode }) => (
  <p className="mt-2 mb-6 text-xs text-fd-muted-foreground">
    {children ?? t('Generated from')}{' '}
    <a href={`${githubUrl}/blob/main/${path}`} className="font-mono">
      {path}
    </a>
  </p>
);

/** Same scroll container MDX tables get, so a wide table scrolls instead of spilling out. */
const Table = ({ children }: { children: React.ReactNode }) => (
  <div className="relative my-6 overflow-auto rounded-lg border border-fd-border prose-no-margin [&_table]:my-0">
    <table>{children}</table>
  </div>
);

/** A field path that may wrap after each dot, so the description column keeps its width. */
const Path = ({ path }: { path: string }) => (
  <code>
    {path.split('.').map((part, i) => (
      <span key={i}>
        {i > 0 && (
          <>
            .<wbr />
          </>
        )}
        {part}
      </span>
    ))}
  </code>
);

const Code = ({ children }: { children: React.ReactNode }) => <code className="whitespace-nowrap">{children}</code>;

/** A sentence whose {field} is an element: languages put it in different places. */
const Sentence = ({ text, field }: { text: string; field: React.ReactNode }) => {
  const [before, after] = text.split('{field}');
  return <>{before}{field}{after}</>;
};

export function MetricsTable() {
  return (
    <>
      <Table>
        <thead>
          <tr>
            <th>{t('Metric')}</th>
            <th>{t('Type')}</th>
            <th>{t('Labels')}</th>
            <th>{t('Description')}</th>
          </tr>
        </thead>
        <tbody>
          {metrics().map((m) => (
            <tr key={m.name}>
              <td>
                <Code>{m.name}</Code>
              </td>
              <td>{m.type}</td>
              <td>
                {m.labels.map((l, i) => (
                  <span key={l}>
                    {i > 0 && ', '}
                    <Code>{l}</Code>
                  </span>
                ))}
              </td>
              <td>{t(m.help)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Source path="internal/metrics/metrics.go" />
    </>
  );
}

const SEVERITY_ORDER = ['critical', 'warning', 'info'];

export function AlertsTable() {
  const list = [...alerts()].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  return (
    <>
      <Table>
        <thead>
          <tr>
            <th>{t('Alert')}</th>
            <th>{t('Severity')}</th>
            <th>{t('Fires when')}</th>
            <th>{t('For')}</th>
          </tr>
        </thead>
        <tbody>
          {list.map((a) => (
            <tr key={a.name}>
              <td>
                <a href={href(`/docs/operate/runbooks#${a.name.toLowerCase()}`)}>
                  <Code>{a.name}</Code>
                </a>
              </td>
              <td>{a.severity}</td>
              <td>
                <code>{a.expr}</code>
              </td>
              <td>{a.for ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Source path="config/prometheus/alerts.yaml" />
    </>
  );
}

export function ConditionsTable() {
  return (
    <>
      <Table>
        <thead>
          <tr>
            <th>{t('Reason')}</th>
            <th>{t('On')}</th>
            <th>{t('What it means')}</th>
            <th>{t('What to do')}</th>
          </tr>
        </thead>
        <tbody>
          {conditionReasons().map((c) => (
            <tr key={c.reason} id={`reason-${c.reason.toLowerCase()}`}>
              <td>
                <Code>{c.reason}</Code>
                {c.emitted === false ? <span className="block text-xs text-fd-muted-foreground">{t('not emitted')}</span> : null}
              </td>
              <td className="whitespace-nowrap">
                <Code>{c.condition}</Code>
              </td>
              <td>
                <InlineMarkdown text={t(c.meaning)} />
              </td>
              <td>
                <InlineMarkdown text={t(c.action)} />
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Source path="internal/status/manager.go">{t('Reasons from')}</Source>
    </>
  );
}

export function EventsTable() {
  return (
    <>
      <Table>
        <thead>
          <tr>
            <th>{t('Reason')}</th>
            <th>{t('Type')}</th>
            <th>{t('Recorded by')}</th>
            <th>{t('Message')}</th>
          </tr>
        </thead>
        <tbody>
          {events().map((e) => (
            <tr key={e.reason}>
              <td>
                <Code>{e.reason}</Code>
              </td>
              <td>{e.type}</td>
              <td>{t(e.on)}</td>
              <td>{e.message || <span className="text-fd-muted-foreground">{t('built at runtime')}</span>}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Source path="internal">{t('Every reason recorded in')}</Source>
    </>
  );
}

export function CrdFields({ kind, root = 'spec' }: { kind: CrdKind; root?: 'spec' | 'status' }) {
  const fields = crdFields(kind, root);
  const file = `config/crd/bases/operator.lynq.sh_${kind.toLowerCase()}s.yaml`;
  return (
    <>
      <Table>
        <thead>
          <tr>
            <th>{t('Field')}</th>
            <th>{t('Type')}</th>
            <th>{t('Description')}</th>
          </tr>
        </thead>
        <tbody>
          {fields.map((f) => (
            <tr key={f.path} id={`field-${f.path.replace(/[^a-zA-Z0-9]+/g, '-')}`}>
              <td>
                <Path path={f.path} />
                {f.required && <span className="ml-1 text-xs font-medium text-fd-primary">{t('required')}</span>}
              </td>
              <td>
                <Code>{f.type}</Code>
              </td>
              <td>
                {f.sameAs ? (
                  <>
                    <Sentence text={t('Same fields as {field}.')} field={<Path path={f.sameAs} />} />{' '}
                  </>
                ) : null}
                {f.description && t(f.description)}
                {f.enum && (
                  <>
                    {' '}
                    <Sentence text={t('One of {field}.')} field={f.enum.map((e, i) => <span key={e}>{i > 0 && ', '}<Code>{e}</Code></span>)} />
                  </>
                )}
                {f.default !== undefined && (
                  <>
                    {' '}
                    <Sentence text={t('Default {field}.')} field={<Code>{f.default}</Code>} />
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Source path={file} />
    </>
  );
}

export function TemplateFunctions() {
  return (
    <>
      <Table>
        <thead>
          <tr>
            <th>{t('Function')}</th>
            <th>{t('What it does')}</th>
          </tr>
        </thead>
        <tbody>
          {templateFunctions().map((f) => (
            <tr key={f.name}>
              <td>
                <Code>{f.name}</Code>
              </td>
              <td>{t(f.doc)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Source path="internal/template/engine.go">{t("Lynq's additions on top of all sprig functions. Generated from")}</Source>
    </>
  );
}

/** A file from the repository, shown as-is (e.g. examples/customer-web/lynqhub.yaml). */
export function RepoFile({ path, lang }: { path: string; lang?: string }) {
  return (
    <ServerCodeBlock code={repoFile(path).trimEnd()} lang={lang ?? path.split('.').pop() ?? 'text'} codeblock={{ title: path }} />
  );
}

const CAPTURE_DIR = join(process.cwd(), 'generated', 'capture');

/** Terminal output recorded by scripts/capture/capture.sh against a kind cluster. */
/** `from` shows an excerpt: the command line, "…", then everything from the first line starting with it. */
export function Captured({ name, title, from }: { name: string; title?: string; from?: string }) {
  const file = join(CAPTURE_DIR, `${name}.txt`);
  if (!existsSync(file)) throw new Error(`<Captured name="${name}">: run website/scripts/capture/capture.sh first`);
  let text = readFileSync(file, 'utf8').trimEnd();
  if (from) {
    const lines = text.split('\n');
    const at = lines.findIndex((l) => l.startsWith(from));
    if (at < 0) throw new Error(`<Captured name="${name}" from="${from}">: no line starts with it`);
    text = [lines[0], '…', ...lines.slice(at)].join('\n');
  }
  const meta = JSON.parse(readFileSync(join(CAPTURE_DIR, 'meta.json'), 'utf8')) as { appVersion: string; kubernetes: string };
  return (
    <>
      <ServerCodeBlock code={text} lang="plaintext" codeblock={{ title: title ?? t('Terminal') }} />
      <Source path="website/scripts/capture/capture.sh">
        {t('Real output: Lynq {version} on Kubernetes {kubernetes}, captured by', { version: meta.appVersion, kubernetes: meta.kubernetes })}
      </Source>
    </>
  );
}

/**
 * A captured `kubectl events` table, shown as one card per event so the message — the part that
 * says what broke — wraps instead of scrolling off the side. The data is the captured file, parsed
 * by the header's column positions; the raw output is one click away.
 */
export function CapturedEvents({ name }: { name: string }) {
  const file = join(CAPTURE_DIR, `${name}.txt`);
  if (!existsSync(file)) throw new Error(`<CapturedEvents name="${name}">: run website/scripts/capture/capture.sh first`);
  const raw = readFileSync(file, 'utf8').trimEnd();
  const [command, header, ...rows] = raw.split('\n');
  const cols = ['LAST SEEN', 'TYPE', 'REASON', 'OBJECT', 'MESSAGE'].map((c) => header.indexOf(c));
  if (cols.some((c) => c < 0)) throw new Error(`<CapturedEvents name="${name}">: not a kubectl events table`);
  const cell = (row: string, i: number) => row.slice(cols[i], i + 1 < cols.length ? cols[i + 1] : undefined).trim();
  // Repeats of one event (same reason and message, as kubectl prints them) are shown once.
  const seen = new Set<string>();
  const events = rows
    .map((r) => ({ age: cell(r, 0), type: cell(r, 1), reason: cell(r, 2), message: cell(r, 4) }))
    .filter((e) => {
      const key = `${e.reason}\u0000${e.message.replace(/\d+m?\d*s/g, '')}`;
      return seen.has(key) ? false : (seen.add(key), true);
    });
  const meta = JSON.parse(readFileSync(join(CAPTURE_DIR, 'meta.json'), 'utf8')) as { appVersion: string; kubernetes: string };
  return (
    <div className="my-6 not-prose">
      <p className="mb-2 font-mono text-xs text-fd-muted-foreground">{command}</p>
      <ul className="flex flex-col gap-2">
        {events.map((e, i) => {
          const warn = e.type === 'Warning';
          return (
            <li
              key={i}
              className="rounded-lg border bg-fd-card px-4 py-3"
              style={{ borderColor: warn ? 'color-mix(in oklab, var(--lynq-status-failed) 45%, transparent)' : undefined }}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="rounded-full border px-2 py-px text-[11px] font-semibold"
                  style={{
                    borderColor: warn ? 'var(--lynq-status-failed)' : 'var(--lynq-border)',
                    color: warn ? 'var(--lynq-status-failed)' : 'var(--lynq-foreground-muted)',
                  }}
                >
                  {e.type}
                </span>
                <code className="text-sm font-semibold">{e.reason}</code>
                <span className="ml-auto font-mono text-xs text-fd-muted-foreground">{e.age}</span>
              </div>
              <p className="mt-2 text-sm leading-relaxed break-words">{e.message}</p>
            </li>
          );
        })}
      </ul>
      <details className="mt-2 text-xs text-fd-muted-foreground">
        <summary className="cursor-pointer">{t('Raw output')}</summary>
        <ServerCodeBlock code={raw} lang="plaintext" codeblock={{ title: t('Terminal') }} />
      </details>
      <Source path="website/scripts/capture/capture.sh">
        {t('Real output: Lynq {version} on Kubernetes {kubernetes}, captured by', { version: meta.appVersion, kubernetes: meta.kubernetes })}
      </Source>
    </div>
  );
}

/**
 * A Dashboard screenshot taken by scripts/capture/capture.sh (part `dashboard`, Playwright against
 * the capture cluster), in the reader's theme: public/captures/dashboard/<name>-{light,dark}.png.
 * `alt` says what the screen shows, including its data (CONTENT.md § Visuals).
 */
export function DashboardShot({ name, alt }: { name: string; alt: string }) {
  const dir = join(process.cwd(), 'public', 'captures', 'dashboard');
  for (const theme of ['light', 'dark'])
    if (!existsSync(join(dir, `${name}-${theme}.png`)))
      throw new Error(`<DashboardShot name="${name}">: run ONLY="hero troubleshoot dashboard" website/scripts/capture/capture.sh first`);
  const meta = JSON.parse(readFileSync(join(CAPTURE_DIR, 'meta.json'), 'utf8')) as { appVersion: string; kubernetes: string };
  const img = 'w-full rounded-lg border border-fd-border';
  return (
    <figure className="not-prose my-6">
      {/* eslint-disable-next-line @next/next/no-img-element -- static export: no image optimizer */}
      <img src={`/captures/dashboard/${name}-light.png`} alt={alt} width={1440} height={900} loading="lazy" className={`${img} dark:hidden`} />
      {/* eslint-disable-next-line @next/next/no-img-element -- static export: no image optimizer */}
      <img src={`/captures/dashboard/${name}-dark.png`} alt={alt} width={1440} height={900} loading="lazy" className={`${img} hidden dark:block`} />
      <figcaption>
        <Source path="website/scripts/capture/dashboard.mjs">
          {t('Real screenshot: Lynq Dashboard {version} on Kubernetes {kubernetes}, taken by', { version: meta.appVersion, kubernetes: meta.kubernetes })}
        </Source>
      </figcaption>
    </figure>
  );
}

/** `lynq render` on examples/customer-web: the rows file and the CLI's real output (scripts/render-examples.mjs). */
export function CliExample({ part }: { part: 'csv' | 'output' }) {
  const { cli } = siteRender();
  if (part === 'csv') return <ServerCodeBlock code={cli.csv.trimEnd()} lang="csv" codeblock={{ title: 'rows.csv' }} />;
  return (
    <>
      <ServerCodeBlock code={`$ ${cli.command}\n${cli.output.trimEnd()}`} lang="plaintext" codeblock={{ title: t('Terminal') }} />
      <Source path="website/scripts/render-examples.mjs">{t('Real output of the CLI, regenerated on every site build by')}</Source>
    </>
  );
}
