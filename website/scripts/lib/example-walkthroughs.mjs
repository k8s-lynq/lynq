import { readTableSchema } from './table-schema.mjs';

// Each cue is authored beside the operation it illustrates in the example MDX.
const customer = { node_id: 'acme-corp', is_active: '1' };
const preview = {
  env_id: 'pr-1234', is_active: '1', image_tag: 'registry.example.com/myapp:abc123',
  branch: 'feature/login', commit_sha: 'abc123', base_domain: 'preview.company.com', opened_by: 'alice',
};
const sandbox = {
  account_id: 'acct-1234abc', is_active: '1', plan_type: 'starter', region: 'us-east-1',
  api_replicas: '1', rate_limit_rps: '300', storage_gb: '5', owner_email: 'dev@example.com',
};
const domain = {
  ...customer, custom_domain: 'app.acme.com', domain_verified: '0', cname_target: 'acme-corp.yourplatform.com',
  cpu_request: '100m', memory_request: '128Mi', cpu_limit: '500m', memory_limit: '256Mi',
};
const blue = { ...customer, active_color: 'blue', blue_version: 'v1.0.0', green_version: 'v1.0.0' };
const staged = { ...blue, green_version: 'v2.0.0' };
const flags = {
  ...customer, feature_sso: '0', feature_analytics: '0', feature_advanced_reports: '0',
  feature_audit_logs: '1', feature_webhooks: '0', feature_ai_assistant: '0', feature_config: '{}',
};
const growth = { ...sandbox, plan_type: 'growth', api_replicas: '2', rate_limit_rps: '1000' };
const tiers = {
  ...customer, web_replicas: '2', api_replicas: '3', worker_replicas: '2', db_cpu_request: '500m',
  db_memory_request: '1Gi', db_storage_size: '20Gi', enable_analytics: '0', enable_notifications: '1',
};
const database = {
  ...customer, db_instance_class: 'db.t3.small', db_storage_gb: '50', db_multi_az: '0', plan_type: 'pro',
};

