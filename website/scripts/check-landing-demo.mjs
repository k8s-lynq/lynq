// Checks the landing hero: the picture agrees with the terminal's session in every state.
// Run against the local server with node website/scripts/check-landing-demo.mjs [desktop] [mysql] [postgresql] [sqlite] [broken] [phone] [layouts].
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const url = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const browser = await chromium.launch();
const captures = process.env.LYNQ_PREVIEW_CAPTURES;
if (captures) await mkdir(captures, { recursive: true });
const capture = (page, name) => {
  if (!captures) return;
  const { width } = page.viewportSize();
  return page.screenshot({
    path: join(captures, `${name}.png`),
    fullPage: true,
    clip: { x: 0, y: 0, width, height: width < 600 ? 1420 : 1320 },
  });
};

/** What the picture shows, one entry per line: id, on/off, LynqNode, its count, and its pod. */
const readPicture = () => {
  const figure = document.querySelector('section:has(h1) figure');
  const visible = (e) => e.getClientRects().length > 0;
  return [...figure.querySelectorAll('[data-row]')].filter(visible).map((line) => ({
    id: line.dataset.row,
    on: line.dataset.on === 'true',
    node: line.dataset.node,
    pod: line.dataset.pod,
    text: line.innerText.replace(/\s+/g, ' ').replaceAll(' -', '-').trim(), // a pod's name is two elements
  }));
};

