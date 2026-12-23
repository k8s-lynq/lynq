'use client';

import { useT } from '@/components/i18n/locale';
import Image from 'next/image';
import type { CSSProperties, ReactNode, Ref } from 'react';
import type { DemoDatasource } from '@/lib/sim/customers';
import type { SessionProps } from '@/components/repl/use-session';
import { useCluster, type ClusterHeroHandle, type Line } from './cluster-hero-state';
import css from './cluster-hero.module.css';

const SOURCES = [
  { id: 'mysql', image: '/mysql-icon.svg', name: 'MySQL' },
  { id: 'postgresql', image: '/hero/postgresql.svg', name: 'PostgreSQL' },
  { id: 'sqlite', image: '/hero/sqlite.svg', name: 'SQLite' },
] as const;

interface ClusterHeroProps extends Pick<SessionProps, 'schema' | 'seed' | 'prerendered' | 'syncInterval'> {
  ref: Ref<ClusterHeroHandle>;
  /** Undefined until the opening one is chosen: its button would move the others. */
  datasource?: DemoDatasource;
  onSelectDatasource: (source: DemoDatasource) => void;
  /** False while the hero is out of view: the picture stands still. */
  running: boolean;
  /** The headline, above the picture. */
  children: ReactNode;
}

/** The landing hero: the text, and the terminal's session as three layers (database, Lynq, Kubernetes). */
export function ClusterHero({ ref, schema, seed, prerendered, syncInterval, datasource, onSelectDatasource, running, children }: ClusterHeroProps) {
  const t = useT();
  const { lines, more } = useCluster({ ref, schema, seed, prerendered, running });
  const picture = {
    lines, schema, syncInterval,
    bool: (on: boolean) => (datasource === 'postgresql' ? (on ? 't' : 'f') : on ? '1' : '0'),
    more: more > 0 && t('+{n} more', { n: more }),
    database: (
      <div className={css.head} style={{ visibility: datasource ? undefined : 'hidden' }}>
        {SOURCES.map(({ id, image, name }) => (
          <button key={id} type="button" data-source={id} aria-pressed={id === datasource} aria-label={t('Switch the demo to {source}', { source: name })} title={name} onClick={() => onSelectDatasource(id)}>
            <Image src={image} width={22} height={22} alt="" />
            {id === datasource && <strong>{name}</strong>}
          </button>
        ))}
        <span className={css.detail}>{schema.table}</span>
      </div>
    ),
  };
  return (
    <section aria-label={t('Infrastructure as Data')} className={css.hero}>
      {children}
      <figure className={css.figure}>
        <Wide {...picture} />
        <Tall {...picture} />
        <figcaption className="sr-only">
          {t('Each active row in the customers table has a LynqNode in Lynq and a pod in the Kubernetes cluster. The picture follows the commands in the terminal below.')}
        </figcaption>
      </figure>
    </section>
  );
}

interface PictureProps {
  lines: Line[];
  more: ReactNode;
  schema: SessionProps['schema'];
  syncInterval: string;
  bool: (on: boolean) => string;
  database: ReactNode;
}

const attributes = ({ id, on, node, pod }: Line) => ({ 'data-row': id, 'data-on': on, 'data-node': node ? (node.removing ? 'out' : 'in') : 'none', 'data-pod': pod?.state ?? 'none' });

function Head({ logo, name, children }: { logo: string; name: string; children?: ReactNode }) {
  return <div aria-hidden className={css.head}><Image src={logo} width={22} height={22} alt="" /><strong>{name}</strong><span className={css.detail}>{children}</span></div>;
}
function Cells({ id, row, on, bool }: Line & Pick<PictureProps, 'bool'>) {
  return row && <><b title={id}>{id}</b><span title={row.plan}>{row.plan}</span><em>{bool(on)}</em></>;
}
function Node({ name, ready, failed }: NonNullable<Line['node']>) {
  return <div className={css.node} data-failed={failed}><Image src="/logo-128.png" width={18} height={18} alt="" /><b title={name}>{name}</b><span>{ready}</span></div>;
}
function PodName({ pod, app }: NonNullable<Line['pod']>) {
  return <span className={css.name} title={pod}><b>{app}</b><span>{pod.slice(app.length)}</span></span>;
}

