// Against the local server: node website/scripts/check-landing-rollout.mjs.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const url = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const captures = process.env.LYNQ_ROLLOUT_CAPTURES;
const browser = await chromium.launch();

async function checkScene(page, label) {
  assert.equal((await page.goto(url)).status(), 200);
  const figure = page.locator('section[aria-labelledby="scale-title"] figure');
  const diagram = figure.locator('svg[data-landing-scene="rollout"]');
  const controls = figure.locator('details');
  await controls.locator('summary').click();
  const timeline = controls.getByRole('slider');
  const sample = () => diagram.evaluate((svg) => {
    const nodes = (selector) => [...svg.querySelectorAll(selector)];
    const camera = svg.querySelector('[data-camera-scale]').dataset;
    const form = svg.querySelector('[data-lynqform-version]');
    const world = svg.querySelector('[data-rollout-scene-content]');
    const gate = svg.querySelector('[data-rollout-gate]');
    return {
      cameraX: Number(camera.cameraX),
      cameraScale: Number(camera.cameraScale),
      world: Number(world?.getAttribute('opacity') ?? 0),
      gate: Number(gate?.getAttribute('opacity') ?? 0),
      gateLink: Number(gate?.querySelector('path')?.getAttribute('opacity') ?? 0),
      boundary: nodes('[data-rollout-cluster]').length,
      form: form?.dataset.lynqformVersion,
      formPosition: form?.getAttribute('transform'),
      configuration: svg.querySelector('[data-form-configuration]')?.textContent,
      worldText: svg.textContent,
      handoff: !!svg.querySelector("[data-ready-handoff]"),
      outcome: !!svg.querySelector('[data-rush-outcome]'),
      routeArrows: nodes('[data-route-lane]').map((lane) => lane.querySelectorAll('[data-route-arrow]').length),
      slots: nodes('[data-rollout-slot]').map((slot) => slot.dataset.occupied === 'true'),
      heldSlots: nodes('[data-rollout-slot][data-held]').map((slot) => slot.dataset.rolloutSlot),
      jobs: nodes('[data-update-job]').map((job) => ({
        id: job.dataset.updateJob,
        position: job.getAttribute('transform'),
        stage: job.dataset.jobStage,
        opacity: Number(job.getAttribute('opacity')),
      })),
      stacks: nodes('[data-rollout-group]').map((stack) => ({
        id: stack.dataset.rolloutGroup,
        position: stack.getAttribute('transform'),
        version: stack.dataset.version,
        state: stack.dataset.state,
        slot: stack.dataset.inSlot,
      })),
    };
  });
  const seek = async (percent) => {
    await timeline.fill(String(percent));
    await diagram.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return sample();
  };
  const capture = async (name) => {
    if (!captures) return;
    await diagram.evaluate((svg) => svg.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await diagram.screenshot({ path: join(captures, `${label}-${name}.png`) });
  };
  const allReady = (snapshot, version) =>
    snapshot.stacks.length === 9 && snapshot.stacks.every((stack) => stack.state === 'ready' && stack.version === version);
  const locations = ({ stacks }) => stacks.map(({ id, position }) => [id, position]);
  const withinCapacity = (snapshot) => {
    const active = snapshot.stacks.filter((stack) => stack.slot !== undefined);
    assert.equal(snapshot.slots.length, 3);
    assert.equal(new Set(active.map((stack) => stack.slot)).size, active.length);
    assert.ok(active.length <= snapshot.slots.filter(Boolean).length && active.length <= 3);
  };

  const poster = await sample();
  withinCapacity(poster);
  assert.equal(poster.form, 'v2');
  assert.ok(poster.stacks.some((stack) => stack.state === 'ready' && stack.version === 'v2'));

  const first = await seek(0);
  assert.equal(first.boundary, 1);
  assert.equal(first.form, 'v1');
  assert.ok(allReady(first, 'v1'));
  assert.equal(first.jobs.length, 0);
  await capture('01-baseline');

  const editing = await seek(15);
  assert.ok(editing.cameraScale > 2);
  assert.equal(editing.form, 'v1');
  assert.match(editing.configuration, /image: nginx:/);
  assert.equal(editing.formPosition, first.formPosition);
  await capture('02-edit-closeup');

  const edited = await seek(18);
  assert.equal(edited.form, 'v2');
  assert.match(edited.configuration, /1\.28/);
  assert.ok(allReady(edited, 'v1'));
  await capture('03-v2-committed');

  const queued = await seek(32);
  assert.ok(queued.cameraScale < first.cameraScale && queued.cameraX < first.cameraX);
  assert.equal(queued.formPosition, first.formPosition);
  assert.equal(queued.jobs.length, 9);
  assert.ok(queued.jobs.every((job) => job.stage === 'queued'));
  assert.ok(allReady(queued, 'v1'));
  assert.equal(queued.slots.length, 0);
  assert.deepEqual(queued.routeArrows, [1, 1, 1]);
  await capture('04-wide-queue');

  const rushing = await seek(34);
  assert.ok(rushing.jobs.filter((job) => job.stage === 'rushing').length >= 6);
  assert.deepEqual(rushing.routeArrows, [1, 1, 1]);
  await capture('05-rush');

  const overloaded = await seek(41);
  assert.equal(overloaded.outcome, true);
  assert.ok(overloaded.stacks.some((stack) => stack.state === 'pending'));
  assert.ok(overloaded.stacks.some((stack) => stack.state === 'failed'));
  assert.deepEqual(locations(overloaded), locations(first));
  await capture('06-pending-and-failed');

  const hold = await seek(44);
  assert.equal(hold.world, 1);
  assert.equal(hold.gate, 0);
  assert.deepEqual(hold.stacks, overloaded.stacks);

  const fading = await seek(46);
  assert.ok(fading.world > 0 && fading.world < 1);
  assert.equal(fading.gate, 0);
  assert.deepEqual(fading.stacks, overloaded.stacks);
  assert.equal(fading.jobs.length, 0);
  assert.equal(fading.form, 'v2');
  await capture('07-failed-scene-fades');

  const clear = await seek(47);
  assert.equal(clear.world, 0);
  assert.equal(clear.gate, 0);
  assert.equal(clear.boundary, 0);
  assert.equal(clear.stacks.length, 0);
  await capture('08-transparent-gap');

  const pop = await seek(48);
  assert.equal(pop.world, 0);
  assert.ok(pop.gate > 0 && pop.gate < 1);
  assert.deepEqual(pop.slots, [false, false, false]);
  await capture('09-gate-popping');

  const isolated = await seek(49);
  assert.equal(isolated.world, 0);
  assert.equal(isolated.gate, 1);
  assert.equal(isolated.gateLink, 0);
  assert.equal(isolated.boundary, 0);
  assert.equal(isolated.form, undefined);
  assert.equal(isolated.jobs.length, 0);
  assert.match(isolated.worldText, /^maxSkew: 3$/);
  await capture('10-isolated-gate');

  const returning = await seek(51);
  assert.ok(returning.world > 0 && returning.world < 1);
  assert.equal(returning.gate, 1);
  assert.equal(returning.form, 'v2');
  assert.ok(allReady(returning, 'v1'));
  assert.deepEqual(returning.jobs, queued.jobs);
  await capture('11-clean-scene-fades-in');

  const counterfactual = await seek(54);
  assert.equal(counterfactual.world, 1);
  assert.equal(counterfactual.form, 'v2');
  assert.ok(allReady(counterfactual, 'v1'));
  assert.deepEqual(counterfactual.jobs, queued.jobs);
  assert.deepEqual(locations(counterfactual), locations(first));
  assert.equal(counterfactual.cameraX, overloaded.cameraX);
  assert.equal(counterfactual.cameraScale, overloaded.cameraScale);
  await capture('12-counterfactual-baseline');

  const gateTransit = await seek(57);
  const clusterTransit = await seek(58);
  const firstTicket = ({ jobs }) => jobs.find((job) => job.id === '1-1');
  const x = (ticket) => Number(ticket.position.match(/^translate\((\S+)/)[1]);
  assert.ok(x(firstTicket(gateTransit)) > 556 && x(firstTicket(gateTransit)) < 724);
  assert.ok(x(firstTicket(clusterTransit)) > 793 && x(firstTicket(clusterTransit)) < 867);
  assert.equal(firstTicket(gateTransit).opacity, 1);
  assert.equal(firstTicket(clusterTransit).opacity, 1);
  assert.equal(clusterTransit.stacks.find((stack) => stack.id === '1-1').version, 'v1');
  await capture('12b-token-inside-cluster');

  const bounded = await seek(61);
  withinCapacity(bounded);
  assert.equal(bounded.slots.filter(Boolean).length, 3);
  assert.equal(bounded.stacks.filter((stack) => stack.state === 'pending').length, 3);
  assert.equal(bounded.stacks.filter((stack) => stack.state === 'ready' && stack.version === 'v1').length, 6);
  assert.deepEqual(locations(bounded), locations(first));
  await capture('13-three-at-once');

  const release = await seek(64);
  assert.equal(release.handoff, true);
  assert.equal(release.slots[0], false);
  assert.ok(release.stacks.some((stack) => stack.id === '1-1' && stack.state === 'ready' && stack.version === 'v2'));
  await capture('14-ready-release');

  const handoff = await seek(69);
  withinCapacity(handoff);
  assert.deepEqual(handoff.heldSlots, ['3']);
  assert.equal(handoff.stacks.find((stack) => stack.id === '3-1').slot, '3');
  assert.equal(handoff.jobs.find((job) => job.id === '3-2').stage, 'queued');
  assert.ok(handoff.stacks.some((stack) => stack.state === 'ready' && stack.version === 'v2'));
  assert.ok(handoff.stacks.some((stack) => stack.state === 'pending'));
  assert.ok(handoff.stacks.every((stack) => stack.state !== 'failed'));
  assert.deepEqual(locations(handoff), locations(first));
  await capture('15-slot-handoff');

  const last = await seek(100);
  assert.equal(last.form, 'v2');
  assert.ok(allReady(last, 'v2'));
  assert.deepEqual(last.slots, [false, false, false]);
  assert.deepEqual(locations(last), locations(first));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture('16-ready-v2');
}

try {
  if (captures) await mkdir(captures, { recursive: true });
  for (const [device, width, height] of [['desktop', 1440, 1000], ['mobile', 390, 844]]) {
    for (const colorScheme of ['light', 'dark']) {
      const label = `${device}-${colorScheme}`;
      const page = await browser.newPage({ viewport: { width, height }, colorScheme, isMobile: device === 'mobile', reducedMotion: 'reduce' });
      await checkScene(page, label);
      await page.close();
      console.log(`${label}: baseline, camera and edit, queue, overload, fade, isolated gate, capacity and ready v2 verified`);
    }
  }

  const docs = await browser.newPage({ reducedMotion: 'reduce' });
  assert.equal((await docs.goto(new URL('blog/managing-resource-lifecycle', url).href)).status(), 200);
  const framed = docs.getByRole('group', { name: /maxSkew limits how many LynqNodes update at once/ });
  await framed.getByText('Not Ready? It keeps its slot.', { exact: true }).waitFor();
  assert.equal(await framed.locator('[data-landing-scene]').count(), 0);
  await framed.getByText('maxSkew caps the LynqNodes updating at once; a slot frees only when its node is Ready').waitFor();
  await docs.close();
  console.log('The framed docs keep their existing storyboard and poster.');
} finally {
  await browser.close();
}
