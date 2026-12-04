import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { parse, stringify } from 'yaml';

const preview = process.env.LYNQ_PREVIEW_URL ?? 'http://127.0.0.1:3173/';
const template = await readFile(new URL('../../examples/customer-web/forms/preview.yaml', import.meta.url), 'utf8');
const browser = await chromium.launch();

function customForm() {
  const form = parse(template);
  form.metadata.name = 'review';
  const app = form.spec.deployments[0];
  const service = form.spec.services[0];
  form.spec.deployments = ['ui', 'api'].map((role) => {
    const deployment = structuredClone(app);
    deployment.id = role;
    deployment.nameTemplate = `{{ .uid }}-${role}-process`;
    const labels = { role: `{{ .uid }}-${role}` };
    deployment.spec.spec.selector.matchLabels = labels;
    deployment.spec.spec.template.metadata.labels = labels;
    return deployment;
  });
  form.spec.services = ['ui', 'api'].map((role) => {
    const endpoint = structuredClone(service);
    endpoint.id = role + '-endpoint';
    endpoint.dependIds = [role];
    endpoint.nameTemplate = `{{ .uid }}-${role}-endpoint`;
    endpoint.spec.spec.selector = { role: `{{ .uid }}-${role}` };
    return endpoint;
  });
  form.spec.ingresses[0].dependIds = ['ui-endpoint'];
  form.spec.ingresses[0].spec.spec.rules[0].http.paths[0].backend.service.name = '{{ .uid }}-ui-endpoint';
  form.spec.manifests = [{
    id: 'review-policy', nameTemplate: '{{ .uid }}-policy', dependIds: ['api-endpoint'], waitForReady: false,
    spec: { apiVersion: 'example.com/v1', kind: 'ReviewPolicy', spec: { owner: '{{ .uid }}' } },
  }];
  return form;
}