const walkthroughs = {
  'preview-environments': [
    { id: 'preview-before', title: 'Connect Lynq to MySQL', forms: ['preview-stack'], rows: [] },
    { id: 'preview-open', title: 'Open the pull request', forms: ['preview-stack'], rows: [preview], focus: 'ingress' },
    { id: 'preview-push', title: 'Push a new commit', forms: ['preview-stack'], rows: [{ ...preview, image_tag: 'registry.example.com/myapp:def456', commit_sha: 'def456' }], focus: 'app' },
    { id: 'preview-expire', title: 'Expire the preview', forms: ['preview-stack'], rows: [] },
  ],
  'developer-sandboxes': [
    { id: 'sandbox-before', title: 'Connect Lynq to MySQL', forms: ['sandbox-stack'], rows: [] },
    { id: 'sandbox-signup', title: 'Create a sandbox', forms: ['sandbox-stack'], rows: [sandbox], focus: 'api' },
    { id: 'sandbox-upgrade', title: 'Upgrade to Growth', forms: ['sandbox-stack'], rows: [growth], focus: 'api' },
    { id: 'sandbox-close', title: 'Close the account', forms: ['sandbox-stack'], rows: [{ ...growth, is_active: '0' }] },
  ],
  'blue-green': [
    { id: 'blue-setup', title: 'Connect Lynq to MySQL', forms: ['blue-green-app'], rows: [] },
    { id: 'blue-live', title: 'Traffic is on Blue', forms: ['blue-green-app'], rows: [blue], focus: 'svc-main' },
    { id: 'blue-stage', title: 'Stage v2 on Green', forms: ['blue-green-app'], rows: [staged], focus: 'green', detail: ['Image', 'spec.template.spec.containers.0.image'] },
    { id: 'blue-test', title: 'Test Green separately', forms: ['blue-green-app'], rows: [staged], focus: 'green-test-ingress', detail: ['Host', 'spec.rules.0.host'] },
    { id: 'blue-switch', title: 'Switch traffic to Green', forms: ['blue-green-app'], rows: [{ ...staged, active_color: 'green' }], focus: 'svc-main' },
    { id: 'blue-rollback', title: 'Send traffic back to Blue', forms: ['blue-green-app'], rows: [staged], focus: 'svc-main' },
  ],
  'custom-domains': [
    { id: 'domain-setup', title: 'Connect Lynq to MySQL', forms: ['domain-stack'], rows: [] },
    { id: 'domain-default', title: 'Serve the default domain', forms: ['domain-stack'], rows: [{ ...domain, custom_domain: '' }], focus: 'default-ingress' },
    { id: 'domain-request', title: 'Wait for DNS verification', forms: ['domain-stack'], rows: [domain], focus: 'default-ingress' },
    { id: 'domain-verify', title: 'Render the verified domain', forms: ['domain-stack'], rows: [{ ...domain, domain_verified: '1' }], focus: 'custom-ingress' },
  ],
  'multi-tier': [
    { id: 'tiers-setup', title: 'Connect Lynq to MySQL', forms: ['data-tier'], rows: [] },
    { id: 'tiers-data', title: 'Render the data tier', forms: ['data-tier'], rows: [tiers], focus: 'postgres' },
    { id: 'tiers-api', title: 'Add the API tier', forms: ['data-tier', 'api-tier'], rows: [tiers], focus: 'api' },
    { id: 'tiers-web', title: 'Add the web tier', forms: ['data-tier', 'api-tier', 'web-tier'], rows: [tiers], focus: 'web' },
    { id: 'tiers-worker', title: 'Add the worker tier', forms: ['data-tier', 'api-tier', 'web-tier', 'worker-tier'], rows: [tiers], focus: 'worker' },
  ],
  'database-per-tenant': [
    { id: 'db-before', title: 'Connect Lynq to MySQL', forms: ['database-provisioning'], rows: [] },
    { id: 'db-insert', title: 'Insert a node record', forms: ['database-provisioning'], rows: [database], reveal: 0 },
    { id: 'db-provision', title: 'Render the provisioning plan', forms: ['database-provisioning'], rows: [database], focus: 'rds-instance' },
    { id: 'db-remove', title: 'Decommission the node', forms: ['database-provisioning'], rows: [{ ...database, is_active: '0' }] },
  ],
  'feature-flags': [
    { id: 'flags-setup', title: 'Connect Lynq to MySQL', forms: ['base-app'], rows: [] },
    { id: 'flags-base', title: 'Start with the base app', forms: ['base-app'], rows: [flags], focus: 'app' },
    { id: 'flags-sso', title: 'Enable SSO on the base app', forms: ['base-app'], rows: [{ ...flags, feature_sso: '1' }], focus: 'app' },
    { id: 'flags-filter', title: 'Keep AI out of the filtered view', forms: ['base-app', 'ai-assistant'], rows: [{ ...flags, feature_sso: '1' }] },
    { id: 'flags-enable', title: 'Enable the AI workload', forms: ['base-app', 'ai-assistant'], rows: [{ ...flags, feature_sso: '1', feature_ai_assistant: '1' }], focus: 'ai-assistant' },
    { id: 'flags-disable', title: 'Remove the AI workload', forms: ['base-app', 'ai-assistant'], rows: [{ ...flags, feature_sso: '1' }] },
  ],
};

function blueGreenSelector(nodes, stage) {
  if (!nodes.length) return;
  const [node] = nodes;
  const service = node.objects.find(({ id, kind }) => id === 'svc-main' && kind === 'Service');
  const selector = service?.manifest?.spec?.selector;
  const color = selector?.color;
  const labels = Object.entries(selector ?? {});
  const matches = node.objects.filter((item) => item.kind === 'Deployment' && item.namespace === service?.namespace &&
    labels.every(([key, value]) => item.manifest?.spec?.template?.metadata?.labels?.[key] === value));
  if (!service || typeof color !== 'string' || !color || matches.length !== 1) {
    throw new Error(`blue-green/${stage}: shared Service must select one Deployment pod template`);
  }
  return { node: node.name, service: service.id, deployment: matches[0].id, color };
}

function readField(value, path) {
  return (Array.isArray(path) ? path : path.split('.')).reduce((item, key) =>
    Array.isArray(item) && Number.isNaN(Number(key)) ? item.find((entry) => entry.name === key) : item?.[key], value);
}

const container = 'spec.template.spec.containers.0';
const host = 'spec.rules.0.host';
const policy = (object) => object.manifest.metadata.annotations['lynq.sh/deletion-policy'];

