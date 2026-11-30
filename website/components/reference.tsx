import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ServerCodeBlock } from 'fumadocs-ui/components/codeblock.rsc';
import { alerts, conditionReasons, crdFields, events, metrics, templateFunctions, type CrdKind } from '@/lib/reference';
import { InlineMarkdown } from '@/components/inline-markdown';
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
    {children ?? 'Generated from'}{' '}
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

export function MetricsTable() {
  return (
    <>
      <Table>
        <thead>
          <tr>
            <th>Metric</th>
            <th>Type</th>
            <th>Labels</th>
            <th>Description</th>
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
              <td>{m.help}</td>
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
            <th>Alert</th>
            <th>Severity</th>
            <th>Fires when</th>
            <th>For</th>
          </tr>
        </thead>
        <tbody>
          {list.map((a) => (
            <tr key={a.name}>
              <td>
                <a href={`/docs/operate/runbooks#${a.name.toLowerCase()}`}>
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
            <th>Reason</th>
            <th>On</th>
            <th>What it means</th>
            <th>What to do</th>
          </tr>
        </thead>
        <tbody>
          {conditionReasons().map((c) => (
            <tr key={c.reason} id={`reason-${c.reason.toLowerCase()}`}>
              <td>
                <Code>{c.reason}</Code>
                {c.emitted === false ? <span className="block text-xs text-fd-muted-foreground">not emitted</span> : null}
              </td>
              <td className="whitespace-nowrap">
                <Code>{c.condition}</Code>
              </td>
              <td>
                <InlineMarkdown text={c.meaning} />
              </td>
              <td>
                <InlineMarkdown text={c.action} />
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Source path="internal/status/manager.go">Reasons from</Source>
    </>
  );
}

export function EventsTable() {
  return (
    <>
      <Table>
        <thead>
          <tr>
            <th>Reason</th>
            <th>Type</th>
            <th>Recorded by</th>
            <th>Message</th>
          </tr>
        </thead>
        <tbody>
          {events().map((e) => (
            <tr key={e.reason}>
              <td>
                <Code>{e.reason}</Code>
              </td>
              <td>{e.type}</td>
              <td>{e.on}</td>
              <td>{e.message || <span className="text-fd-muted-foreground">built at runtime</span>}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Source path="internal">Every reason recorded in</Source>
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
            <th>Field</th>
            <th>Type</th>
            <th>Description</th>
          </tr>
        </thead>
        <tbody>
          {fields.map((f) => (
            <tr key={f.path} id={`field-${f.path.replace(/[^a-zA-Z0-9]+/g, '-')}`}>
              <td>
                <Path path={f.path} />
                {f.required && <span className="ml-1 text-xs font-medium text-fd-primary">required</span>}
              </td>
              <td>
                <Code>{f.type}</Code>
              </td>
              <td>
                {f.sameAs ? (
                  <>
                    Same fields as <Path path={f.sameAs} />.{' '}
                  </>
                ) : null}
                {f.description}
                {f.enum && (
                  <>
                    {' '}
                    One of{' '}
                    {f.enum.map((e, i) => (
                      <span key={e}>
                        {i > 0 && ', '}
                        <Code>{e}</Code>
                      </span>
                    ))}
                    .
                  </>
                )}
                {f.default !== undefined && (
                  <>
                    {' '}
                    Default <Code>{f.default}</Code>.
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
            <th>Function</th>
            <th>What it does</th>
          </tr>
        </thead>
        <tbody>
          {templateFunctions().map((f) => (
            <tr key={f.name}>
              <td>
                <Code>{f.name}</Code>
              </td>
              <td>{f.doc}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Source path="internal/template/engine.go">Lynq&apos;s additions on top of all sprig functions. Generated from</Source>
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
      <ServerCodeBlock code={text} lang="plaintext" codeblock={{ title: title ?? 'Terminal' }} />
      <Source path="website/scripts/capture/capture.sh">
        Real output: Lynq {meta.appVersion} on Kubernetes {meta.kubernetes}, captured by
      </Source>
    </>
  );
}

/** `lynq render` on examples/customer-web: the rows file and the CLI's real output (scripts/render-examples.mjs). */
export function CliExample({ part }: { part: 'csv' | 'output' }) {
  const { cli } = siteRender();
  if (part === 'csv') return <ServerCodeBlock code={cli.csv.trimEnd()} lang="csv" codeblock={{ title: 'rows.csv' }} />;
  return (
    <>
      <ServerCodeBlock code={`$ ${cli.command}\n${cli.output.trimEnd()}`} lang="plaintext" codeblock={{ title: 'Terminal' }} />
      <Source path="website/scripts/render-examples.mjs">Real output of the CLI, regenerated on every site build by</Source>
    </>
  );
}
