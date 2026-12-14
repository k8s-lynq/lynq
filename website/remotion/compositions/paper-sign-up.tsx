// A customer signs up; what builds their workspace? Told from the desk of whoever has to design it:
// the script grows into a machine, and one Lynq card replaces it. The README links a rendered copy (npm run visuals:paper).
import { interpolate, staticFile } from 'remotion';
import { sec } from '../kit';
import { Customer, Form, LynqCard, Paper, PaperScene, Part, Person, SHADOW, Space, Stroke, Word, ink, mix, ramp, useStopFrame, type Pose } from '../paper';
import { theme, type Theme } from '../theme';

export const paperSignUpMeta = {
  id: 'paper-sign-up',
  title: 'What builds a workspace for every sign-up?',
  caption: 'a script for one sign-up grows into a machine, until a single Lynq card replaces it',
  alt: 'Silent two-minute paper cut-out story. A company signs up and its workspace should appear. An architect starts with a script. It stops halfway, so they add retries, a queue, an updater and a cleaner, until one broken part stops the whole machine. A single Lynq card then replaces the machine, and the same sign-ups lead to the same workspaces.',
  durationInSeconds: 121,
  posterSeconds: 59.5,
};

// When each line starts; everything in a scene is written relative to its line.
const EACH = 4.5, TICKET = 9.5, JOINS = 14.5, READY = 18.5, MIDDLE = 22.5, SCRIPT = 27;
const HALF = 32, QUEUE = 37.5, UPDATE = 42, CLEAN = 46, GROW = 50, ALL = 56.5, FAIL = 61, WHAT = 65.5, LYNQ = 69.5, SAME = 73.5;
const LIST = 78, EXAMPLE = 82.5, BUILD = 87, NEXT = 93, BREAK = 99, V2 = 105, LEAVE = 111, END = 116;
const SLAM = LYNQ + 0.5; // the Lynq card hits the page, and the machine flies off
const SAY = [
  { at: 0, say: 'Say you make an app for teams.' },
  { at: EACH, say: 'Every company gets its own private workspace.' },
  { at: TICKET, say: 'And today, this lands on your desk.' },
  { at: JOINS, say: 'On one side, a company signs up.' },
  { at: READY, say: 'On the other, their workspace is ready.' },
  { at: MIDDLE, say: 'So what goes in the middle?' },
  { at: SCRIPT, say: 'You start small. A script does the job.' },
  { at: HALF, say: 'It stops halfway. So you add retries.' },
  { at: QUEUE, say: 'Too many at once. So you add a queue.' },
  { at: UPDATE, say: 'A new version. So you add an updater.' },
  { at: CLEAN, say: 'A company leaves. So you add a cleaner.' },
  { at: GROW, say: 'And another thing. And another. And another.' },
  { at: ALL, say: 'All of this, for one sign-up button.' },
  { at: FAIL, say: 'And then one piece breaks.' },
  { at: WHAT, say: 'What if you built none of it?' },
  { at: LYNQ, say: 'Just Lynq.' },
  { at: SAME, say: 'Same sign-ups. Same workspaces.' },
  { at: LIST, say: 'Lynq reads the list you already keep.' },
  { at: EXAMPLE, say: 'You show it what one workspace looks like.' },
  { at: BUILD, say: 'It builds one for every company on the list.' },
  { at: NEXT, say: 'A new sign-up? No queue to build.' },
  { at: BREAK, say: 'Something breaks? No retries to write.' },
  { at: V2, say: 'A new version? Just change the example.' },
  { at: LEAVE, say: 'A company leaves? Lynq cleans up.' },
  { at: END, say: 'You run the sign-up. Lynq runs the workspaces.' },
];

