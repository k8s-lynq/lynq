// Collects the licenses and NOTICE files of third-party code the site redistributes, for the
// /notices page and public/third-party-notices.txt:
// - npm packages in the production dependency tree of package.json. Everything bundled into the
//   pages, the Playground's simulated cluster (@ngrok/webernetes) and SQLite (sql.js, served from
//   /sqlite/) comes from this tree; it may also list a package used only at build time.
// - Go modules compiled into the Playground engine (cmd/playground-wasm, served from /engine/),
//   and the Go standard library and wasm_exec.js that ship with it.
// Apache-2.0 asks for the NOTICE text of a redistributed work, and MIT, BSD and ISC for the
// copyright notice, so each package's own files are copied verbatim. Runs before every build.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(root, '..');

const LICENSE_FILE = /^(licen[cs]e|copying)([.-].*)?$/i;
const NOTICE_FILE = /^notice([.-].*)?$/i;

function readFiles(dir, pattern) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => pattern.test(f))
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n').trim())
    .filter(Boolean);
}

// ---- npm -------------------------------------------------------------------------------------

// Resolves a dependency the way Node does: node_modules next to the requiring package, then each
// parent directory's, up to the site's root.
function resolvePackage(name, fromDir) {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, 'node_modules', name, 'package.json');
    if (existsSync(candidate)) return dirname(candidate);
    if (dir === root || dir === dirname(dir)) return null;
    dir = dirname(dir);
  }
}

function npmPackages() {
  const seen = new Map();
  const queue = Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies ?? {}).map(
    (name) => [name, root],
  );
  while (queue.length) {
    const [name, from] = queue.shift();
    const dir = resolvePackage(name, from);
    if (!dir) continue; // an optional dependency for another platform
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const key = `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) continue;
    const license = typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? 'UNKNOWN');
    seen.set(key, {
      name: pkg.name,
      version: pkg.version,
      license,
      url: typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository?.url ?? pkg.homepage ?? ''),
      licenseTexts: readFiles(dir, LICENSE_FILE),
      notices: readFiles(dir, NOTICE_FILE),
    });
    // optionalDependencies are left out: in this tree they are native binaries for one platform
    // (esbuild, the Next.js compiler, sharp) that run at build time and are never served, and
    // listing them would make the page depend on the machine that built it.
    const optional = new Set(Object.keys(pkg.optionalDependencies ?? {}));
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      if (!optional.has(dep)) queue.push([dep, dir]);
    }
  }
  return [...seen.values()];
}

// ---- Go --------------------------------------------------------------------------------------

function goModules() {
  const env = { ...process.env, GOOS: 'js', GOARCH: 'wasm', GOFLAGS: '-mod=mod' };
  const go = (...args) => execFileSync('go', args, { cwd: repo, env, encoding: 'utf8' }).trim();
  const mainModule = go('list', '-m');
  const lines = go('list', '-deps', '-f', '{{with .Module}}{{.Path}}\t{{.Version}}\t{{.Dir}}{{end}}', './cmd/playground-wasm');
  const modules = new Map();
  for (const line of lines.split('\n')) {
    const [path, version, dir] = line.split('\t');
    if (!path || path === mainModule || modules.has(path)) continue;
    modules.set(path, {
      name: path,
      version,
      license: '',
      url: `https://pkg.go.dev/${path}`,
      licenseTexts: readFiles(dir, LICENSE_FILE),
      notices: readFiles(dir, NOTICE_FILE),
    });
  }
  const goroot = go('env', 'GOROOT');
  const goVersion = go('env', 'GOVERSION');
  const stdlib = {
    name: 'Go standard library and wasm_exec.js',
    version: goVersion,
    license: 'BSD-3-Clause',
    url: 'https://go.dev',
    licenseTexts: readFiles(goroot, LICENSE_FILE),
    notices: [],
  };
  return [stdlib, ...[...modules.values()].sort((a, b) => a.name.localeCompare(b.name))];
}

// ---- output ----------------------------------------------------------------------------------

let go;
try {
  go = goModules();
} catch (err) {
  // A site-only contributor may not have Go. CI and deploys build the engine, so they must not
  // publish a page that leaves it out.
  if (process.env.CI) throw err;
  console.warn(`gen-notices: Go modules left out (${err.message.split('\n')[0]}); run with Go installed before publishing.`);
  go = [];
}
const npm = npmPackages().sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

for (const p of [...npm, ...go]) {
  if (!p.licenseTexts.length && !p.license) throw new Error(`gen-notices: ${p.name}@${p.version} has no license`);
}

// The same license text (an unmodified MIT file, say) appears hundreds of times. Each package keeps
// its own copyright line through `licenseId`, and the page prints each distinct text once.
const texts = new Map();
const idOf = (text) => {
  const id = createHash('sha256').update(text).digest('hex').slice(0, 12);
  texts.set(id, text);
  return id;
};
const toEntry = (p) => ({
  name: p.name,
  version: p.version,
  license: p.license,
  url: p.url.replace(/^git\+/, '').replace(/\.git$/, ''),
  licenseIds: p.licenseTexts.map(idOf),
  notices: p.notices,
});
const data = {
  npm: npm.map(toEntry),
  go: go.map(toEntry),
  texts: Object.fromEntries(texts),
};

mkdirSync(join(root, 'generated'), { recursive: true });
writeFileSync(join(root, 'generated/notices.json'), JSON.stringify(data));

const rule = '-'.repeat(78);
const txt = [
  'Third-party notices for lynq.sh',
  '',
  'The site redistributes the following third-party code. Each entry lists its license',
  'and, where the package ships one, its NOTICE file. The same list is at https://lynq.sh/notices.',
  '',
];
for (const [title, list] of [
  ['npm packages (site pages, Playground cluster and SQLite)', data.npm],
  ['Go modules (Playground engine, WebAssembly)', data.go],
]) {
  txt.push(rule, title, rule, '');
  for (const p of list) {
    txt.push(`${p.name} ${p.version}${p.license ? ` (${p.license})` : ''}`);
    if (p.url) txt.push(p.url);
    for (const n of p.notices) txt.push('', 'NOTICE:', n);
    for (const id of p.licenseIds) txt.push('', data.texts[id]);
    txt.push('', '');
  }
}
mkdirSync(join(root, 'public'), { recursive: true });
writeFileSync(join(root, 'public/third-party-notices.txt'), `${txt.join('\n').trimEnd()}\n`);

console.log(
  `gen-notices: ${data.npm.length} npm packages, ${data.go.length} Go modules, ${texts.size} distinct license texts`,
);