async function exercise(width) {
  const page = await browser.newPage({
    viewport: { width, height: 950 }, isMobile: width < 500, hasTouch: width < 500, reducedMotion: 'reduce',
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const zone = page.getByRole('region', { name: 'Browser cluster' });
  const command = page.getByRole('textbox', { name: /command/i });
  const log = page.getByRole('log');
  const node = (name) => zone.getByRole('group', { name: 'LynqNode customers/' + name, exact: true });
  const run = async (query) => { await command.fill(query); await command.press('Enter'); };
  const openApp = async (customer) => {
    await page.getByRole('button', { name: 'Select ' + customer, exact: true }).click();
    await zone.getByRole('button', { name: 'Open app for ' + customer, exact: true }).click();
    const response = zone.getByRole('status', { name: 'HTTP response' });
    await response.getByText('HTTP 200', { exact: true }).waitFor();
    return JSON.parse(await response.locator('pre').innerText());
  };
  const direct = width < 500;
  assert.equal((await page.goto(new URL(direct ? 'playground?preset=preview' : 'playground', preview).href)).status(), 200);
  await page.getByRole('table', { name: 'customers records' }).waitFor();
  if (!direct) {
    await node('acme-web').getByRole('button', { name: 'Service acme-web, 1 endpoint' }).waitFor();
    await page.getByRole('button', { name: 'Presets & data', exact: true }).click();
    await page.getByRole('button', { name: 'Preview environment', exact: true }).click();
    await node('acme-preview').getByRole('button', { name: 'Service acme-preview, 1 endpoint' }).waitFor();
    await node('acme-web').waitFor({ state: 'detached' });
  }
  await page.evaluate(() => {
    const seen = [];
    window.previewStages = seen;
    const filter = () => {
      const stage = document.querySelector('[aria-label="LynqNode customers/beta-preview"]');
      if (!stage?.dataset.lifecycleResource) return;
      const state = stage.dataset.lifecycleStage + '/' + stage.dataset.lifecycleResource;
      if (!seen.includes(state)) seen.push(state);
    };
    new MutationObserver(filter).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await run("UPDATE customers SET active = TRUE WHERE id = 'beta';");
  const beta = node('beta-preview');
  await beta.getByRole('button', { name: 'ConfigMap beta-preview, Applied' }).waitFor();
  await beta.getByRole('button', { name: 'Service beta-preview, 1 endpoint' }).waitFor();
  await beta.getByText('Rendered only', { exact: true }).waitFor();
  await beta.getByRole('button', { name: 'ConfigMap beta-preview, Applied' }).click();
  await zone.getByText('Observed YAML', { exact: true }).click();
  await zone.locator('details[open] pre').getByText(/PLAN: basic/).waitFor();
  await zone.getByText('Observed YAML', { exact: true }).click();
  await beta.getByRole('button', { name: /Ingress beta-preview, Rendered only/ }).click();
  await zone.getByText('Rendered YAML', { exact: true }).click();
  await zone.locator('details[open] pre').getByText(/kind: Ingress/).waitFor();
  assert.equal(await zone.getByText('Observed YAML', { exact: true }).count(), 0);
  const stages = await page.evaluate(() => window.previewStages);
  assert.ok(stages.indexOf('applying/ConfigMap') >= 0);
  assert.ok(stages.indexOf('applying/ConfigMap') < stages.indexOf('applying/Deployment'));
  assert.ok(stages.indexOf('applying/Deployment') < stages.indexOf('applying/Service'));

  const first = await openApp('beta');
  assert.equal(first.customer, 'beta');
  assert.equal(first.plan, 'basic');
  assert.equal(first.publicUrl, 'https://beta.preview.example.com');
  const route = zone.locator('[data-topology-edge="route"][data-related="true"] > path').first();
  assert.equal(await route.evaluate((path) => {
    const world = path.closest('[data-topology-world]');
    const ingress = world.querySelector('[data-topology-anchor="render:customers/beta-preview/ingress"]').getBoundingClientRect();
    const matrix = path.getScreenCTM();
    const length = path.getTotalLength();
    for (let distance = 0; distance < length; distance += 2) {
      const point = path.getPointAtLength(distance).matrixTransform(matrix);
      if (point.x >= ingress.left && point.x <= ingress.right && point.y >= ingress.top && point.y <= ingress.bottom) return true;
    }
    return false;
  }), false);
  await run('kubectl get pod ' + first.pod + ' -o yaml');
  await log.getByText('value: https://beta.preview.example.com', { exact: true }).first().waitFor();
  await run('kubectl get lynqnodes');
  await log.getByText(/beta-preview.*3.*4.*PartiallyProvisioned/).last().waitFor();
  await run("UPDATE customers SET plan = 'pro' WHERE id = 'beta';");
  await beta.getByRole('button', { name: /^ConfigMap beta-preview,/ }).click();
  const observedYaml = zone.locator('details').filter({ has: page.getByText('Observed YAML', { exact: true }) });
  if (await observedYaml.getAttribute('open') === null) await observedYaml.locator('summary').click();
  await observedYaml.locator('pre').filter({ hasText: 'PLAN: pro' }).waitFor();
  await run('kubectl get configmap beta-preview -o yaml');
  await log.getByText('PLAN: pro', { exact: true }).last().waitFor();
  // An envFrom value is resolved when the container starts. A ConfigMap update
  // alone does not restart the Pod or retroactively change its environment.
  const stillRunning = await openApp('beta');
  assert.equal(stillRunning.pod, first.pod);
  assert.equal(stillRunning.plan, 'basic');

  const form = customForm();
  const apply = async (form) => {
    await page.locator('button[title="lynqform.yaml"]').click();
    await page.getByLabel('lynqform.yaml', { exact: true }).locator('.cm-content').fill(stringify(form));
    await run('kubectl apply -f lynqform.yaml');
  };
  await apply(form);
  const custom = node('beta-review');
  for (const role of ['ui', 'api']) {
    await custom.getByRole('button', { name: `Deployment beta-${role}-process, 1/1 ready`, exact: true }).waitFor();
    await custom.getByRole('button', { name: `Service beta-${role}-endpoint, 1 endpoint`, exact: true }).waitFor();
  }
  await beta.waitFor({ state: 'detached' });
  await custom.getByRole('button', { name: /ReviewPolicy beta-policy, Rendered only/ }).click();
  await zone.getByText('Rendered YAML', { exact: true }).click();
  await zone.locator('details[open] pre').filter({ hasText: 'kind: ReviewPolicy' }).waitFor();
  assert.equal(await zone.getByText('Observed YAML', { exact: true }).count(), 0);
  assert.equal((await openApp('beta')).plan, 'pro');

  // Keep the ConfigMap and one independent runtime branch while the other branch
  // loses its declared prerequisite. The unsupported Ingress stays a plan.
  form.spec.deployments[0].spec.spec.template.spec.containers[0].envFrom[0].configMapRef.name = '{{ .uid }}-missing';
  await apply(form);
  await custom.getByRole('button', { name: 'Service beta-api-endpoint, 1 endpoint', exact: true }).waitFor();
  await custom.getByRole('button', { name: /Deployment beta-ui-process, Blocked, ConfigMap beta-missing/ }).waitFor();
  assert.equal((await openApp('beta')).plan, 'pro');

  form.spec.services[0].dependIds = [];
  await apply(form);
  // Selecting Pods does not delay Service creation without an explicit dependency.
  await custom.getByRole('button', { name: 'Service beta-ui-endpoint, 0 endpoints', exact: true }).waitFor();
  await custom.getByRole('button', { name: 'Service beta-api-endpoint, 1 endpoint', exact: true }).waitFor();

  await run("UPDATE customers SET active = FALSE WHERE id = 'beta';");
  await custom.waitFor({ state: 'detached' });
  await run('kubectl get configmap beta-preview');
  await log.getByText(/configmaps "beta-preview" not found/).last().waitFor();
  assert.deepEqual(errors, []);
  console.log(width + ': ordered ConfigMap and Pod, actual environment, mixed custom resource graph and cleanup passed');
  await page.close();
}

try {
  await exercise(1440);
  await exercise(390);
} finally {
  await browser.close();
}
