import type { Metadata } from 'next';
import { getNotices, type NoticeEntry } from '@/lib/notices';
import { feedLink } from '@/lib/shared';

export const metadata: Metadata = {
  title: 'Third-party notices',
  description:
    'Licenses and NOTICE files of the third-party code lynq.sh redistributes: the npm packages its pages and Playground are built from, and the Go modules compiled into the Playground engine.',
  alternates: { canonical: '/notices', types: feedLink },
};

const link = 'text-lynq-primary underline-offset-2 hover:underline';

function PackageTable({ entries }: { entries: NoticeEntry[] }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-lynq-muted">
          <tr className="border-b border-lynq-border">
            <th className="py-2 pr-4 font-medium">Package</th>
            <th className="py-2 pr-4 font-medium">Version</th>
            <th className="py-2 font-medium">License</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((p) => (
            <tr key={`${p.name}@${p.version}`} className="border-b border-lynq-border align-top">
              <td className="py-2 pr-4 font-mono text-xs break-all">
                {p.url ? (
                  <a href={p.url} className={link}>
                    {p.name}
                  </a>
                ) : (
                  p.name
                )}
                {p.notices.length ? (
                  <>
                    {' '}
                    <a href={`#notice-${slug(p.name)}`} className="text-lynq-muted hover:text-lynq-fg">
                      (NOTICE)
                    </a>
                  </>
                ) : null}
              </td>
              <td className="py-2 pr-4 font-mono text-xs">{p.version}</td>
              <td className="py-2 text-xs">
                {p.licenseIds.length
                  ? p.licenseIds.map((id, i) => (
                      <span key={id}>
                        {i > 0 ? ', ' : null}
                        <a href={`#license-${id}`} className={link}>
                          {p.license || 'license text'}
                        </a>
                      </span>
                    ))
                  : `${p.license} (the package ships no license file)`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const slug = (name: string) => name.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '');

export default function NoticesPage() {
  const { npm, go, texts } = getNotices();
  const withNotice = [...npm, ...go].filter((p) => p.notices.length);
  // Each distinct license text once, with the packages that ship it.
  const users = new Map<string, string[]>();
  for (const p of [...npm, ...go]) {
    for (const id of p.licenseIds) users.set(id, [...(users.get(id) ?? []), `${p.name} ${p.version}`]);
  }
  return (
    <div id="nd-page" className="mx-auto w-full max-w-4xl px-4 py-16">
      <h1 className="text-4xl font-semibold tracking-tight">Third-party notices</h1>
      <p className="mt-3 text-lynq-muted">
        Lynq itself is under the Apache 2.0 License. This site also serves code written by others:
        the npm packages its pages are built from, including{' '}
        <a href="https://github.com/ngrok/webernetes" className={link}>
          Webernetes
        </a>{' '}
        and{' '}
        <a href="https://github.com/sql-js/sql.js" className={link}>
          sql.js
        </a>{' '}
        in the Playground, and the Go modules compiled into the Playground&apos;s engine. Their
        licenses and NOTICE files are below, copied from each package. The list is generated from
        the site&apos;s dependencies on every build, and is also available as{' '}
        <a href="/third-party-notices.txt" className={link}>
          plain text
        </a>
        .
      </p>

      <h2 className="mt-12 text-2xl font-semibold tracking-tight">NOTICE files</h2>
      {withNotice.map((p) => (
        <section key={p.name} id={`notice-${slug(p.name)}`} className="mt-6 scroll-mt-24">
          <h3 className="font-mono text-sm font-semibold">
            {p.name} {p.version}
          </h3>
          {p.notices.map((n, i) => (
            <pre key={i} className="mt-2 overflow-x-auto rounded-md border border-lynq-border p-4 text-xs whitespace-pre-wrap">
              {n}
            </pre>
          ))}
        </section>
      ))}

      <h2 className="mt-12 text-2xl font-semibold tracking-tight">npm packages</h2>
      <p className="mt-2 text-sm text-lynq-muted">
        The production dependency tree of the site. It can include a package used only to build it.
      </p>
      <PackageTable entries={npm} />

      <h2 className="mt-12 text-2xl font-semibold tracking-tight">Go modules in the Playground engine</h2>
      <p className="mt-2 text-sm text-lynq-muted">
        Lynq&apos;s rendering code is compiled to WebAssembly together with these modules.
      </p>
      <PackageTable entries={go} />

      <h2 className="mt-12 text-2xl font-semibold tracking-tight">License texts</h2>
      {[...users.entries()].map(([id, pkgs]) => (
        <section key={id} id={`license-${id}`} className="mt-4 scroll-mt-24 rounded-md border border-lynq-border p-4">
          <p className="font-mono text-xs text-lynq-muted">{pkgs.join(', ')}</p>
          <pre className="mt-3 max-h-64 overflow-auto text-xs whitespace-pre-wrap">{texts[id]}</pre>
        </section>
      ))}
    </div>
  );
}
