'use client';

import { useWorkbenchText } from './workbench-i18n';
import type { View } from '@/lib/sim/customers';
import type { PlaygroundMessages } from '@/lib/i18n/playground';

import { Database, KeyRound, Plus, Table2, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { RenderedNode } from '@/lib/lynq-engine';
import type { CustomerResponse, ObservedWorkloads } from '@/lib/sim/customer-workloads';
import type { BrowserPlanLimits } from '@/lib/sim/customer-workloads';
import { gridStorage, type GridCell, type GridColumn, type GridEntry, type GridMutation, type GridRecord, type GridResult, type GridStorage, type InspectedTable } from '@/lib/sim/sqlite';
import { CustomerWorkloads, type CustomerWorkloadRow } from './customer-workloads';
import { SAMPLE_CUSTOMER, SampleRun, type SampleProgress } from './sample-run';
import { useCustomerApp } from './customer-app';
import { useHydrated } from './use-hydrated';

const PAGE_SIZE = 12;
const control = 'rounded-md px-2.5 py-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-lynq-primary disabled:opacity-40';
const samplePreference = 'lynq-playground-hide-beta-sample';
const secondary = `${control} border border-lynq-border hover:bg-lynq-surface-muted`;
const input = 'min-w-0 rounded-md border border-lynq-border bg-lynq-background px-2 py-1.5 font-mono text-xs focus-visible:outline-2 focus-visible:outline-lynq-primary';

type Props = {
  catalog: GridEntry[];
  inspect: (table: string) => InspectedTable | undefined;
  loaded: boolean;
  mappedTable: string;
  identityColumn: string;
  imageColumn?: string;
  sampleContext?: boolean;
  sampleMessages: PlaygroundMessages['sample'];
  canStartSample?: boolean;
  openConfig?: (file: 'lynqhub.yaml' | 'lynqform.yaml') => void;
  formName?: string;
  hubName?: string;
  syncing?: string;
  renderActivities?: View['renderActivities'];
  configurationId?: number;
  environmentId?: number;
  configurationLimit?: BrowserPlanLimits;
  reconciled?: boolean;
  hubError?: string;
  supported: boolean;
  starting?: boolean;
  observed: ObservedWorkloads;
  workloads: CustomerWorkloadRow[];
  nodes: RenderedNode[];
  /** `done` gets the result: at once, or when the table that is still opening is open. */
  mutate: (request: GridMutation, done: (result: GridResult) => void) => void;
  open: (name: string, receipt: string) => Promise<CustomerResponse>;
  onOpened?: (id: string) => void;
};
type Edit = { row: GridRecord; column: number; version: number; cell: GridCell };

function initialStorage(column: GridColumn): GridStorage {
  if (/INT|BOOL/i.test(column.type)) return 'integer';
  if (/REAL|FLOA|DOUB/i.test(column.type)) return 'real';
  if (/^BLOB$/i.test(column.type)) return 'blob';
  return 'text';
}

function DisplayValue({ cell }: { cell: GridCell }) {
  if (cell.storage === 'null') return <span className="italic text-lynq-muted">NULL</span>;
  if (cell.storage === 'text' && !cell.value) return <span className="text-lynq-muted">''</span>;
  if (cell.storage === 'blob') return <span className="text-lynq-muted">BLOB · {cell.value.length / 2} B</span>;
  return <>{cell.value}</>;
}

function ValueType({ value, onChange, allowDefault = false, label, selectRef }: {
  value: GridStorage | 'default';
  onChange: (type: GridStorage | 'default') => void;
  allowDefault?: boolean;
  label?: string;
  selectRef?: React.Ref<HTMLSelectElement>;
}) {
  const ui = useWorkbenchText();
  return (
    <select ref={selectRef} aria-label={label ?? ui('Value type')} className={input} value={value} onChange={(event) => onChange(event.target.value as GridStorage | 'default')}>
      {allowDefault && <option value="default">{ui('Default')}</option>}
      {gridStorage.map((kind) => <option key={kind} value={kind}>{kind === 'null' ? 'NULL' : kind === 'blob' ? 'BLOB (hex)' : kind}</option>)}
    </select>
  );
}

type DraftRow = { table: string; version: number; column?: number; values: Record<string, GridCell> };

export function CustomerWorkbench({ catalog, inspect, loaded, mappedTable, identityColumn, imageColumn, sampleContext, sampleMessages, canStartSample, openConfig, formName, hubName, syncing, renderActivities, configurationId, environmentId, configurationLimit, reconciled, hubError, supported, starting, observed, workloads, nodes, mutate, open, onOpened }: Props) {
  const ui = useWorkbenchText();
  const mapped = catalog.find((entry) => entry.name.toLowerCase() === mappedTable.toLowerCase())?.name;
  const initial = mapped ?? catalog[0]?.name;
  const [workspace, setWorkspace] = useState<{ tabs: string[]; active?: string; mapped: string; configurationId?: number }>();
  const [selections, setSelections] = useState<Record<string, { key: string; column?: number }>>({});
  const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<Edit>();
  const [insert, setInsert] = useState<DraftRow>();
  const [remove, setRemove] = useState<{ table: string; version: number; row: GridRecord; label: string }>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const catalogMenu = useRef<HTMLDetailsElement>(null);
  const draftRow = useRef<HTMLTableRowElement>(null);
  const addRow = useRef<HTMLButtonElement>(null);
  const [selectionVersion, setSelectionVersion] = useState(0);
  const editor = useRef<HTMLTextAreaElement>(null);
  const cellType = useRef<HTMLSelectElement>(null);
  const cellButton = useRef<HTMLElement>(null);
  const resumeSample = useRef<HTMLButtonElement>(null);
  const [sampleAt, setSampleAt] = useState<number>();
  const hydrated = useHydrated();
  const [sampleDismissed, setSampleHidden] = useState(() => {
    try { return typeof window !== 'undefined' && localStorage.getItem(samplePreference) === '1'; }
    catch { return false; }
  });
  const sampleHidden = hydrated && sampleDismissed;
  const names = new Set(catalog.map((entry) => entry.name));
  const mappingChanged = workspace && workspace.mapped !== mappedTable && mapped;
  const wanted = workspace?.tabs ?? (initial ? [initial] : []);
  const tabs = wanted.filter((name) => names.has(name));
  if (mappingChanged && !tabs.includes(mappingChanged)) tabs.push(mappingChanged);
  const active = mappingChanged || (workspace ? workspace.active : initial);
  const tableName = active && tabs.includes(active) ? active : tabs[0];
  // Reconcile this local UI state with catalog changes before rendering stale editors.
  if (!workspace && initial) {
    setWorkspace({ tabs, active: initial, mapped: mappedTable, configurationId });
  } else if (workspace && (wanted.length !== tabs.length || workspace.active !== tableName || workspace.mapped !== mappedTable || workspace.configurationId !== configurationId)) {
    setWorkspace({ tabs, active: tableName, mapped: mappedTable, configurationId });
    setSelections((previous) => Object.fromEntries(Object.entries(previous).filter(([name]) => names.has(name))));
    if (workspace.active !== tableName || workspace.configurationId !== configurationId) {
      clearEditor();
      setSelectionVersion((version) => version + 1);
      setPage(0);
    }
  }
  const editedRow = edit?.row.key;
  const editedColumn = edit?.column;
  useEffect(() => {
    if (editedRow === undefined || editedColumn === undefined) return;
    (editor.current?.disabled ? cellType.current : editor.current)?.focus({ preventScroll: true });
    editor.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [editedRow, editedColumn]);

  let table: InspectedTable | undefined;
  let loadError: string | undefined;
  if (tableName) {
    try { table = inspect(tableName); }
    catch (cause) { loadError = cause instanceof Error ? cause.message : String(cause); }
  }
  const { columns = [], records = [] } = table ?? {};
  const displayColumns = columns.map((column, index) => ({ column, index }));
  if (tableName === 'customers') {
    const order = ['id', 'active', 'plan', 'image'];
    if (columns.length === order.length && columns.every(({ name }) => order.includes(name))) {
      displayColumns.sort((left, right) => order.indexOf(left.column.name) - order.indexOf(right.column.name));
    }
  }
  const selected = tableName && Object.hasOwn(selections, tableName) ? selections[tableName] : undefined;
  const linked = tableName !== undefined && tableName === mapped;
  const uid = linked ? columns.findIndex((column) => column.name.toLowerCase() === identityColumn.toLowerCase()) : -1;
  const selectedRecord = records.find((row) => row.key === selected?.key) ?? records[0];
  const customer = selectedRecord?.cells[uid]?.storage !== 'null' ? selectedRecord?.cells[uid]?.value : undefined;
  const row = workloads.find((item) => item.customer === customer);
  const rendered = nodes.find((node) => node.uid === customer);
  const draft = insert?.table === tableName ? insert : undefined;
  const start = Math.min(page, Math.max(0, Math.ceil(records.length / PAGE_SIZE) - 1)) * PAGE_SIZE;
  const writable = table && !table.readOnly;
  const currentEdit = tableName && records.some((row) => row.key === edit?.row.key) ? edit : undefined;

  const sampleColumn = columns.findIndex(({ name, notNull, generated, type }) =>
    name === 'active' && notNull && !generated && /^bool(?:ean)?$/i.test(type));
  const sampleRow = sampleContext && linked && writable && sampleColumn >= 0
    ? records.find((record) => record.identity && record.cells[uid]?.storage === 'text' &&
        record.cells[uid].value === SAMPLE_CUSTOMER && record.cells[sampleColumn].storage === 'integer' &&
        /^(0|1)$/.test(record.cells[sampleColumn].value)) : undefined;
  const sampleActive = sampleRow?.cells[sampleColumn].value === '1';
  const sampleStarted = sampleAt === (configurationId ?? 0);
  const sampleAvailable = !!sampleRow && (sampleStarted || !!canStartSample && !hubError && !observed.unavailable);
  const sampleVisible = sampleAvailable && !sampleHidden;
  const sampleApp = workloads.find(({ customer }) => customer === SAMPLE_CUSTOMER);
  const sampleRequest = useCustomerApp(sampleApp, sampleVisible && sampleStarted && supported && !hubError && !observed.unavailable, open, onOpened);
  const sampleOperation = sampleApp && observed.lifecycle?.[sampleApp.name];
  const sampleNode = sampleApp && nodes.find(({ name }) => name === sampleApp.name);
  const sampleHasRuntime = sampleApp && (
    observed.deployments.some(({ name }) => name === sampleApp.name) ||
    observed.services.some(({ name }) => name === sampleApp.name) ||
    observed.pods.some(({ app }) => app === sampleApp.name)
  );
  const sampleCleanup = !sampleActive && (sampleOperation?.action === 'delete' || !!sampleNode || sampleHasRuntime);
  const canChangeSample = sampleRow && !edit && !insert && !remove;
  const sampleProgress: SampleProgress = {
    row: sampleActive ? 'Active' : 'Inactive',
    node: sampleCleanup ? 'Removing' : !sampleActive ? 'Absent' :
      sampleOperation?.stage === 'failed' || sampleNode?.error || hubError ? 'Failed' :
        sampleOperation?.stage === 'observing' ? 'Applied' :
        sampleOperation?.stage === 'applying' || sampleOperation?.stage === 'waiting' ? 'Applying' :
          sampleNode ? 'Planned' : 'Waiting for sync',
    service: sampleCleanup ? 'Cleaning up' : !sampleActive ? 'Absent' :
      sampleRequest.ready ? 'Reachable' :
        sampleApp?.renderOnly || sampleApp?.status?.phase === 'failed' || observed.unavailable || hubError ? 'Unavailable' :
          sampleOperation?.stage === 'waiting' ? 'Waiting for Pod' :
            sampleOperation?.stage === 'applying' && sampleOperation.resource === 'Service' ? 'Applying' : 'Waiting',
  };

  function setSamplePreference(hidden: boolean) {
    setSampleHidden(hidden);
    try {
      if (hidden) localStorage.setItem(samplePreference, '1');
      else localStorage.removeItem(samplePreference);
    } catch { /* The in-tab choice still applies */ }
    requestAnimationFrame(() => {
      if (hidden) resumeSample.current?.focus({ preventScroll: true });
      else document.querySelector<HTMLButtonElement>('#beta-sample [data-sample-action]')?.focus({ preventScroll: true });
    });
  }

  function clearEditor() {
    setEdit(undefined);
    setInsert(undefined);
    setRemove(undefined);
    setError(undefined);
    setNotice(undefined);
  }

  function switchTable(name: string) {
    setWorkspace({ tabs: tabs.includes(name) ? tabs : [...tabs, name], active: name, mapped: mappedTable, configurationId });
    setPage(0);
    clearEditor();
  }

  function closeTable(name: string) {
    const next = tabs.filter((tab) => tab !== name);
    const neighbor = name === tableName ? next[Math.min(tabs.indexOf(name), next.length - 1)] : tableName;
    setWorkspace({ tabs: next, active: neighbor, mapped: mappedTable, configurationId });
    if (name === tableName) {
      setPage(0);
      clearEditor();
    }
    requestAnimationFrame(() => {
      const nextButton = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-sqlite-tab]'))
        .find((button) => button.dataset.sqliteTab === neighbor);
      (nextButton ?? catalogMenu.current?.querySelector('summary'))?.focus();
    });
  }

  function select(record: GridRecord, column?: number) {
    if (!tableName) return;
    setSelections((previous) => ({ ...previous, [tableName]: { key: record.key, column } }));
    setSelectionVersion((version) => version + 1);
  }

  function imageEditor(customerId: string) {
    if (!supported || !linked || !table || !writable || uid < 0 || !imageColumn || edit || insert || remove) return;
    const index = columns.findIndex(({ name }) => name.toLowerCase() === imageColumn.toLowerCase());
    if (index < 0 || columns[index].generated) return;
    const matches = records.filter(({ cells }) => cells[uid].storage !== 'null' && cells[uid].value === customerId);
    const [record] = matches;
    if (matches.length !== 1 || !record.identity || record.cells[index].storage !== 'text') return;
    return () => {
      clearEditor();
      select(record, index);
      setPage(Math.floor(records.indexOf(record) / PAGE_SIZE));
      setEdit({ row: record, column: index, version: table.version, cell: record.cells[index] });
    };
  }

  function save(request: GridMutation, success?: string, then?: () => void) {
    mutate(request, (result) => {
      const saved = result.wrote && !result.error;
      setError(result.error);
      setNotice(saved ? success : undefined);
      if (saved) then?.();
    });
  }

  function startDraft() {
    if (!tableName || !table || table.readOnly) return;
    if (draft) {
      draftRow.current?.querySelector<HTMLInputElement>('input:enabled')?.focus();
      return;
    }
    clearEditor();
    setPage(Math.max(0, Math.ceil(records.length / PAGE_SIZE) - 1));
    setInsert({ table: tableName, version: table.version, values: {} });
    requestAnimationFrame(() => {
      const first = draftRow.current?.querySelector<HTMLInputElement>('input:enabled');
      first?.focus({ preventScroll: true });
      first?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  function cancelDraft() {
    clearEditor();
    requestAnimationFrame(() => addRow.current?.focus({ preventScroll: true }));
  }

  function draftValue(column: GridColumn) {
    return draft && Object.hasOwn(draft.values, column.name) ? draft.values[column.name] : undefined;
  }

  function changeDraft(index: number, storage: GridStorage | 'default', value: string) {
    const column = columns[index];
    setInsert((current) => {
      if (!current) return;
      const values = { ...current.values };
      if (storage === 'default') delete values[column.name];
      return {
        ...current, column: index,
        values: storage === 'default' ? values : { ...values, [column.name]: { storage, value } },
      };
    });
    setError(undefined);
  }

  function saveDraft(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const values = Object.entries(draft.values).map(([column, value]) => ({ column, value }));
    save({ kind: 'insert', table: draft.table, values, version: draft.version }, ui('Row inserted.'), () => {
      setInsert(undefined);
      // The next render reads the actual rows, including SQLite defaults.
      setPage(Math.floor(records.length / PAGE_SIZE));
      requestAnimationFrame(() => addRow.current?.focus({ preventScroll: true }));
    });
  }

  function cancelEdit() {
    setEdit(undefined);
    setError(undefined);
    requestAnimationFrame(() => cellButton.current?.focus({ preventScroll: true }));
  }

  function submitEdit(event: FormEvent) {
    event.preventDefault();
    if (!currentEdit || !tableName) return;
    const { row, column, version, cell } = currentEdit;
    const old = row.cells[column];
    if (old.storage === cell.storage && old.value === cell.value) return cancelEdit();
    save({ kind: 'update', table: tableName, row, column: columns[column].name, value: cell, version }, ui('Cell saved.'), () => {
      setEdit(undefined);
      requestAnimationFrame(() => cellButton.current?.focus({ preventScroll: true }));
    });
  }

  function writeBoolean(record: GridRecord, index: number, enabled: boolean, then?: () => void) {
    if (!table || !tableName) return;
    select(record, index);
    clearEditor();
    save({ kind: 'update', table: tableName, row: record, column: columns[index].name, version: table.version,
      value: { storage: 'integer', value: enabled ? '1' : '0' } }, undefined, then);
  }

  function toggleSample(enabled: boolean) {
    if (!canChangeSample || !sampleRow) return false;
    setPage(Math.floor(records.indexOf(sampleRow) / PAGE_SIZE));
    let wrote = false;
    writeBoolean(sampleRow, sampleColumn, enabled, () => {
      wrote = true;
      if (enabled) setSampleAt(configurationId ?? 0);
    });
    return wrote;
  }

  function cellContents(record: GridRecord, column: GridColumn, index: number, activeCell: boolean) {
    const cell = record.cells[index];
    const reason = table?.readOnly ?? (column.generated ? 'Generated by SQLite' : !record.identity ? 'No unique non-null key or unshadowed rowid' : undefined);
    const boolean = column.notNull && /^bool(?:ean)?$/i.test(column.type) && cell.storage === 'integer' && /^(0|1)$/.test(cell.value);
    if (currentEdit && currentEdit.row.key === record.key && currentEdit.column === index) {
      return (
            <textarea id="grid-cell-value" form="grid-cell-editor" aria-label={ui('Cell value')} ref={editor} rows={1} disabled={currentEdit.cell.storage === 'null'}
              className={`${input} block min-h-10 w-full scroll-mt-20 resize-none rounded-none`} value={currentEdit.cell.value}
              onChange={(event) => setEdit({ ...currentEdit, cell: { ...currentEdit.cell, value: event.target.value } })}
              onKeyDown={(event) => {
                if (event.key === 'Escape') { event.preventDefault(); cancelEdit(); }
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} />
      );
    }
    const label = ui('{column}, row {number}', { column: column.name, number: records.indexOf(record) + 1 });
    if (reason) return <span className="block truncate px-2.5 py-2" title={ui(reason)}><DisplayValue cell={cell} /></span>;
    if (boolean && table && tableName) {
      return (
        <label className="flex min-h-10 cursor-pointer items-center gap-2 px-2.5 text-xs">
          <input type="checkbox" aria-label={label} checked={cell.value === '1'} className="size-4 shrink-0 accent-lynq-primary"
            aria-describedby={sampleVisible && !sampleStarted && record === sampleRow && index === sampleColumn ? 'beta-sample-explainer' : undefined}
            onFocus={() => select(record, index)} onChange={(event) => writeBoolean(record, index, event.target.checked)} />
          <span className={cell.value === '1' ? 'text-lynq-primary' : 'text-lynq-muted'}>{ui(cell.value === '1' ? 'True' : 'False')}</span>
        </label>
      );
    }
    return (
      <button type="button" aria-label={ui('Edit {cell}: {value}', { cell: label, value: cell.storage === 'null' ? 'NULL' : cell.storage === 'blob' ? 'BLOB' : cell.value || ui('empty text') })}
        ref={activeCell ? (element) => { if (element) cellButton.current = element; } : undefined}
        className="block min-h-10 w-full cursor-text truncate px-2.5 text-left hover:bg-lynq-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lynq-primary"
        onClick={(event) => {
          clearEditor();
          select(record, index);
          cellButton.current = event.currentTarget;
          setEdit({ row: record, column: index, version: table!.version, cell });
        }} title={cell.storage === 'blob' ? `BLOB · ${cell.value.length / 2} bytes` : cell.value}>
        <DisplayValue cell={cell} />
      </button>
    );
  }

  const message = !loaded ? ui('Opening SQLite…') : loadError ? ui('Could not read {table}: {error}', { table: tableName ?? '', error: loadError }) :
    !tableName ? ui('Open a table from the catalog, or create one in the terminal.') : ui('This table has no rows.');
  return (
    <div data-workbench="" className="relative grid min-w-0 overflow-hidden rounded-xl border border-lynq-border bg-lynq-surface md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
      {!loaded && <p data-hold-note="session" className="absolute px-3.5 py-6 text-sm text-lynq-muted">{ui('Opening SQLite…')}</p>}
      <section aria-label={ui('Database rows')} className="min-w-0 border-b border-lynq-border md:border-r md:border-b-0">
        <div className="flex min-h-[56px] flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Database size={16} className="text-lynq-primary" aria-hidden /> {ui('Database')}</h2>
          <div className="flex flex-wrap items-center gap-1">
            {sampleAvailable && sampleHidden && (
              <button ref={resumeSample} type="button" className={`${control} text-lynq-primary`} onClick={() => setSamplePreference(false)}>
                {sampleMessages.show}
              </button>
            )}
            {writable && (
              <button ref={addRow} type="button" aria-expanded={!!draft} className={`${secondary} flex items-center gap-1`} onClick={startDraft}>
                <Plus size={14} aria-hidden /> {ui('Add row')}
              </button>
            )}
            <details ref={catalogMenu} className="relative" onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.currentTarget.open = false;
                event.currentTarget.querySelector('summary')?.focus();
              }
            }}>
              <summary className={`${secondary} list-none cursor-pointer`}>{ui('Tables')} <span aria-hidden>▾</span></summary>
              <div className="absolute right-0 z-20 mt-1 max-h-64 w-52 overflow-auto rounded-md border border-lynq-border bg-lynq-surface p-1 shadow-lg">
                {catalog.length ? catalog.map((entry) => (
                  <button key={entry.name} type="button" className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-xs hover:bg-lynq-accent"
                    onClick={() => {
                      switchTable(entry.name);
                      if (catalogMenu.current) catalogMenu.current.open = false;
                      requestAnimationFrame(() => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-sqlite-tab]'))
                        .find((button) => button.dataset.sqliteTab === entry.name)?.focus());
                    }}>
                    <Table2 size={13} aria-hidden className="shrink-0 text-lynq-muted" />
                    <span className="min-w-0 flex-1 break-all font-mono">{entry.name}</span>
                    {entry.kind !== 'table' && <span className="text-lynq-muted">{entry.kind}</span>}
                  </button>
                )) : <p className="p-2 text-xs text-lynq-muted">{ui('No tables')}</p>}
              </div>
            </details>
          </div>
        </div>
        {sampleVisible && <SampleRun started={sampleStarted} progress={sampleProgress} messages={sampleMessages} app={sampleRequest}
          onActivate={!sampleActive && !sampleCleanup && canChangeSample ? () => toggleSample(true) : undefined}
          onDismiss={() => setSamplePreference(true)} onView={sampleStarted ? () => sampleRow && select(sampleRow, sampleColumn) : undefined}
          onDeactivate={sampleActive && canChangeSample ? () => toggleSample(false) : undefined} />}
        <div role="group" aria-label={ui('Open database tabs')} className="flex min-h-10 flex-wrap items-center gap-1 border-y border-lynq-border bg-lynq-surface-muted/60 px-2 py-1">
          {tabs.length ? tabs.map((name) => (
            <div key={name} className={`flex max-w-full min-w-0 items-center rounded-md border ${name === tableName ? 'border-lynq-primary/45 bg-lynq-surface' : 'border-transparent'}`}>
              <button data-sqlite-tab={name} type="button" aria-pressed={name === tableName} onClick={() => switchTable(name)}
                className={`${control} min-w-0 truncate pl-2 pr-1 font-mono`} title={name}>{name}</button>
              <button type="button" aria-label={ui('Close {name} tab', { name })} onClick={() => closeTable(name)}
                className="m-0.5 flex size-8 shrink-0 items-center justify-center rounded text-lynq-muted hover:bg-lynq-accent hover:text-lynq-fg focus-visible:outline-2 focus-visible:outline-lynq-primary">
                <X size={13} aria-hidden />
              </button>
            </div>
          )) : <span className="px-2 text-xs text-lynq-muted">{ui('No open tables')}</span>}
        </div>

        {table && tableName && (
          <div className="max-h-[440px] overflow-auto" aria-label={ui('{name} data', { name: tableName })}>
            <table className="w-full table-fixed border-collapse text-left font-mono text-xs" style={{ minWidth: `${columns.length * 102 + 38}px` }}>
              <caption className="sr-only">{ui('{name} records', { name: tableName })}</caption>
              <thead className="sticky top-0 z-10 bg-lynq-surface-muted text-lynq-fg">
                <tr>
                  <th scope="col" className="w-10 border-b border-r border-lynq-border px-2 text-center text-xs text-lynq-muted">#</th>
                  {displayColumns.map(({ column }) => (
                    <th scope="col" key={column.name} className="max-w-48 border-b border-r border-lynq-border px-2.5 py-2 font-medium">
                      <span className="flex items-center gap-1.5">
                        {column.primary > 0 && <KeyRound size={11} aria-label={ui('Primary key')} className="shrink-0 text-lynq-primary" />}
                        <span className="truncate" title={column.name}>{column.name}</span>
                      </span>
                      <span className="mt-0.5 block text-[10px] font-normal text-lynq-muted">{column.type || 'untyped'}{column.generated ? ' · generated' : ''}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {records.slice(start, start + PAGE_SIZE).map((record, i) => {
                  const isSelected = record.key === selectedRecord?.key;
                  const uidValue = record.cells[uid]?.value;
                  return (
                    <tr key={record.key} className={isSelected ? 'bg-lynq-accent/65' : 'hover:bg-lynq-surface-muted/60'}>
                      <th scope="row" className="border-b border-r border-lynq-border text-center text-xs text-lynq-muted">
                        <button type="button" aria-label={ui('Select {name}', { name: uidValue || ui('row {number}', { number: start + i + 1 }) })} aria-pressed={isSelected}
                          className="min-h-10 w-full px-2 focus-visible:outline-2 focus-visible:outline-lynq-primary"
                          onClick={() => { clearEditor(); select(record); }}>{start + i + 1}</button>
                      </th>
                      {displayColumns.map(({ column, index }) => {
                        const activeCell = isSelected && selected?.column === index;
                        const sampleCell = sampleVisible && !sampleStarted && record === sampleRow && index === sampleColumn;
                        return (
                          <td key={column.name} className={`max-w-56 border-b border-r border-lynq-border ${activeCell ? 'outline-1 -outline-offset-1 outline-lynq-primary' :
                            sampleCell ? 'bg-lynq-accent/55 outline-1 -outline-offset-1 outline-dashed outline-lynq-primary/45' : ''}`}>
                            {cellContents(record, column, index, activeCell)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                {draft && (
                  <tr ref={draftRow} aria-label={ui('Unsaved row')} className="bg-lynq-accent/65"
                    onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); cancelDraft(); } }}>
                    <th scope="row" className="border-b border-r border-lynq-border px-2 text-center text-lynq-primary" title={ui('Unsaved row')}>+</th>
                    {displayColumns.map(({ column, index }) => {
                      const cell = draftValue(column);
                      return (
                        <td key={column.name} className="border-b border-r border-lynq-border">
                          {column.generated ? <span className="px-2 text-lynq-muted">—</span> :
                            <input className="block min-h-10 w-full bg-transparent px-2.5 font-mono text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lynq-primary"
                              aria-label={ui('Draft {column}', { column: column.name })} form="grid-insert-row" autoComplete="off" spellCheck={false}
                              readOnly={cell?.storage === 'null'} placeholder={cell?.storage === 'null' ? 'NULL' : undefined}
                              value={cell?.storage === 'null' ? '' : cell?.value ?? ''}
                              onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault(); }}
                              onFocus={() => setInsert((current) => current ? { ...current, column: index } : current)}
                              onChange={(event) => changeDraft(index, cell?.storage ?? initialStorage(column), event.target.value)} />}
                        </td>
                      );
                    })}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {!records.length && !draft && <p role={loadError ? 'alert' : undefined} className="px-3.5 py-6 text-sm text-lynq-muted">{message}</p>}
        {table && tableName && (
          <div className="flex min-h-10 flex-wrap items-center justify-between gap-1 px-3.5 py-1.5 text-xs text-lynq-muted">
            <p>{table.readOnly ? ui(table.readOnly) : (selectedRecord && !selectedRecord.identity ? ui('This row has no stable writable key.') :
              records.length > PAGE_SIZE ? `${start + 1}–${Math.min(start + PAGE_SIZE, records.length)} of ${records.length}` : ui(records.length === 1 ? '1 row' : '{count} rows', { count: records.length }))}</p>
            <div className="flex items-center gap-1">
              {records.length > PAGE_SIZE && (
                <>
                  <button type="button" disabled={start === 0} className={control} onClick={() => { clearEditor(); setPage(start / PAGE_SIZE - 1); }}>{ui('Previous')}</button>
                  <button type="button" disabled={start + PAGE_SIZE >= records.length} className={control} onClick={() => { clearEditor(); setPage(start / PAGE_SIZE + 1); }}>{ui('Next')}</button>
                </>
              )}
              {selectedRecord?.identity && !edit && !insert && (
                <button type="button" aria-expanded={!!remove} className={control} onClick={() => {
                  const next = !remove ? { table: tableName, version: table.version, row: selectedRecord, label: customer || 'selected row' } : undefined;
                  clearEditor();
                  setRemove(next);
                }}>{ui('Delete row')}</button>
              )}
            </div>
          </div>
        )}
        {remove && remove.table === tableName && (
          <div role="group" aria-label={ui('Confirm row deletion')} className="flex flex-wrap items-center gap-2 border-t border-lynq-border px-3.5 py-2 text-xs">
            <span>{ui('Delete {name}?', { name: remove.label })}</span>
            <button type="button" className={`${secondary} text-status-failed`}
              onClick={() => {
                save({ kind: 'delete', table: remove.table, row: remove.row, version: remove.version }, ui('Row deleted.'), () => setRemove(undefined));
              }}>{ui('Confirm delete')}</button>
            <button type="button" className={secondary} onClick={clearEditor}>{ui('Cancel')}</button>
          </div>
        )}
        {draft && (
          <form id="grid-insert-row" aria-label={ui('Save draft row')} onSubmit={saveDraft}
            className="flex flex-wrap items-center gap-2 border-t border-lynq-primary/35 bg-lynq-surface-muted/65 p-3"
            onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); cancelDraft(); } }}>
            <span className="text-xs font-semibold text-lynq-primary">{ui('Unsaved row')}</span>
            {draft.column !== undefined && columns[draft.column] && (
              <ValueType label={`${columns[draft.column].name} value type`} allowDefault
                value={draftValue(columns[draft.column])?.storage ?? 'default'}
                onChange={(storage) => {
                  const index = draft.column!;
                  changeDraft(index, storage, draftValue(columns[index])?.value ?? '');
                }} />
            )}
            <button className={`${control} ml-auto bg-lynq-primary text-[var(--lynq-primary-foreground)]`}>{ui('Save row')}</button>
            <button type="button" className={secondary} onClick={cancelDraft}>{ui('Cancel')}</button>
          </form>
        )}
        {currentEdit && (
          <form id="grid-cell-editor" aria-label={ui('Edit cell')} onSubmit={submitEdit} className="space-y-2 border-t border-lynq-primary/35 bg-lynq-surface-muted/65 p-3"
            onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); cancelEdit(); } }}>
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="grid-cell-value" className="min-w-0 break-all font-mono text-xs font-semibold">{columns[currentEdit.column]?.name}</label>
              <ValueType selectRef={cellType} value={currentEdit.cell.storage} onChange={(storage) => {
                if (storage !== 'default') setEdit({ ...currentEdit, cell: { ...currentEdit.cell, storage } });
              }} />
              <button className={`${control} ml-auto bg-lynq-primary text-[var(--lynq-primary-foreground)]`}>{ui('Save cell')}</button>
              <button type="button" className={secondary} onClick={cancelEdit}>{ui('Cancel')}</button>
            </div>
          </form>
        )}
        {error && <p role="alert" className="px-3.5 pb-3 text-xs text-status-failed">{error}</p>}
        {notice && <p role="status" className="sr-only">{notice}</p>}
      </section>

      <CustomerWorkloads key={environmentId} openConfig={openConfig} supported={supported} starting={starting} observed={observed}
        row={row} rows={workloads} rendered={rendered} renderedNodes={nodes} configurationLimit={configurationLimit} formName={formName} hubName={hubName} syncing={syncing} renderActivities={renderActivities} reconciling={!reconciled} hubError={hubError} selection={customer} selectionVersion={selectionVersion} linkedTable={mappedTable} open={open} onOpened={onOpened} imageEditor={imageEditor}
        sampleEngaged={sampleVisible && sampleStarted} sampleSignal={sampleRequest.signal} />
    </div>
  );
}