function stageCue(stage, previous, stages, definition, resources) {
  const focused = (current, id = current?.focus?.resource) => current?.nodes.flatMap(({ objects }) => objects).find((item) => item.id === id);
  const object = focused(stage);
  const resource = (lines) => ({ ...stage.focus, lines });
  const plan = (...lines) => ({ anchor: 'plan:outcome', lines });
  const input = (name, ...lines) => ({ anchor: `input:${name}`, lines });
  const field = (item, path) => {
    const value = readField(item?.manifest, path);
    if (value === undefined || value === null) throw new Error(`${stage.id}: missing ${path}`);
    return String(value);
  };
  const delta = (label, path, format = String, id) => {
    const before = format(field(focused(previous, id), path));
    const value = format(field(focused(stage, id), path));
    if (before === value) throw new Error(`${stage.id}: ${label} did not change`);
    return `${label} ${before} → ${value}`;
  };
  const absent = (id, source = previous) => {
    const item = focused(source, id);
    if (!item || stage.nodes.some(({ objects }) => objects.some(({ kind, namespace, name }) =>
      kind === item.kind && namespace === item.namespace && name === item.name))) {
      throw new Error(`${stage.id}: expected ${id} absent from the current plan`);
    }
    return item;
  };
  const activation = () => `is_active = ${definition.rows[0].is_active}`;
  switch (stage.id) {
    case 'preview-before':
    case 'sandbox-before':
    case 'domain-setup':
    case 'tiers-setup':
    case 'db-before':
    case 'flags-setup':
      return input('hub', `Sync every ${resources.get(stage.hubs[0]).doc.spec.source.syncInterval}`);
    case 'preview-open':
    case 'domain-default':
      return resource([field(object, host)]);
    case 'preview-push':
      return resource([delta('Image tag', `${container}.image`, (image) => image.split(':').at(-1), 'app')]);
    case 'preview-expire': {
      const item = absent('ns');
      return plan(`Namespace ${item.name} · out of plan`, 'Preview row deleted');
    }
    case 'domain-request': {
      const item = absent('custom-ingress', stages.find(({ id }) => id === 'domain-verify'));
      return resource(['Ingress absent', item.name, `domain_verified=${definition.rows[0].domain_verified}`]);
    }
    case 'domain-verify':
      return resource([field(object, host), `domain_verified=${definition.rows[0].domain_verified}`]);
    case 'flags-base':
      return resource([`FEATURE_SSO = ${field(object, `${container}.env.FEATURE_SSO.value`)}`]);
    case 'flags-sso':
      return resource([delta('FEATURE_SSO', `${container}.env.FEATURE_SSO.value`, String, 'app')]);
    case 'flags-filter': {
      const view = stage.tables.find((table) => !previous.tables.includes(table));
      const count = definition.rows.filter((row) => row.is_active === '1' && row.feature_ai_assistant === '1').length;
      if (!view || count || stage.nodes.some(({ form }) => form === 'ai-assistant')) {
        throw new Error(`${stage.id}: expected an empty AI view`);
      }
      return { ...input('mysql', `${count} rows`), item: view };
    }
    case 'flags-enable':
      return resource([`GPU request: ${field(object, [...container.split('.'), 'resources', 'requests', 'nvidia.com/gpu'])}`]);
    case 'flags-disable': {
      absent('ai-assistant');
      const node = previous.nodes.find(({ form }) => form === 'ai-assistant');
      if (!node || stage.nodes.some(({ name }) => name === node.name)) throw new Error(`${stage.id}: AI node still in plan`);
      return plan(`LynqNode ${node.name} · out of plan`, `feature_ai_assistant = ${definition.rows[0].feature_ai_assistant}`);
    }
    case 'tiers-data': {
      const claim = 'spec.volumeClaimTemplates.0';
      return resource([`Claim ${field(object, `${claim}.metadata.name`)}: ${field(object, `${claim}.spec.resources.requests.storage`)}`]);
    }
    case 'tiers-api':
      return resource(['Redis host', new URL(field(object, `${container}.env.REDIS_URL.value`)).hostname]);
    case 'tiers-worker':
      return resource(['DB Secret ref', field(object, `${container}.env.DATABASE_URL.valueFrom.secretKeyRef.name`)]);
    case 'tiers-web':
      return resource([`API_URL`, field(object, `${container}.env.API_URL.value`)]);
    case 'sandbox-signup':
      return resource([`Plan: ${field(focused(stage, 'config'), 'data.PLAN_TYPE')}`, `Replicas: ${field(object, 'spec.replicas')}`]);
    case 'sandbox-upgrade':
      return resource([delta('Plan', 'data.PLAN_TYPE', String, 'config'), delta('Replicas', 'spec.replicas', String, 'api')]);
    case 'sandbox-close': {
      const item = absent('ns');
      return plan(`Namespace ${item.name} · out of plan`, activation());
    }
    case 'db-insert': {
      const [node] = stage.nodes;
      return { node: node.name, lines: [`Source row: ${node.uid}`] };
    }
    case 'db-provision':
      return resource([`Class: ${field(object, 'spec.forProvider.dbInstanceClass')}`, `Storage: ${field(object, 'spec.forProvider.allocatedStorage')} GiB`]);
    case 'db-remove': {
      const app = absent('app');
      const instance = absent('rds-instance');
      return plan(`Deployment ${app.name} · out of plan`, `${instance.kind} ${instance.name} · policy: ${policy(instance)}`);
    }
  }
}