/** Side by side, one line per customer. */
function Wide({ lines, more, schema: { activeColumn, hubName, formName, namespace }, syncInterval, bool, database }: PictureProps) {
  return (
    <div className={css.wide}>
      <div className={`${css.plane} ${css.database}`} /><div className={`${css.plane} ${css.kubernetes}`} /><div className={`${css.plane} ${css.lynq}`} />
      <div className={css.grid}>
        <div className={css.inDatabase}>{database}</div>
        <div className={css.inLynq}><Head logo="/logo-128.png" name="Lynq">LynqForm <b>{formName}</b></Head></div>
        <div className={css.inKubernetes}><Head logo="/k8s-logo.svg" name="Kubernetes"><i>$</i> watch kubectl get pods</Head></div>
      </div>
      <div aria-hidden className={`${css.grid} ${css.heads}`}>
        <div className={`${css.inDatabase} ${css.cells}`}><span>id</span><span>plan</span><span>{activeColumn}</span></div>
        <div className={css.inLynq}><span className={css.hubName}>LynqHub <b>{hubName}</b> {syncInterval}</span><span className={css.nodeName}>LynqNode</span></div>
        <div className={css.inKubernetes}>
          {lines.some(({ pod }) => pod)
            ? <div className={css.columns}><span>NAME</span><span>READY</span><span>STATUS</span><span>RESTARTS</span><span>AGE</span></div>
            : <div className={css.none}>No resources found in {namespace} namespace.</div>}
          {/* Where the columns have no room, the command that prints only names. */}
          <div className={css.names}><i>$</i> watch kubectl get pods -o name</div>
        </div>
      </div>
      <div aria-hidden className={css.body}>
        <i className={css.rail} style={{ '--rows': lines.length } as CSSProperties} />
        {lines.map((line) => (
          <div key={line.id} className={`${css.grid} ${css.line}`} {...attributes(line)}>
            <div className={`${css.inDatabase} ${css.cells}`}><Cells {...line} bool={bool} /><i className={css.leaves} /></div>
            <div className={css.inLynq}>
              <i className={css.port} /><i className={css.reads} /><i className={css.hub} /><i className={css.renders} />
              {line.node && <Node {...line.node} />}
              <i className={css.applies} />
            </div>
            <div className={css.inKubernetes}>
              <i className={css.arrives} /><i className={css.dot} />
              {line.pod && <div className={css.columns}><PodName {...line.pod} /><span>{line.pod.ready}</span><span>{line.pod.status}</span><span>0</span><span>{line.pod.age}</span></div>}
            </div>
          </div>
        ))}
        <div className={css.more}>{more}</div>
      </div>
    </div>
  );
}

/** The phone: the layers from top to bottom, and the customer that changed last followed through them. */
function Tall({ lines, more, schema: { activeColumn, hubName, formName, namespace }, syncInterval, bool, database }: PictureProps) {
  const index = Math.max(0, lines.findIndex((l) => l.followed));
  const line = lines.at(index);
  const { id, node, pod } = line ?? {};
  return (
    <div className={css.tall} style={{ '--at': index } as CSSProperties} {...(line ? attributes(line) : { 'data-on': false, 'data-node': 'none', 'data-pod': 'none' })}>
      <div className={`${css.plane} ${css.database}`}>
        {database}
        <div aria-hidden className={`${css.cells} ${css.heads}`}><span>id</span><span>plan</span><span>{activeColumn}</span></div>
        {lines.map((l) => <div aria-hidden key={l.id} className={css.cells} data-on={l.on} data-followed={l.id === id}><Cells {...l} bool={bool} /></div>)}
        <div aria-hidden className={css.more}>{more}</div>
      </div>
      <div className={`${css.plane} ${css.kubernetes}`}>
        <Head logo="/k8s-logo.svg" name="Kubernetes" />
        <div aria-hidden className={css.command}><i>$</i> watch kubectl get pods</div>
        <div aria-hidden className={css.pod}>
          {pod && <><PodName {...pod} /><div><span>{pod.ready}</span><span>{pod.status}</span><span>0</span><span>{pod.age}</span></div></>}
          {!lines.some((l) => l.pod) && <div className={css.none}>No resources found in {namespace} namespace.</div>}
        </div>
      </div>
      <div className={`${css.plane} ${css.lynq}`}>
        <Head logo="/logo-128.png" name="Lynq">LynqForm <b>{formName}</b></Head>
        <div aria-hidden className={css.heads}>LynqHub <b>{hubName}</b> {syncInterval}</div>
        <div aria-hidden className={css.place}>{node && <Node {...node} />}</div>
      </div>
      <div key={id} aria-hidden><i className={css.down} /><i className={css.up} /><i className={css.port} /><i className={css.dot} /></div>
    </div>
  );
}