async function hero(page) {
  await page.addInitScript(`window.readPicture = ${readPicture}`);
  const art = page.locator('section:has(h1)');
  const output = page.getByRole('log').first();
  const input = page.getByRole('textbox', { name: /terminal input/i }).first();
  const run = async (command) => {
    await input.fill(command);
    await input.press('Enter');
  };
  /** Waits until the picture's lines are `expected`: { id: 'off' | 'waiting' | 'creating' | 'running' | 'terminating' }. */
  const shows = (expected, timeout = 8000) => page.waitForFunction((expected) => {
    const state = Object.fromEntries(window.readPicture().map(({ id, on, node, pod }) => [id, pod !== 'none' ? pod : node !== 'none' ? 'node' : on ? 'waiting' : 'off']));
    window.heroPicture = JSON.stringify(state);
    return window.heroPicture === JSON.stringify(expected);
  }, expected, { polling: 'raf', timeout }).catch(async () => {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${await page.evaluate(() => window.heroPicture)}`);
  });
  const line = async (id) => (await page.evaluate(() => window.readPicture())).find((l) => l.id === id);
  const source = (name) => page.getByRole('button', { name: `Switch the demo to ${name}` });
  const takeOver = async () => {
    await page.getByRole('button', { name: 'Try it yourself' }).click();
    await input.waitFor();
  };
  /** The terminal's kubectl gives the pods of the picture, by name. `pods` is how many there are, with those that have no line. */
  const agrees = async (pods) => {
    for (let attempt = 1; ; attempt++) {
      await run('clear');
      await run('kubectl get pods');
      const [printed, drawn] = [await output.locator('> *').allInnerTexts(), await page.evaluate(() => window.readPicture())];
      const table = printed.slice(1).map((text) => text.trim().replace(/\s+/g, ' '));
      const picture = drawn.filter(({ pod }) => pod !== 'none').map(({ text }) => /\S+ (\w{5} )?[01]\/1 ?[A-Z][A-Za-z]+ ?0 ?\d\S*/.exec(text)[0]);
      try {
        assert.equal(table.shift(), 'NAME READY STATUS RESTARTS AGE');
        assert.equal(table.length, pods);
        assert.deepEqual(table, [...table].sort(), 'by name');
        const joined = (pod) => pod.replaceAll(' ', ''); // a long name is cut between its two elements
        assert.deepEqual(picture.map(joined).filter((pod) => !table.map(joined).includes(pod)), []);
        return table.map((pod) => pod.split(' ')[0]);
      } catch (error) {
        if (attempt === 3) throw error; // the picture's ages may move on between the two readings
      }
    }
  };
  return { art, output, input, run, shows, line, source, takeOver, agrees };
}

const SEED = { acme: 'running', beta: 'off', gamma: 'running' };
const LONGEST = 'a'.repeat(59); // `{uid}-web` may have 63 characters

async function desktop() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const { art, output, shows, line, source, takeOver } = await hero(page);
  assert.equal((await page.goto(url)).status(), 200);

  // Headline, text, buttons, picture, terminal; one text for the picture; no pause button.
  assert.deepEqual(await art.evaluate((section) => {
    const order = [section.querySelector('h1'), section.querySelector('p'), section.querySelector('a'), section.querySelector('figure'), document.querySelector('.hero-window')];
    return order.slice(1).map((e, i) => Boolean(order[i].compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING));
  }), [true, true, true, true]);
  assert.match(await art.locator('figcaption').innerText(), /active row/);
  assert.equal(await page.getByRole('button', { name: /pause|resume/i }).count(), 0);
  assert.equal(await art.locator('img[alt]:not([alt=""])').count(), 0);

  // The three databases, by mouse and keyboard. Each writes booleans its own way.
  for (const [name, on, off] of [['SQLite', '1', '0'], ['PostgreSQL', 't', 'f'], ['MySQL', '1', '0']]) {
    const button = source(name);
    if (name === 'PostgreSQL') {
      await button.focus();
      await button.press('Enter');
      assert.notEqual(await button.evaluate((e) => getComputedStyle(e).outlineStyle), 'none');
    } else await button.click();
    await page.getByText(`${name} customers ⇄ kubectl`, { exact: true }).waitFor();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.equal(await art.getByRole('button', { pressed: true }).count(), 1);
    await shows(SEED);
    assert.match((await line('acme')).text, new RegExp(`^acme pro ${on} acme-web 2/2 acme-web-\\w{10}-\\w{5} 1/1 Running 0 \\d+s$`));
    assert.equal((await line('beta')).text, `beta basic ${off}`);
  }
  const columns = await art.locator('[aria-hidden]').getByText('RESTARTS').first().evaluate((e) => [...e.parentElement.children].map((c) => c.textContent));
  assert.deepEqual(columns, ['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE']);

  // Autoplay: MySQL, then the other two by themselves, each with its own prompt.
  await shows({ acme: 'running', beta: 'creating', gamma: 'running' }, 15000);
  await shows({ acme: 'running', beta: 'running', gamma: 'running' });
  for (const [name, prompt, state] of [
    ['PostgreSQL', 'lynq_demo=>', { ...SEED, delta: 'running' }],
    ['SQLite', 'sqlite>', { acme: 'running', beta: 'running', gamma: 'running' }],
  ]) {
    await page.getByText(`${name} customers ⇄ kubectl`, { exact: true }).waitFor({ timeout: 45000 });
    await shows(state, 15000);
    await output.getByText(prompt, { exact: true }).first().waitFor();
  }

  // Nothing runs while the hero is out of view, and it goes on afterwards.
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(3000); // a sync that had started may still end
  const changes = () => page.evaluate(() => new Promise((resolve) => {
    let n = 0;
    const observer = new MutationObserver((list) => { n += list.length; });
    for (const e of [document.querySelector('section:has(h1)'), document.querySelector('.hero-window')]) observer.observe(e, { subtree: true, childList: true, attributes: true, characterData: true });
    setTimeout(() => { observer.disconnect(); resolve(n); }, 3000);
  }));
  assert.equal(await changes(), 0);
  await page.evaluate(() => scrollTo(0, 0));
  assert.ok(await changes() > 0);

  // Taking over stops the script for good, whichever database comes next.
  await takeOver();
  await source('PostgreSQL').click();
  await page.getByText('PostgreSQL customers ⇄ kubectl', { exact: true }).waitFor();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(2500);
  assert.equal((await output.innerText()).trim(), '');
  assert.equal(await page.getByRole('button', { name: 'Try it yourself' }).count(), 0);
  await page.close();
}

/** Every change a visitor can make, on one database. */
const states = (name) => async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', ({ message }) => errors.push(message));
  const { art, output, input, run, shows, line, source, takeOver, agrees } = await hero(page);
  await page.goto(url);
  await source(name).click();
  await page.getByText(`${name} customers ⇄ kubectl`, { exact: true }).waitFor();
  await takeOver();
  await shows(SEED);

  // Insert.
  const top = await page.locator('.hero-window').evaluate(async (e) => {
    await Promise.all(e.getAnimations().map(({ finished }) => finished)); // it rises into its place
    return e.getBoundingClientRect().top + scrollY;
  });
  await input.click();
  const scroll = await page.evaluate(() => scrollY);
  await run("INSERT INTO customers (id) VALUES ('hero-test');");
  await shows({ ...SEED, 'hero-test': 'waiting' });
  await shows({ ...SEED, 'hero-test': 'creating' });
  assert.match((await line('hero-test')).text, /0\/2 .* 0\/1 ContainerCreating 0 \ds$/);
  await shows({ ...SEED, 'hero-test': 'running' });
  assert.equal(await input.evaluate((element) => element === document.activeElement), true);
  assert.equal(await page.evaluate(() => scrollY), scroll);
  assert.equal(await page.locator('.hero-window').evaluate((e) => e.getBoundingClientRect().top + scrollY), top, 'a fourth row moves the terminal');
  await capture(page, `01-created-${name}`);

  // kubectl below says what the picture says, and takes the command that the picture shows.
  const pods = await agrees(3);
  await run('clear');
  await run('kubectl get pod -o name');
  assert.deepEqual((await output.locator('> *').allInnerTexts()).slice(1).map((text) => text.trim()), pods.map((pod) => `pod/${pod}`));
  await run('clear');
  await run('watch kubectl get pods');
  await output.getByText('# watch prints once in this terminal.').waitFor();
  assert.equal(await output.getByText(/hero-test-web-.*Running/).count(), 1);

  // Change: a new pod, and the Service keeps its endpoint.
  for (const [column, value] of [['image', 'nginx:1.28'], ['plan', 'pro']]) {
    const before = (await line('hero-test')).text;
    await run(`UPDATE customers SET ${column} = '${value}' WHERE id = 'hero-test';`);
    await shows({ ...SEED, 'hero-test': 'creating' });
    assert.match((await line('hero-test')).text, / 1\/2 /);
    await shows({ ...SEED, 'hero-test': 'running' });
    const hash = (text) => /hero-test-web-(\w{10})/.exec(text)[1];
    assert.notEqual(hash((await line('hero-test')).text), hash(before));
  }
  await run('kubectl get deployment hero-test-web -o yaml');
  await output.getByText(/image: nginx:1.28/).waitFor();
  await output.getByText('# Deployment hero-test-web as Lynq rendered it.').waitFor(); // the translated note replaces the simulator's line

  // Delete.
  await run("DELETE FROM customers WHERE id = 'hero-test';");
  await shows({ ...SEED, 'hero-test': 'terminating' });
  await shows(SEED);
  await run('kubectl get deployment hero-test-web -o yaml');
  await output.getByText(/hero-test-web.*not found/i).waitFor();
  await agrees(2);

  // Ids that JavaScript objects have as properties of their own. The second is no valid name in Kubernetes.
  await run("INSERT INTO customers (id) VALUES ('constructor');");
  await shows({ ...SEED, constructor: 'running' });
  await run("INSERT INTO customers (id) VALUES ('__proto__');");
  await output.getByText(/InvalidDatasourceRows.*__proto__/).waitFor();
  await run('kubectl get constructor');
  await run('reset');
  await shows(SEED);

  // Inactive insert, switch on, switch off.
  await run("INSERT INTO customers (id, active) VALUES ('hero-inactive', FALSE);");
  await shows({ ...SEED, 'hero-inactive': 'off' });
  await page.waitForTimeout(1700);
  await shows({ ...SEED, 'hero-inactive': 'off' });
  await run("UPDATE customers SET active = TRUE WHERE id = 'hero-inactive';");
  await shows({ ...SEED, 'hero-inactive': 'running' });
  await run("UPDATE customers SET active = FALSE WHERE id = 'hero-inactive';");
  await shows({ ...SEED, 'hero-inactive': 'terminating' });
  await shows({ ...SEED, 'hero-inactive': 'off' });
  await run("DELETE FROM customers WHERE id = 'hero-inactive';");
  await shows(SEED);

  // Nothing to do: reads, no-ops, errors, and an activation value that means the same.
  await page.waitForTimeout(1700);
  await page.evaluate(() => {
    window.unexpectedChanges = [];
    new MutationObserver((list) => window.unexpectedChanges.push(...list.filter(({ target }) => target.getClientRects().length).map(({ target, attributeName }) => `${target.dataset.row} ${attributeName}`)))
      .observe(document.querySelector('section:has(h1)'), { subtree: true, attributeFilter: ['data-on', 'data-node', 'data-pod'] });
  });
  const podOf = async (id) => /-web-\w{10}-\w{5}/.exec((await line(id)).text)[0];
  const pod = await podOf('acme');
  await run("SELECT * FROM customers WHERE id = 'acme';");
  await run("UPDATE customers SET image = 'nginx:1.27' WHERE id = 'acme';");
  await run("UPDATE customers SET image = 'nginx:1.28' WHERE id = 'missing';");
  await run("INSERT INTO customers (id) VALUES ('acme');");
  await output.getByText(/Duplicate entry/).waitFor();
  await run("UPDATE customers SET id = 'acme' WHERE id = 'gamma';");
  await output.getByText(/Duplicate entry/).last().waitFor();
  await run("UPDATE customers SET active = 'true' WHERE id = 'acme';");
  await page.waitForTimeout(2300);
  // Opposite writes before a sync leave the cluster unchanged.
  await run("INSERT INTO customers (id) VALUES ('rapid');");
  await run("DELETE FROM customers WHERE id = 'rapid';");
  await page.waitForTimeout(2300);
  assert.deepEqual(await page.evaluate(() => window.unexpectedChanges), []);
  assert.equal(await podOf('acme'), pod);
  await shows(SEED);

  // Off and on again while the first change is on its way.
  await run("UPDATE customers SET active = FALSE WHERE id = 'acme';");
  await shows({ ...SEED, acme: 'terminating' });
  await run("UPDATE customers SET active = TRUE WHERE id = 'acme';");
  await shows(SEED);
  await run("INSERT INTO customers (id) VALUES ('reset-before-sync');");
  await run('reset');
  await page.waitForTimeout(1700);
  await shows(SEED);

  // More rows than lines: the one that changed is shown, the others are counted. The longest name is cut, and its title has all of it.
  await run(`INSERT INTO customers (id) VALUES ('five'), ('six'), ('${LONGEST}');`);
  await page.waitForTimeout(3600);
  await run(`UPDATE customers SET plan = 'pro' WHERE id = '${LONGEST}';`);
  await shows({ ...SEED, [LONGEST]: 'running' });
  await art.getByText('+2 more').filter({ visible: true }).waitFor();
  await agrees(5);
  const node = `${LONGEST}-web`;
  assert.deepEqual(await art.evaluate((section, id) => [...section.querySelectorAll(`[data-row="${id}"] [title]`)].filter((e) => e.getClientRects().length).map((e) => e.title), LONGEST),
    [LONGEST, 'pro', node, (await art.locator(`[data-row="${LONGEST}"] [title^="${LONGEST.slice(0, 58)}"]`).nth(2).getAttribute('title'))]);
  await run(`kubectl get deployment ${node} -o yaml`);
  await output.getByText(`name: ${node}`).first().waitFor();
  await overflows(page, 'long names');
  await capture(page, `02-long-${name}`);

  // The picture and kubectl name the same LynqNodes. One character more is refused, with the reason in the terminal.
  await run('clear');
  await run('kubectl get lynqnodes');
  await output.getByText(/^six-web/).waitFor();
  await run(`INSERT INTO customers (id) VALUES ('${LONGEST}b');`);
  await output.getByText(/InvalidDatasourceRows.*at most 63 characters/).waitFor();
  await shows({ ...SEED, [`${LONGEST}b`]: 'waiting' });

  // No active row, and an empty table: what kubectl prints then.
  await run('UPDATE customers SET active = FALSE;');
  await art.getByText('No resources found in customers namespace.').filter({ visible: true }).waitFor();
  await shows({ acme: 'off', beta: 'off', gamma: 'off', five: 'off' });
  await run('clear');
  await run('kubectl get pods');
  await output.getByText('No resources found in customers namespace.').waitFor();
  await run('DELETE FROM customers;');
  await shows({});
  await capture(page, `03-empty-${name}`);
  assert.deepEqual(errors, []);
  await page.close();
};

/** A LynqForm that cannot be rendered: the picture says which LynqNodes it breaks. */
async function broken() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  const { art, run } = await hero(page);
  await page.goto(url);
  await run('edit lynqform.yaml');
  const editor = page.locator('.hero-window .cm-content');
  await editor.waitFor();
  await editor.click();
  await editor.getByText('image:').click();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft'); // inside the quotes
  await page.keyboard.type(' {{ .nope }}');
  await page.keyboard.press('ControlOrMeta+s');
  await run('kubectl apply -f lynqform.yaml');
  await art.locator('[data-failed="true"]').filter({ visible: true }).first().waitFor();
  await page.close();
}

/** Text cut off or outside its place, at the page's current width. */
async function overflows(page, where) {
  const found = await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))); // after a resize
    const visible = (e) => e.getClientRects().length > 0;
    const section = document.querySelector('section:has(h1)');
    const width = document.documentElement.clientWidth;
    const out = document.documentElement.scrollWidth > width ? ['the page scrolls sideways'] : [];
    for (const e of [...section.querySelectorAll('h1, p, a, button, figure *:not(figcaption)'), document.querySelector('.hero-window')].filter(visible)) {
      const { left, right } = e.getBoundingClientRect();
      if (left < 0 || right > width + 1) out.push(`${e.tagName} "${e.textContent.slice(0, 30)}" leaves the page`);
    }
    // Neighbours that touch: columns, headings and the command.
    for (const e of [...section.querySelectorAll('figure span, figure b, figure strong, figure em')].filter((e) => visible(e) && !e.children.length)) {
      if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow !== 'ellipsis' && getComputedStyle(e).display !== 'inline') out.push(`"${e.textContent}" does not fit`);
      const next = e.nextElementSibling;
      if (next && visible(next) && next.tagName !== 'I') {
        const a = e.getBoundingClientRect(), b = next.getBoundingClientRect();
        if (Math.abs(a.top - b.top) < 6 && a.right > b.left + 1 && a.left < b.left) out.push(`"${e.textContent}" covers "${next.textContent}"`);
      }
    }
    // The database's heading: its name starts where the columns do, the other two stand together at the end.
    const [head] = [...section.querySelectorAll('[data-source]')].filter(visible).map((e) => e.parentElement);
    // By what a button holds: in a narrow heading the button shrinks and its logo and name stick out.
    const parts = [...head.children].filter(visible).map((e) => {
      const boxes = (e.children.length ? [...e.children] : [e]).map((child) => child.getBoundingClientRect());
      return { e, left: Math.min(...boxes.map(({ left }) => left)), right: Math.max(...boxes.map(({ right }) => right)) };
    }).sort((a, b) => a.left - b.left);
    const says = (e) => e.textContent || e.dataset.source;
    const card = head.parentElement.getBoundingClientRect();
    const id = [...section.querySelectorAll('figure span')].find((e) => visible(e) && e.textContent === 'id').getBoundingClientRect();
    if (parts[0].e.getAttribute('aria-pressed') !== 'true' || Math.abs(parts[0].left - id.left) > 1) out.push(`${says(parts[0].e)} starts at ${parts[0].left}, the columns at ${id.left}`);
    parts.slice(1).forEach(({ e, left }, i) => { if (parts[i].right > left + 0.5) out.push(`${says(parts[i].e)} covers ${says(e)}`); });
    const [first, last] = parts.slice(-2).map(({ e }) => e.querySelector('img')?.getBoundingClientRect());
    if (!first || last.left - first.right > 20) out.push('the other databases are apart');
    if (card.right - last.right < 12 || card.right - last.right > 26) out.push(`the last logo is ${card.right - last.right}px from the edge`);
    return out;
  });
  assert.deepEqual(found, [], where);
}

/** Every language at every width: nothing overflows, and the demo's own names are not cut. */
async function layouts() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  for (const locale of ['', 'ko', 'ja', 'zh', 'es', 'de', 'fr', 'pt']) {
    await page.goto(new URL(locale, url).href);
    await page.evaluate(() => document.fonts.ready);
    const caption = await page.locator('figure figcaption').first().innerText();
    if (locale) assert.doesNotMatch(caption, /Each active row/, `${locale} has the English description`);
    for (const width of [1440, 1172, 1171, 1151, 1024, 1023, 768, 744, 743, 390, 360, 320]) for (const source of ['mysql', 'postgresql', 'sqlite']) {
      await page.setViewportSize({ width, height: 1000 });
      await page.locator(`[data-source="${source}"]`).filter({ visible: true }).click();
      await page.locator(`[data-source="${source}"][aria-pressed="true"]`).filter({ visible: true }).waitFor();
      const where = `${locale || 'en'}, ${source} at ${width}px`;
      await overflows(page, where);
      const cut = await page.evaluate(() => [...document.querySelectorAll('section:has(h1) figure :is(span, b)')]
        .filter((e) => e.getClientRects().length && getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth).map((e) => e.textContent));
      assert.deepEqual(cut, [], `${where}: cut`);
    }
  }
  await page.close();
}

async function phone() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', colorScheme: 'light' });
  const page = await context.newPage();
  const { art, output, input, run, shows, line, source, takeOver, agrees } = await hero(page);
  assert.equal((await page.goto(url)).status(), 200);
  await source('SQLite').tap();
  await page.getByText('SQLite customers ⇄ kubectl', { exact: true }).waitFor();
  await source('MySQL').tap();

  // Reduced motion: no autoplay, and the seed's settled state.
  await input.waitFor();
  await shows({ acme: 'running' });
  await page.waitForTimeout(2500);
  assert.equal((await output.innerText()).trim(), '');
  assert.match((await line('acme')).text, /acme-web 2\/2/);

  // Hold the WASM request so reset also races an already-running sync, not just its debounce timer.
  let releaseEngine;
  const engineGate = new Promise((resolve) => { releaseEngine = resolve; });
  await page.route('**/engine/lynq.wasm.gz', async (route) => {
    await engineGate;
    await route.continue();
  }, { times: 1 });
  const engineRequested = page.waitForRequest('**/engine/lynq.wasm.gz');
  await run("INSERT INTO customers (id) VALUES ('reset-during-sync');");
  await shows({ 'reset-during-sync': 'waiting' });
  await engineRequested;
  await page.getByText("loading Lynq's engine").waitFor();
  await run('reset');
  releaseEngine();
  await page.waitForFunction(() => typeof window.lynqRender === 'function');
  await run('kubectl get lynqnodes');
  await shows({ acme: 'running' });
  assert.equal(await output.getByText(/^reset-during-sync-web/).count(), 0);

  // The steps in between are skipped too.
  await page.evaluate(() => {
    window.podStates = new Set();
    new MutationObserver((list) => list.forEach(({ target }) => window.podStates.add(target.dataset.pod)))
      .observe(document.querySelector('section:has(h1)'), { subtree: true, attributeFilter: ['data-pod'] });
  });
  await run("INSERT INTO customers (id) VALUES ('mobile');");
  await shows({ mobile: 'running' });
  assert.deepEqual(await page.evaluate(() => [...window.podStates].filter((s) => !['none', 'running'].includes(s))), []);
  assert.equal(await art.evaluate((e) => e.getAnimations({ subtree: true }).length), 0);
  await capture(page, '04-mobile-reduced');

  // With motion, a visitor takes over by touch and follows one customer through the layers.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await takeOver();
  await run("DELETE FROM customers WHERE id = 'mobile';");
  await shows({ mobile: 'terminating' });
  await shows({ acme: 'running' });
  await run("INSERT INTO customers (id) VALUES ('again');");
  await shows({ again: 'creating' });
  await shows({ again: 'running' });
  await agrees(3);
  await context.close();
}

try {
  // One after the other: the timings in the picture need an idle browser.
  const parts = { desktop, mysql: states('MySQL'), postgresql: states('PostgreSQL'), sqlite: states('SQLite'), broken, phone, layouts };
  const chosen = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(parts);
  for (const part of chosen) await parts[part]();
  console.log(`Landing demo passed: ${chosen.join(', ')}.`);
} finally {
  await browser.close();
}
