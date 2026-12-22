import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import type { Dataset, FormPreset, TableSnapshot } from '@/components/repl/use-session';
import type { RenderedNode, RenderResult } from '@/lib/lynq-engine';

/** Output of scripts/render-examples.mjs (run before every build): rendered by Lynq's engine. */
export interface SiteRender {
  playground: {
    hub: string;
    forms: string[];
    records: Record<string, string>[];
    namespace: string;
    result: RenderResult;
    /** LynqForm presets for the same rows and hub (examples/customer-web/forms). */
    presets: FormPreset[];
    /** Tables for the Playground: rows.sql and the LynqHub that maps it (examples/datasets). */
    datasets: Dataset[];
    /** The example's table before SQLite opens. */
    table: TableSnapshot;
  };
  hero: {
    table: string;
    columns: { name: string; type: string; boolean: boolean; primary: boolean; default: string | null }[];
    activeColumn: string;
    seed: Record<string, string>[];
    /** Keyed by JSON of the row's non-activate column values, in column order. */
    nodes: Record<string, RenderedNode>;
    namespace: string;
  };
  cli: { csv: string; command: string; output: string };
}

let cached: SiteRender | undefined;

export function siteRender(): SiteRender {
  cached ??= JSON.parse(readFileSync(join(process.cwd(), 'generated', 'render', 'site.json'), 'utf8')) as SiteRender;
  return cached;
}

/** What a LynqRepl session starts from: the customer-web example, rendered by Lynq's engine. */
export function replProps() {
  const { hero, playground } = siteRender();
  const hubDoc = parse(playground.hub) as { metadata: { name: string }; spec: { source: { syncInterval: string } } };
  const formDoc = parse(playground.forms[0]) as { metadata: { name: string } };
  return {
    schema: {
      table: hero.table,
      columns: hero.columns,
      activeColumn: hero.activeColumn,
      namespace: hero.namespace,
      hubName: hubDoc.metadata.name,
      formName: formDoc.metadata.name,
    },
    seed: hero.seed,
    prerendered: hero.nodes,
    files: { 'lynqform.yaml': playground.forms[0], 'lynqhub.yaml': playground.hub },
    syncInterval: hubDoc.spec.source.syncInterval,
  };
}

/** The landing page's row switches: the seed rows, and 'delta' as the landing terminal inserts it. */
export function rowSwitchProps() {
  const { seed, prerendered, schema: { hubName, formName } } = replProps();
  const customers = Object.entries(prerendered).flatMap(([key, { uid, name }]) => {
    const row = seed.find(({ id }) => id === uid);
    const plan = JSON.parse(key).at(-1) as string;
    return row || uid === 'delta' ? [{ id: uid, plan, active: row?.active !== '0', node: name }] : [];
  });
  return { customers, hubName, formName };
}

/** Keep the customer-web mappings while using each adapter's example connection settings. */
export function heroHubFiles(mysqlHub: string) {
  const hubs = { mysql: mysqlHub, postgresql: '', sqlite: '' };
  for (const datasource of ['postgresql', 'sqlite'] as const) {
    const hub = parse(mysqlHub);
    const example = parse(readFileSync(join(process.cwd(), '..', 'examples', 'datasources', datasource + '.yaml'), 'utf8'));
    const connection = example.spec.source[datasource];
    connection.table = hub.spec.source.mysql.table;
    if (datasource === 'postgresql') connection.database = 'lynq_demo';
    hub.spec.source = { type: datasource, syncInterval: hub.spec.source.syncInterval, [datasource]: connection };
    hubs[datasource] = stringify(hub);
  }
  return hubs;
}

/** The example's rows.sql, which the Playground loads into SQLite as its table. */
export const rowsSql = () => readFileSync(join(process.cwd(), '..', 'examples', 'customer-web', 'rows.sql'), 'utf8');

/** Tables the Playground offers: the example's and examples/datasets/*, each with its LynqHub. */
export const datasets = () => siteRender().playground.datasets;

/** The example's table as SQLite answers it, for the Playground's first paint. */
export const tableSnapshot = () => siteRender().playground.table;

/** LynqForm presets for the Playground: the same rows and hub, other infrastructure. */
export const formPresets = () => siteRender().playground.presets;
