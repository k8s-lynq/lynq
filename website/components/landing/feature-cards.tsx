import type { CSSProperties, ReactNode } from 'react';
import { Database, HardDrive, KeyRound, Unplug } from 'lucide-react';
import Link from '@/components/i18n/locale';
import { CardPlayer } from './card-player';
import css from './feature-cards.module.css';

type T = (s: string) => string;

/*
 * What happens to a customer's stack after sign-up, one change per card. The names, numbers and
 * states were read from a cluster that went through each change; the drawings are ours. Every card
 * is drawn finished here, and data-cue marks what card-timelines.ts moves when it plays.
 */

function Card({ id, title, body, link, scene, children, className = '', text = '' }: {
  id: string; title: [string, string]; body: string; link: [href: string, label: string]; scene: string;
  children: ReactNode; className?: string; text?: string;
}) {
  const anchor = id === 'release';
  return (
    <article data-feature={id} aria-labelledby={`card-${id}`} className={`${css.card} ${anchor ? css.anchor : 'border border-lynq-border bg-lynq-surface'} ${className}`}>
      <div className={`relative z-10 p-6 pb-5 md:p-8 md:pb-5 ${text}`}>
        <h3 id={`card-${id}`} className={`font-medium tracking-tight text-balance ${anchor ? 'text-2xl md:text-[32px] md:leading-[1.2]' : 'text-xl md:text-2xl'}`}>
          <span className={`block ${anchor ? 'text-white/80' : 'text-lynq-muted'}`}>{title[0]} </span>{title[1]}
        </h3>
        <p className={`mt-3 text-pretty ${anchor ? 'max-w-[25rem] text-white/85' : 'max-w-[44ch] text-lynq-muted'}`}>
          {body}{' '}
          <Link href={link[0]} className={`inline-block font-medium underline-offset-4 hover:underline ${anchor ? 'text-white' : 'text-lynq-primary'}`}>{link[1]}</Link>
        </p>
      </div>
      <div role="img" aria-label={scene} className={`${css.scene} ${css[id]}`}>
        <div aria-hidden className={css.stage}>{children}</div>
      </div>
    </article>
  );
}

const TENANTS = [['acme', 'pro'], ['beta', 'free'], ['delta', 'pro'], ['gamma', 'pro']];

function Quota({ name, grown = false }: { name: string; grown?: boolean }) {
  return (
    <div className={`${css.quota} ${grown ? css.quotaFront : css.quotaBack}`}>
      <b>{name}/quota</b>
      <p className={css.pods}>
        {grown ? <><span className={css.was} data-cue="quota-old">5</span><span data-cue="quota-new">20</span></> : 5}<small>pods</small>
      </p>
      <div className={css.slots}>
        {Array.from({ length: 20 }, (_, i) => <span key={i} className={i < 5 ? css.slot : css.free}>{grown && i >= 5 ? <i data-cue="slot" /> : null}</span>)}
      </div>
    </div>
  );
}