export function renderExampleWalkthroughs(read, render, parse, stringify, slugs) {
  return Object.fromEntries(slugs.map((slug) => {
    // A page shows its example files with <RepoFile>; read them as if they were inline blocks.
    const mdx = read(`website/content/examples/${slug}.mdx`).replace(
      /<RepoFile path="([^"]+\.(sql|yaml))"[^>]*\/>/g,
      (_, path, lang) => `\`\`\`${lang}\n${read(path).replace(/\n*$/, '\n')}\`\`\``,
    );
    if (!walkthroughs[slug]) throw new Error(`${slug}: missing walkthrough`);
    const sql = [...mdx.matchAll(/^```sql\n([\s\S]*?)^```$/gm)]
      .find(([, block]) => /^CREATE TABLE\b/im.test(block))?.[1] ?? '';
    const { table, columns } = readTableSchema(sql, slug);
    const schema = { table, columns: columns.map(({ name, type, primary }) => ({ name, type, primary })) };
    const stages = [
      { id: 'start', title: 'Start empty', forms: [], rows: [] },
      { id: 'schema', title: 'Define the database table', forms: [], rows: [], schema },
      ...walkthroughs[slug],
    ];
    const markers = [...mdx.matchAll(/<ExampleStage id="([^"]+)"\s*\/>/g)].map(([, id]) => id);
    if (JSON.stringify(markers) !== JSON.stringify(stages.map(({ id }) => id))) {
      throw new Error(`${slug}: walkthrough steps must match the MDX markers in order`);
    }
    // A full form appears after its minimal counterpart and supersedes it.
    const resources = new Map();
    for (const [, yaml] of mdx.matchAll(/^```yaml\n([\s\S]*?)^```$/gm)) {
      const doc = parse(yaml);
      if (doc?.kind === 'LynqHub' || doc?.kind === 'LynqForm') resources.set(doc.metadata.name, { yaml, doc });
    }

    const rendered = new Map();
    const steps = stages.map(({ forms, rows, reveal, focus, detail, id, title, schema }) => {
      const nodes = [];
      const inputs = new Map();
      for (const name of forms) {
        const form = resources.get(name);
        const hubName = form.doc.spec.hubId;
        const hub = resources.get(hubName);
        inputs.set(hubName, hub.doc.spec.source.mysql.table);
        const records = hubName === 'nodes-with-ai' ? rows.filter((row) => row.feature_ai_assistant === '1') : rows;
        // The example documents a verification gate for this Ingress. Only include it
        // in the desired plan once the row meets the documented predicate.
        const yaml = slug === 'custom-domains' && rows[0]?.domain_verified !== '1'
          ? stringify({ ...form.doc, spec: { ...form.doc.spec, ingresses: form.doc.spec.ingresses.filter((rule) => rule.id !== 'custom-ingress') } })
          : form.yaml;
        const request = { hub: hub.yaml, forms: [yaml], records, namespace: hub.doc.metadata.namespace };
        const key = JSON.stringify(request);
        if (!rendered.has(key)) rendered.set(key, render(request));
        const result = rendered.get(key);
        const broken = result.error ?? result.nodes.flatMap((node) => [node.error, ...node.objects.map((item) => item.error ?? item.skippedFor)]).find(Boolean);
        if (broken) throw new Error(`${slug}/${id}: ${broken}`);
        nodes.push(...result.nodes.map((node) => reveal === 0 ? { ...node, objects: [] } : node));
      }
      const focused = nodes.flatMap((node) => node.objects.map((item) => ({ node, item }))).find(({ item }) => item.id === focus);
      if (focus && !focused) throw new Error(`${slug}/${id}: no resource with ID ${focus}`);
      const value = detail && readField(focused?.item.manifest, detail[1]);
      if (detail && (value === undefined || value === null)) throw new Error(`${slug}/${id}: no value for ${detail[1]}`);
      return {
        id, title, schema, nodes, hubs: [...inputs.keys()], forms, tables: [...new Set(inputs.values())],
        focus: focused && { node: focused.node.name, resource: focused.item.id },
        detail: detail && { label: detail[0], value: String(value) },
        selector: slug === 'blue-green' ? blueGreenSelector(nodes, id) : undefined,
      };
    });
    return [slug, steps.map((step, index) => ({
      ...step,
      cue: stageCue(step, steps[index - 1], steps, stages[index], resources),
    }))];
  }));
}