// The machine the architect ends up with. `to`: what each part is wired to.
const MACHINE: { id: string; x: number; y: number; at: number; to: string[] }[] = [
  { id: 'script', x: 635, y: 180, at: SCRIPT + 0.5, to: ['formA', 'spaceA'] },
  { id: 'retries', x: 822, y: 180, at: HALF + 3.4, to: ['script', 'spaceA', 'spaceB'] },
  { id: 'queue', x: 570, y: 345, at: QUEUE + 1.6, to: ['formA', 'formB', 'script'] },
  { id: 'updater', x: 868, y: 360, at: UPDATE + 1.4, to: ['retries', 'spaceA', 'spaceB'] },
  { id: 'cleaner', x: 868, y: 510, at: CLEAN + 1.4, to: ['updater', 'spaceB', 'queue'] },
  ...([
    ['worker', 570, 510, ['queue', 'formB', 'cleaner']],
    ['locks', 560, 25, ['script', 'formA', 'queue']],
    ['timeouts', 780, 20, ['retries', 'locks', 'spaceA']],
    ['cron', 660, 665, ['worker', 'cleaner', 'updater']],
    ['queue 2', 330, -70, ['locks', 'formA', 'timeouts']],
    ['status', 1010, -70, ['timeouts', 'spaceA', 'updater']],
    ['checker', 1060, 650, ['cron', 'spaceB', 'updater']],
    ['ordering', 300, 665, ['cron', 'formB', 'queue']],
    ['script 2', 670, -125, ['queue 2', 'status', 'script']],
    ['retries 2', 1290, 60, ['status', 'spaceA', 'checker']],
    ['locks 2', -40, 40, ['queue 2', 'ordering', 'formA']],
    ['script final', 1340, 330, ['retries 2', 'checker', 'spaceB']],
    ['cron 2', -60, 540, ['locks 2', 'ordering', 'formB']],
    ['final 2', 1330, 600, ['script final', 'checker', 'cron']],
  ] as const).map(([id, x, y, to], k) => ({ id, x, y, to: [...to], at: GROW + 0.3 + k * 0.4 })),
];
const PORTS: Record<string, { x: number; y: number }> = {
  formA: { x: 470, y: 180 }, formB: { x: 470, y: 440 }, spaceA: { x: 965, y: 180 }, spaceB: { x: 965, y: 420 },
  ...Object.fromEntries(MACHINE.map((m) => [m.id, m])),
};