function Upgrade() {
  return (
    <>
      <table className={css.table}>
        <thead><tr><th>#</th><th><KeyRound size={13} className="mr-1.5 inline text-lynq-primary" />id</th><th>plan</th><th>active</th></tr></thead>
        <tbody>
          {TENANTS.map(([id, plan], i) => (
            <tr key={id} className={id === 'gamma' ? css.edited : ''}>
              <td>{i + 1}</td><td>{id}</td>
              <td>{id === 'gamma' ? <span className={css.edit}><span className={css.was} data-cue="plan-old">free</span>{[...plan].map((c, n) => <span key={n} data-cue="plan-new">{c}</span>)}<i data-cue="caret" /></span> : plan}</td>
              <td>True</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Quota name="beta" />
      <svg className={css.wire} width="456" height="500"><path pathLength={1} data-cue="wire" d="M196,242 V282" /></svg>
      <Quota name="gamma" grown />
    </>
  );
}

// The two that got the new image stand in front; the others follow in name order.
const HIT = ['shop-01', 'shop-13'];
const SHOPS = [...HIT, ...Array.from({ length: 30 }, (_, i) => `shop-${String(i + 1).padStart(2, '0')}`).filter((s) => !HIT.includes(s))];
// Those two stand further apart, so that neither hides what the other still runs.
const CELLS = [[0, -0.4], [0, 1.15], ...Array.from({ length: 48 }, (_, i) => [i % 8, Math.floor(i / 8)]).filter(([c, r]) => c > 0 || r > 1).sort((a, b) => a[0] + a[1] - b[0] - b[1])];

function Release() {
  return (
    <>
      <div className={css.plane}>
        <svg className={css.feed} width="200" height="700" viewBox="-100 0 200 700">
          <path pathLength={1} data-cue="path" d="M-42,640 V25 Q-42,-3 -14,-3 H4" /><path pathLength={1} data-cue="path" d="M-42,640 V208 Q-42,180 -14,180 H4" />
        </svg>
        {SHOPS.map((name, i) => (
          <div key={name} className={`${css.stack} ${i < 2 ? css.hit : ''}`} style={{ left: CELLS[i][0] * 150, top: CELLS[i][1] * 118 }}>
            <span className={css.slab} /><span className={css.slab} />
            {i < 2 ? (
              <>
                <span className={`${css.slab} ${css.running}`}><i><span className={css.dot} />1.28 Running</i></span>
                <span className={`${css.slab} ${css.stopped}`} data-cue="layer"><span className={css.starting} data-cue="starting" /><b>{name}</b><i data-cue="reason">ImagePullBackOff</i></span>
              </>
            ) : <span className={css.slab}><b>{name}</b><i>1.28 Running</i></span>}
          </div>
        ))}
      </div>
      <div className={`lynq-term ${css.window} ${css.source}`}>
        <div className={css.bar}><span className="size-2 rounded-full bg-kind-form" />lynqform.yaml</div>
        <pre>
          <span><em>rollout:</em></span><span>{'  '}<em>maxSkew:</em> 2</span>
          <span className="bg-rose-500/15 text-rose-300">- image: nginx:1.28</span>
          <span className="bg-emerald-500/15 text-emerald-300"><span data-cue="image">+ image: nginx:does-not-exist</span></span>
        </pre>
      </div>
    </>
  );
}

const NODES: [string, number][] = [['theta', -156], ['zeta', -120], ['acme', -84], ['beta', -48], ['delta', -12]];
const RADIUS = 300;
const at = (deg: number, r = RADIUS) => [Math.cos, Math.sin].map((f) => Math.round(f((deg * Math.PI) / 180) * r * 10) / 10);
const edge = (deg: number) => `M0,0 C${at(deg + 14, RADIUS * 0.35)} ${at(deg, RADIUS * 0.6)} ${at(deg)}`;

function Status() {
  const [x, y] = at(-84);
  return (
    <>
      <svg className={css.graph} width="1120" height="640" viewBox="-580 -510 1120 640">
        <g className={css.others} data-cue="others">
          {NODES.map(([name, deg]) => {
            const [cx, cy] = at(deg);
            const left = deg < -90;
            return (
              <g key={name}>
                <path d={edge(deg)} />
                {name === 'acme' ? null : <circle cx={cx} cy={cy} r={13} />}
                {name === 'acme' ? null : <text x={cx} y={cy} dy={5} textAnchor={left ? 'end' : 'start'} transform={`rotate(${left ? deg + 180 : deg} ${cx} ${cy}) translate(${left ? -24 : 24} 0)`}>{name}-web</text>}
              </g>
            );
          })}
        </g>
        <g className={css.bad}>
          <path pathLength={1} data-cue="path" d={edge(-84)} />
          <path d={`M${x + 62},${y} H${x + 130}`} className={css.lead} data-cue="fault" />
          <circle cx={x} cy={y} r={34} className={css.fine} />
          <g data-cue="fault"><circle cx={x} cy={y} r={42} /><circle cx={x} cy={y} r={11} className={css.core} /></g>
          <circle cx={x} cy={y} r={60} className={css.ring} data-cue="fault-ring" />
          <text x={x} y={y} dy={5} transform={`rotate(-84 ${x} ${y}) translate(74 0)`}>acme-web</text>
        </g>
        <circle r="62" className={css.donut} /><circle r="62" className={css.donutBad} pathLength={100} data-cue="fault" />
      </svg>
      <div className={`${css.window} ${css.panel}`} data-cue="panel">
        <p><span className="text-lynq-muted">ConfigMap</span> <b>acme-settings</b></p>
        <p className={css.event}>conflict with <mark>&quot;kubectl-create&quot;</mark></p>
      </div>
    </>
  );
}

const STACKS = ['acme', 'beta', 'gamma', 'delta', 'epsilon'];

function State({ up, down }: { up: string; down: string }) {
  return <span className={css.state}><span className={css.was} data-cue="up">{up}</span><span data-cue="down">{down}</span></span>;
}

function Outage() {
  return (
    <>
      <svg className={`${css.wires} ${css.wide}`} width="648" height="480">{STACKS.map((id, i) => <path key={id} d={`M452,226 C500,226 470,${34 + i * 96} 520,${34 + i * 96}`} />)}</svg>
      <svg className={`${css.wires} ${css.narrow}`} width="358" height="420">{[63, 179, 295].map((x) => <path key={x} d={`M270,152 C270,184 ${x},172 ${x},208`} />)}</svg>
      <div className={css.link}>
        <span className={css.linkUp} data-cue="up" />
        <span className={css.attempt} data-cue="attempt-1" /><span className={css.attempt} data-cue="attempt-2" />
        <span className={css.break} data-cue="break"><span data-cue="knock"><Unplug aria-hidden /></span></span>
      </div>
      <div className={css.db}><Database aria-hidden /><b>customers</b><span>MySQL</span></div>
      <div className={css.hub}>
        <span className={css.hubUp} data-cue="up" />
        <span className={css.kind}>LynqHub</span><b>customers</b><span className="flex gap-[1ch]">Ready <State up="True" down="False" /></span>
      </div>
      {STACKS.map((id, i) => <div key={id} className={css.node} style={{ '--i': i } as CSSProperties}><b>{id}-web</b><span className={css.ok}><i />Ready 4/4</span></div>)}
    </>
  );
}

// From the top of the pile down: the order in which they went.
const GONE = ['Deployment', 'Service', 'ConfigMap'];
const lift = (z: number) => ({ '--z': `${z}px` }) as CSSProperties;

function Leave() {
  return (
    <>
      <svg className={css.wire} width="456" height="536"><path d="M96,76 V264 Q96,294 112,294" className={css.off} /><path d="M96,76 V264 Q96,294 112,294" className={css.over} data-cue="on" /></svg>
      <div className={css.pile}>
        {[0, 12, 24].map((z) => <span key={z} className={css.volume} style={lift(z)} />)}
        <span className={css.volume} style={lift(36)}><HardDrive size={26} aria-hidden /><b>acme-data</b><i>Bound · Retain</i></span>
        {GONE.map((kind, i) => <span key={kind} className={css.ghost} style={lift(276 - i * 66)}><b>{kind}</b></span>)}
        {GONE.map((kind, i) => <span key={kind} className={`${css.ghost} ${css.solid}`} style={lift(276 - i * 66)} data-cue="resource"><b>{kind}</b></span>)}
      </div>
      <div className={css.row}><b>acme</b><span>active</span><span className={css.switch}><span className={css.switchOn} data-cue="on" /><i data-cue="knob" /></span></div>
    </>
  );
}

/** The five cards, in the order in which a customer meets them. `t` is the page's translator. */
export function FeatureCards({ t }: { t: T }) {
  return (
    <CardPlayer className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <Card id="upgrade" className="lg:col-span-5" title={[t('A customer upgrades.'), t('Their limits change with the plan.')]}
        body={t('Your billing code updates the row. On the next sync, only that customer’s quota changes.')} link={['/docs/guides/templates', t('Templates →')]}
        scene={t('In the tenants table, the plan of gamma changes from free to pro. The quota of gamma grows from 5 pods to 20. The quota of beta stays the same.')}>
        <Upgrade />
      </Card>
      <Card id="release" className="lg:col-span-7" title={[t('Release to everyone with one change.'), t('A bad version stops after two.')]}
        body={t('Here you set the limit to two. If the new version does not start, those two keep running the old one, and the change goes no further.')} link={['/docs/reference/lynqform', t('Rollout settings →')]}
        scene={t('A new image in lynqform.yaml, with maxSkew 2, reaches two shops. It cannot be pulled there, and both keep running 1.28. The change stops, and the other shops stay on 1.28.')}>
        <Release />
      </Card>
      <Card id="status" className="lg:col-span-12 lg:min-h-[480px]" text="lg:max-w-[400px]" title={[t('Only Acme is broken.'), t('You can see that, and why.')]}
        body={t('Each customer has a status of their own. Here, someone had already created Acme’s settings by hand.')} link={['/docs/operate/dashboard', t('Dashboard →')]}
        scene={t('Every customer is a node in a graph. Only acme-web is red. Its panel names the cause: the ConfigMap acme-settings has a conflict with kubectl-create.')}>
        <Status />
      </Card>
      <Card id="outage" className="lg:col-span-7" title={[t('Lynq can’t reach your database.'), t('It deletes nothing.')]}
        body={t('Without the table, Lynq can’t tell who left. It leaves every stack as it is and tries again.')} link={['/docs/operate/monitoring', t('Monitoring →')]}
        scene={t('The link from the database to the LynqHub is broken, and the LynqHub is not Ready. It is still linked to every customer’s stack, and every stack is still Ready.')}>
        <Outage />
      </Card>
      <Card id="leave" className="lg:col-span-5" title={[t('A customer leaves.'), t('You choose what stays.')]}
        body={t('Lynq deletes the stack. A volume you marked to keep stays, as long as its namespace does.')} link={['/docs/concepts/policies', t('Lifecycle policies →')]}
        scene={t('The row acme is switched off. Its Deployment, Service and ConfigMap are gone. The volume acme-data is still there.')}>
        <Leave />
      </Card>
    </CardPlayer>
  );
}