/** One part of the machine. Flies in from its own side of the page, and back out when Lynq lands. */
function MachinePart({ t, f, x, y, at, i, children }: { t: Theme; f: number; x: number; y: number; at: number; i: number; children: string }) {
  if (f < sec(at)) return null;
  const inP = 1 - ramp(f, at, 0.45);
  const out = interpolate(f, [sec(SLAM), sec(SLAM + 0.9)], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  if (out === 1) return null;
  const angle = Math.atan2(y - 290, x - 716);
  const far = 1500 * inP + 1900 * out;
  const broken = f >= sec(FAIL + 0.8 + i * 0.1);
  const shaking = f >= sec(ALL) && f < sec(WHAT) ? 1 : 0;
  const rot = [-3, 2, -2, 3][i % 4] + shaking * 4 * Math.sin(f * 2.1 + i * 1.7) + out * (i % 2 ? 200 : -200);
  return (
    <g transform={`translate(${x + far * Math.cos(angle)} ${y + far * Math.sin(angle)}) rotate(${rot})`} style={SHADOW}>
      <Part t={t} color={mix(broken ? t.status.failed : t.kind.row, broken ? 55 : 40)}>{children}</Part>
    </g>
  );
}

/** A part Lynq makes unnecessary: shown, crossed out, dropped. */
function NotNeeded({ t, at, children }: { t: Theme; at: number; children: string }) {
  return (
    <Paper x={1120} y={450} rot={-4} at={at} from="right" out={at + 3.2}>
      <Part t={t} color={mix(t.kind.row, 40)}>{children}</Part>
      <Stroke d="M-96 14 96 -14" at={at + 1.3} color={t.status.failed} width={9} dur={0.4} />
    </Paper>
  );
}

export function PaperSignUp() {
  const t = theme('light');
  const f = useStopFrame();
  const past = (s: number) => f >= sec(s);
  const C = {
    acme: { name: 'acme', color: t.kind.hub },
    beta: { name: 'beta', color: t.kind.form },
    gamma: { name: 'gamma', color: t.kind.node },
  };
  const list = [{ ...C.acme, at: LIST + 1.2 }, { ...C.beta, at: LIST + 1.8 }, { ...C.gamma, at: NEXT + 2.2 }];
  const listY = (i: number) => 240 + i * 84;
  const off = ramp(f, LEAVE + 1, 0.3);
  const red = t.status.failed;
  const mid = 60 * (1 - ramp(f, HALF - 0.6, 0.6)); // the first pair sits mid-page until a second arrives
  const you = (poses: [number, Pose][]) => <Person frame={f} poses={poses} color={t.fg} paper="white" />;
  const busy = ramp(f, HALF - 0.6, 0.6);
  // The camera backs away as the machine outgrows the page, and returns when it is gone.
  const zoom = 1 - 0.34 * ramp(f, GROW, 5.5) * (1 - ramp(f, SLAM + 0.1, 0.8));
  const hit = f >= sec(SLAM) && f < sec(SLAM + 0.4) ? 7 * Math.sin(f * 5) : 0; // the page jumps
  const how = ramp(f, LIST, 0.9); // Lynq moves over to make room for the list

  return (
    <PaperScene say={SAY}>
        {/* 1. the app, and a workspace per company */}
        <Paper x={300} y={380} scale={1.9} out={EACH - 0.4} to="left">{you([[0, 'point']])}</Paper>
        <Paper x={800} y={310} scale={2} rot={-1} out={EACH - 0.4} to="right"><Space t={t} name="your app" color={t.primary} /></Paper>
        {Object.values(C).map((c, i) => (
          <g key={c.name}>
            <Paper x={300 + i * 340} y={180} scale={0.9} rot={[-2, 1.5, -1][i]} at={EACH + 0.2 + i * 0.35} from="top" out={TICKET - 0.5 + i * 0.1} to="top">
              {[-92, 92].map((x) => <g key={x} transform={`translate(${x} 6) scale(.9)`}><Person frame={f} poses={[[0, 'stand']]} color={t.fg} paper="white" /></g>)}
              <Customer t={t} f={f} {...c} pose="stand" />
            </Paper>
            <Stroke d={`M${300 + i * 340} 310v70m-18-18 18 18 18-18`} at={EACH + 1.6 + i * 0.35} until={TICKET - 0.5} color={t.fg} />
            <Paper x={300 + i * 340} y={490} rot={[1.5, -2, 2][i]} scale={1.1} at={EACH + 1.8 + i * 0.35} from="bottom" out={TICKET - 0.5 + i * 0.1}><Space t={t} {...c} /></Paper>
          </g>
        ))}

        {/* 2. the task */}
        <Paper x={1080} y={400} scale={1.8} at={TICKET + 1} from="right" out={JOINS - 0.4} to="right">{you([[0, 'stand'], [TICKET + 2.4, 'think']])}</Paper>
        <Paper x={500} y={310} rot={-2} at={TICKET + 0.2} out={JOINS - 0.4} to="top">
          <path d="M-330 -180h660v360h-660z" fill="white" stroke={t.border} strokeWidth="2" />
          <path d="M-330 -180h660v84h-660z" fill={mix(t.kind.row, 45)} />
          <Word x={-290} y={-122} size={42} max={580} anchor="start" fill={t.fg}>To do</Word>
          <Word y={-8} size={50} max={600} fill={t.fg}>When a company signs up,</Word>
          <Word y={66} size={50} max={600} fill={t.fg}>make their workspace.</Word>
          <Word y={142} size={36} max={600} fill={t.muted}>automatically, please</Word>
        </Paper>

        {/* 3. sign-up on one side, workspace on the other, and whatever goes in the middle */}
        <g transform={`translate(640 ${300 + hit}) scale(${zoom}) translate(-640 ${-300 + (1 - zoom) * 90})`}>
          {MACHINE.flatMap((m, i) => m.to.map((k, n) => {
            const a = { x: m.x, y: m.y + (m.id === 'script' ? mid : 0) };
            const b = { x: PORTS[k].x, y: PORTS[k].y + (k === 'formA' || k === 'spaceA' ? mid : 0) };
            const bend = (n - 1) * 50 + (i % 2 ? 24 : -24) * (i ? 1 : 0);
            return (
              <Stroke
                key={m.id + k} at={m.at + 0.5 + n * 0.12} until={SLAM} width={4} dur={0.4}
                color={past(FAIL + 0.9 + i * 0.1) ? red : t.fg}
                d={`M${a.x} ${a.y}Q${(a.x + b.x) / 2 + bend} ${(a.y + b.y) / 2 - bend} ${b.x} ${b.y}`}
              />
            );
          }))}
          <Stroke d="M470 440Q540 400 600 190" at={HALF + 1.4} until={SLAM} width={4} color={past(FAIL + 0.9) ? red : t.fg} />
          <g transform={`translate(0 ${mid})`}>
            <Paper x={132} y={180} at={JOINS + 0.2} from="left" out={LIST} to="left"><Customer t={t} f={f} {...C.acme} /></Paper>
            <Paper x={362} y={180} rot={2} at={JOINS + 1.3} from="left" out={LIST} to="left"><Form t={t} {...C.acme} /></Paper>
            <Paper x={1090} y={180} rot={2} scale={1.2} at={READY + 0.4} from="right" out={LIST} to="right"><Space t={t} {...C.acme} /></Paper>
          </g>
          {past(MIDDLE + 0.9) && !past(SCRIPT - 0.2) && <Word x={716} y={250} size={120} fill={t.muted}>?</Word>}
          <Paper x={132} y={440} at={HALF + 0.2} from="left" out={LIST + 0.1} to="left"><Customer t={t} f={f} {...C.beta} /></Paper>
          <Paper x={362} y={440} rot={-2} at={HALF + 0.9} from="left" out={LIST + 0.1} to="left"><Form t={t} {...C.beta} /></Paper>
          <Paper x={1090} y={440} rot={-2} scale={1.2} at={HALF + 1.8} from="right" out={SLAM + 0.4} to="right"><Space t={t} {...C.beta} half /></Paper>
          <Stroke d="M1060 418l60 60m0-60-60 60" at={HALF + 2.5} until={SLAM + 0.3} color={red} width={9} dur={0.4} />
          <Paper x={1090} y={440} rot={-1} scale={1.2} at={SAME + 0.2} from="right" out={LIST + 0.1} to="right"><Space t={t} {...C.beta} /></Paper>

          <Paper x={716} y={490 + 12 * busy} scale={1.1} at={MIDDLE + 0.2} from="bottom" out={LIST - 0.2}>
            {you([[0, 'think'], [SCRIPT + 1.6, 'cheer'], [HALF + 2.8, 'think'], [QUEUE + 1.6, 'stand'], [UPDATE + 1.4, 'think'], [GROW + 0.6, 'stress'], [WHAT + 0.6, 'think'], [SLAM + 0.6, 'stand'], [SAME + 1, 'cheer']])}
          </Paper>
          {MACHINE.map((m, i) => <MachinePart key={m.id} t={t} f={f} i={i} x={m.x} y={m.y + (m.id === 'script' ? mid : 0)} at={m.at}>{m.id}</MachinePart>)}
          {/* Lynq does the same job */}
          {[['M492 190H604m-22-18 22 18-22 18'], ['M492 440Q570 400 612 284m-28 18 28-18 8 32'], ['M822 190H928m-22-18 22 18-22 18'], ['M818 278Q850 390 926 428m-30 0 30 0-12-28']].map(([d], k) => (
            <Stroke key={d} d={d} at={SLAM + 1.2 + k * 0.25} until={LIST} color={t.fg} />
          ))}
        </g>
        {past(SLAM) && !past(SLAM + 0.5) && Array.from({ length: 14 }, (_, k) => {
          const a = (k * Math.PI) / 7;
          const at = (q: number) => `${716 + q * Math.cos(a)} ${185 + q * Math.sin(a)}`;
          const q = 150 + 260 * ramp(f, SLAM, 0.5);
          return <path key={k} d={`M${at(q)}L${at(q + 70)}`} stroke={t.primary} strokeWidth="9" strokeLinecap="round" />;
        })}

        {/* 5. the list they already keep */}
        <Paper x={220} y={320} rot={-1.5} at={LIST + 0.4} from="left">
          <path d="M-170 -220h340v440h-340z" fill="white" stroke={t.border} strokeWidth="2" />
          <Word y={-158} size={42} max={290} fill={t.fg}>sign-ups</Word>
          <path d="M-135 -134h270" {...ink(t)} />
        </Paper>
        {list.map(({ name, color, at: a }, i) => past(a) && (
          <g key={name} transform="rotate(-1.5 220 320)">
            <circle cx="90" cy={listY(i) - 4} r="14" fill={mix(color, name === 'beta' && off > 0.5 ? 25 : 80)} />
            <Word x={118} y={listY(i) + 10} size={40} anchor="start" fill={name === 'beta' && off > 0.5 ? t.muted : t.fg}>{name}</Word>
            <path d={`M72 ${listY(i) + 30}H368`} stroke={t.border} strokeWidth="3" />
          </g>
        ))}
        <Stroke d={`M110 ${listY(1) + 2}L238 ${listY(1) - 6}`} at={LEAVE + 1} color={red} width={7} />
        <Paper x={1010} y={400} scale={1.4} at={LIST + 1.6} from="right" out={BUILD - 0.2} to="right">
          <g transform="scale(-1 1)">{you([[0, 'point'], [EXAMPLE + 0.6, 'think'], [EXAMPLE + 2.4, 'point']])}</g>
        </Paper>
        <NotNeeded t={t} at={NEXT + 2.6}>queue</NotNeeded>
        <NotNeeded t={t} at={BREAK + 2.4}>retries</NotNeeded>
        <NotNeeded t={t} at={V2 + 2.4}>updater</NotNeeded>
        <NotNeeded t={t} at={LEAVE + 1.6}>cleaner</NotNeeded>
        {/* the company that joins later */}
        <Paper x={120} y={520} scale={0.85} at={NEXT + 0.2} from="left" out={NEXT + 2.2} to="left"><Customer t={t} f={f} {...C.gamma} /></Paper>
        <Paper x={310} y={530} rot={3} scale={0.8} at={NEXT + 0.2} from="left" out={NEXT + 2} to="top"><Form t={t} {...C.gamma} /></Paper>

        {/* 6. Lynq reads the list and the example, and builds */}
        <Stroke d="M410 250h62m-20-18 20 18-20 18" at={BUILD + 0.2} color={t.fg} />
        <Stroke d="M580 400v-52m-18 20 18-20 18 20" at={BUILD + 0.5} color={t.fg} />
        <Stroke d="M690 250h62m-20-18 20 18-20 18" at={BUILD + 0.8} color={t.fg} />
        {past(SLAM - 0.2) && (
          <g transform={`translate(${716 - 136 * how} ${185 + 65 * how}) rotate(-3) scale(${4 - 2.8 * ramp(f, SLAM - 0.2, 0.25) - 0.2 * how})`} style={SHADOW}>
            <LynqCard t={t} />
          </g>
        )}
        <Paper x={580} y={500} at={EXAMPLE + 0.4} rot={2} scale={1.05} out={V2 + 0.6} to="left"><Space t={t} name="example" color={t.muted} /></Paper>
        <Paper x={580} y={500} at={V2 + 1.2} rot={-1} scale={1.05}><Space t={t} name="example 2" color={t.kind.row} v2 /></Paper>
        {[
          { ...C.acme, x: 880, y: 190, at: BUILD + 1.6, rot: -2 },
          { ...C.beta, x: 1130, y: 260, at: BUILD + 2.4, rot: 2 },
          { ...C.gamma, x: 880, y: 430, at: NEXT + 3.6, rot: 1 },
        ].map((r, i) => (
          <g key={r.name}>
            <Paper x={r.x} y={r.y} rot={r.rot} at={r.at} out={r.name === 'acme' ? BREAK + 0.8 : r.name === 'beta' ? LEAVE + 2 : undefined} to={r.name === 'beta' ? 'right' : 'bottom'}><Space t={t} {...r} v2={past(V2 + 2.2 + i * 0.6)} /></Paper>
            {r.name === 'acme' && <Paper x={r.x} y={r.y} rot={1} at={BREAK + 2.6}><Space t={t} {...r} v2={past(V2 + 2.2)} /></Paper>}
          </g>
        ))}
        <Paper x={1100} y={580} at={BUILD + 3.6} from="right" rot={-1}>
          <path d="M-136 -34h272v68h-272z" fill="white" stroke={t.border} strokeWidth="2" />
          <image href={staticFile('k8s-logo.svg')} x="-120" y="-24" width="48" height="48" />
          <Word x={28} y={11} size={32} fill={t.fg}>Kubernetes</Word>
        </Paper>
        <Paper x={1110} y={330} scale={1.35} at={END + 0.2} from="right">{you([[0, 'stand'], [END + 1.1, 'cheer']])}</Paper>
    </PaperScene>
  );
}
