'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronRight, ClipboardCopy, Download, Pencil, Plus, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { RESOURCE_KINDS, kindOf, ui } from './resource-kinds';
import {
  CONFLICT_POLICIES,
  CREATION_POLICIES,
  DEFAULT_HUB_ID,
  DELETION_POLICIES,
  MAX_TIMEOUT,
  MIN_TIMEOUT,
  PATCH_STRATEGIES,
  emptyDraft,
  generateYaml,
  importYaml,
  validateDraft,
  type Draft,
  type FormResource,
} from './form-builder/model';

type Tab = 'preview' | 'editor';
const TABS: { id: Tab; label: string }[] = [
  { id: 'preview', label: 'Preview' },
  { id: 'editor', label: 'Editor' },
];

const VARIABLES: { name: string; description: string; deprecated?: boolean }[] = [
  { name: '.uid', description: 'Node unique identifier' },
  { name: '.activate', description: 'Activation status' },
  { name: '.hubId', description: 'LynqHub name' },
  { name: '.templateRef', description: 'LynqForm name' },
  { name: '.<extra>', description: 'Any key from extraValueMappings' },
  { name: '.hostOrUrl', description: 'Original URL/host value', deprecated: true },
  { name: '.host', description: 'Host extracted from .hostOrUrl', deprecated: true },
];

const POLICY_LABELS = {
  creationPolicy: {
    WhenNeeded: 'WhenNeeded (default): reapply on changes',
    Once: 'Once: create only once, never reapply',
  },
  deletionPolicy: {
    Delete: 'Delete (default): remove on node deletion',
    Retain: 'Retain: keep the resource after deletion',
  },
  conflictPolicy: {
    Stuck: 'Stuck (default): stop on conflicts',
    Force: 'Force: take ownership (apply only)',
  },
  patchStrategy: {
    apply: 'apply (default): Server-Side Apply',
    merge: 'merge: strategic merge patch',
    replace: 'replace: full replacement',
  },
} as const;

/** Every resource that depends on `id`, directly or through others. Picking one as a dependency would form a cycle. */
function dependentsOf(id: string, resources: readonly FormResource[]): Set<string> {
  const found = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const r of resources) {
      if (r.dependIds.includes(current) && !found.has(r.id)) {
        found.add(r.id);
        stack.push(r.id);
      }
    }
  }
  return found;
}

export function FormBuilder() {
  const uid = useId();
  const [hubId, setHubId] = useState(DEFAULT_HUB_ID);
  const [resources, setResources] = useState<FormResource[]>([]);
  const [variablesOpen, setVariablesOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>('preview');
  const [editorContent, setEditorContent] = useState('');
  const [parseError, setParseError] = useState('');
  const [notice, setNotice] = useState('');
  // null: dialog closed. -1: adding. Otherwise the index being edited.
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [showErrors, setShowErrors] = useState(false);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ preview: null, editor: null });
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const generatedYaml = useMemo(() => generateYaml(hubId, resources), [hubId, resources]);

  const others = useMemo(
    () => (editing !== null && editing >= 0 ? resources.filter((_, i) => i !== editing) : resources),
    [editing, resources],
  );
  const cycleRisk = useMemo(
    () => (editing !== null && editing >= 0 ? dependentsOf(resources[editing].id, resources) : new Set<string>()),
    [editing, resources],
  );
  const draftErrors = validateDraft(draft, others);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (editing !== null && !dialog.open) dialog.showModal();
    if (editing === null && dialog.open) dialog.close();
  }, [editing]);

  useEffect(() => () => clearTimeout(noticeTimer.current), []);

  function announce(message: string) {
    setNotice(message);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(''), 2500);
  }

  function selectTab(tab: Tab) {
    if (tab === 'editor' && !editorContent) setEditorContent(generatedYaml);
    setParseError('');
    setActiveTab(tab);
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = TABS.findIndex((t) => t.id === activeTab);
    let next = -1;
    if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = TABS.length - 1;
    if (next < 0) return;
    event.preventDefault();
    selectTab(TABS[next].id);
    tabRefs.current[TABS[next].id]?.focus();
  }

  function openDialog(index: number) {
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDraft(index >= 0 ? { ...resources[index], dependIds: [...resources[index].dependIds] } : emptyDraft());
    setShowErrors(false);
    setEditing(index);
  }

  function closeDialog() {
    setEditing(null);
    setDraft(emptyDraft());
    returnFocusRef.current?.focus();
  }

  function saveDraft() {
    if (draftErrors.length > 0 || !draft.type) {
      setShowErrors(true);
      return;
    }
    const saved: FormResource = {
      ...draft,
      type: draft.type,
      id: draft.id.trim(),
      nameTemplate: draft.nameTemplate.trim(),
      dependIds: draft.dependIds.filter((d) => others.some((r) => r.id === d)),
    };
    setResources((prev) => {
      if (editing === null || editing < 0) return [...prev, saved];
      const oldId = prev[editing].id;
      return prev.map((r, i) => {
        if (i === editing) return saved;
        // Keep references valid when an ID is renamed.
        return oldId === saved.id ? r : { ...r, dependIds: r.dependIds.map((d) => (d === oldId ? saved.id : d)) };
      });
    });
    announce(editing !== null && editing >= 0 ? `Updated ${saved.id}` : `Added ${saved.id}`);
    closeDialog();
  }

  function removeResource(index: number) {
    const removed = resources[index];
    if (!window.confirm(`Remove ${removed.id}?`)) return;
    // Drop references to it too; the operator rejects a dependIds entry that names no resource.
    setResources((prev) =>
      prev
        .filter((_, i) => i !== index)
        .map((r) => ({ ...r, dependIds: r.dependIds.filter((d) => d !== removed.id) })),
    );
    announce(`Removed ${removed.id}`);
  }

  function resetBuilder() {
    if (!window.confirm('Reset the builder? All resources will be removed.')) return;
    setHubId(DEFAULT_HUB_ID);
    setResources([]);
    setEditorContent('');
    setParseError('');
    announce('Builder reset');
  }

  async function copyYaml() {
    try {
      await navigator.clipboard.writeText(generatedYaml);
      announce('Copied to clipboard');
    } catch {
      announce('Copy failed. Select the YAML and copy it manually.');
    }
  }

  function downloadYaml() {
    const url = URL.createObjectURL(new Blob([generatedYaml], { type: 'text/yaml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'lynqform.yaml';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function importFromEditor() {
    const result = importYaml(editorContent);
    if (!result.ok) {
      setParseError(result.error);
      return;
    }
    setParseError('');
    if (result.hubId) setHubId(result.hubId);
    setResources(result.resources);
    setActiveTab('preview');
    const skipped = result.skipped > 0 ? ` (${result.skipped} without an id skipped)` : '';
    announce(`Imported ${result.resources.length} resources${skipped}`);
  }

  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function toggleDep(id: string, checked: boolean) {
    setDraft((d) => ({ ...d, dependIds: checked ? [...d.dependIds, id] : d.dependIds.filter((x) => x !== id) }));
  }

  const f = (name: string) => `${uid}-${name}`;
  const isEditing = editing !== null && editing >= 0;

  return (
    <div className="not-prose my-8">
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Form panel */}
        <section aria-labelledby={f('title')} className={cn(ui.panel, 'lg:max-h-[50rem]')}>
          <div className={ui.panelHeader}>
            <h3 id={f('title')} className="text-base font-semibold text-lynq-fg">
              Form Builder
            </h3>
            <button type="button" onClick={resetBuilder} className={ui.button}>
              <RotateCcw aria-hidden className="size-4" />
              Reset
            </button>
          </div>

          <div className="overflow-y-auto">
            <div className="border-b border-lynq-border p-5">
              <h4 className="mb-3 text-sm font-semibold text-lynq-fg">Hub settings</h4>
              <label htmlFor={f('hub')} className={ui.label}>
                Hub ID <span aria-hidden>*</span>
              </label>
              <input
                id={f('hub')}
                type="text"
                required
                value={hubId}
                onChange={(e) => setHubId(e.target.value)}
                placeholder="my-hub"
                aria-describedby={f('hub-hint')}
                className={cn(ui.input, 'font-mono')}
              />
              <span id={f('hub-hint')} className={ui.hint}>
                Name of the LynqHub this form reads rows from (spec.hubId, immutable after creation)
              </span>
            </div>

            <div className="border-b border-lynq-border p-5">
              <h4 className="text-sm font-semibold text-lynq-fg">
                <button
                  type="button"
                  aria-expanded={variablesOpen}
                  aria-controls={f('vars')}
                  onClick={() => setVariablesOpen((o) => !o)}
                  className="-mx-1 inline-flex items-center gap-1.5 rounded px-1 focus-visible:outline-2 focus-visible:outline-lynq-primary"
                >
                  <ChevronRight
                    aria-hidden
                    className={cn('size-4 text-lynq-muted transition-transform', variablesOpen && 'rotate-90')}
                  />
                  Available variables
                </button>
              </h4>
              <div id={f('vars')} hidden={!variablesOpen} className="mt-3">
                <dl className="space-y-1.5">
                  {VARIABLES.map((v) => (
                    <div
                      key={v.name}
                      className="flex flex-wrap items-baseline justify-between gap-2 rounded-md bg-lynq-surface-muted px-3 py-2"
                    >
                      <dt>
                        <code className="font-mono text-sm text-lynq-primary">{v.name}</code>
                      </dt>
                      <dd className="text-xs text-lynq-muted">
                        {v.description}
                        {v.deprecated && <span className="ml-1.5 font-medium text-lynq-fg">(deprecated, removed in v1.3.0)</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 rounded-md border-l-2 border-lynq-primary bg-lynq-accent px-3 py-2 text-xs text-lynq-fg">
                  Use them in any template field, for example <code className="font-mono">{'{{ .uid }}-app'}</code>.
                  For a host, map the column in <code className="font-mono">extraValueMappings</code> and use{' '}
                  <code className="font-mono">{'{{ .url | toHost }}'}</code>.
                </p>
              </div>
            </div>

            <div className="p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-lynq-fg">Resources</h4>
                <button type="button" onClick={() => openDialog(-1)} className={ui.primary}>
                  <Plus aria-hidden className="size-4" />
                  Add resource
                </button>
              </div>

              {resources.length === 0 ? (
                <div className="rounded-md border border-dashed border-lynq-border p-6 text-center text-sm text-lynq-muted">
                  <p>No resources added yet.</p>
                  <p className="mt-1 text-xs">Select “Add resource” to start building your form.</p>
                </div>
              ) : (
                <ul className="flex flex-col gap-2.5">
                  {resources.map((r, i) => (
                    <li
                      key={`${r.type}-${r.id}`}
                      className="flex items-start gap-2 rounded-md border border-lynq-border bg-lynq-surface-muted p-3 transition-colors hover:border-lynq-primary"
                    >
                      <button
                        type="button"
                        onClick={() => openDialog(i)}
                        aria-label={`Edit ${r.id} (${kindOf(r.type)})`}
                        className="min-w-0 flex-1 rounded text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lynq-primary"
                      >
                        <span className="inline-block rounded bg-lynq-accent px-2 py-0.5 text-xs font-semibold text-lynq-fg">
                          {kindOf(r.type)}
                        </span>
                        <span className="mt-1.5 flex items-center gap-1.5 font-mono text-sm font-semibold text-lynq-fg">
                          {r.id}
                          <Pencil aria-hidden className="size-3.5 text-lynq-muted" />
                        </span>
                        {r.dependIds.length > 0 && (
                          <span className="mt-1 block text-xs text-lynq-muted">
                            Depends on: <span className="font-mono">{r.dependIds.join(', ')}</span>
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeResource(i)}
                        aria-label={`Remove ${r.id}`}
                        className={cn(ui.icon, 'hover:text-status-failed')}
                      >
                        <Trash2 aria-hidden className="size-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>

        {/* Preview / editor panel */}
        <section aria-label="LynqForm YAML" className={cn(ui.panel, 'min-h-[25rem]')}>
          <div className={ui.panelHeader}>
            <div role="tablist" aria-label="YAML view" className="flex gap-1">
              {TABS.map((t) => {
                const selected = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    ref={(el) => {
                      tabRefs.current[t.id] = el;
                    }}
                    type="button"
                    role="tab"
                    id={f(`tab-${t.id}`)}
                    aria-selected={selected}
                    aria-controls={f(`panel-${t.id}`)}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => selectTab(t.id)}
                    onKeyDown={onTabKeyDown}
                    className={cn(
                      'rounded-t px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-lynq-primary',
                      'border-b-2',
                      selected
                        ? 'border-lynq-primary text-lynq-primary'
                        : 'border-transparent text-lynq-muted hover:text-lynq-fg',
                    )}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-2">
              {activeTab === 'preview' ? (
                <>
                  <button type="button" onClick={copyYaml} className={ui.button}>
                    <ClipboardCopy aria-hidden className="size-4" />
                    Copy
                  </button>
                  <button type="button" onClick={downloadYaml} className={ui.button}>
                    <Download aria-hidden className="size-4" />
                    Download
                  </button>
                </>
              ) : (
                editorContent !== generatedYaml && (
                  <button type="button" onClick={importFromEditor} className={ui.primary}>
                    <Upload aria-hidden className="size-4" />
                    Import to UI
                  </button>
                )
              )}
            </div>
          </div>

          <div
            role="tabpanel"
            id={f('panel-preview')}
            aria-labelledby={f('tab-preview')}
            hidden={activeTab !== 'preview'}
            className="flex-1 overflow-auto bg-lynq-bg"
          >
            {/* The scrollable region must be focusable so keyboard users can scroll it. */}
            <pre
              tabIndex={0}
              aria-label="Generated LynqForm YAML"
              className="m-0 h-full min-h-[22rem] overflow-auto p-4 font-mono text-[0.8125rem] leading-relaxed text-lynq-fg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lynq-primary"
            >
              <code>{generatedYaml}</code>
            </pre>
          </div>

          <div
            role="tabpanel"
            id={f('panel-editor')}
            aria-labelledby={f('tab-editor')}
            hidden={activeTab !== 'editor'}
            className="flex flex-1 flex-col"
          >
            <label htmlFor={f('editor')} className="sr-only">
              LynqForm YAML to import
            </label>
            <textarea wrap="off"
              id={f('editor')}
              value={editorContent}
              onChange={(e) => setEditorContent(e.target.value)}
              placeholder="Paste your LynqForm YAML here..."
              spellCheck={false}
              aria-describedby={f('editor-hint')}
              aria-invalid={parseError ? true : undefined}
              aria-errormessage={parseError ? f('parse-error') : undefined}
              className={ui.textarea}
            />
            <div aria-live="polite">
              {parseError && (
                <p
                  id={f('parse-error')}
                  className="border-t border-l-4 border-lynq-border border-l-status-failed bg-lynq-surface-muted px-4 py-2.5 text-sm text-lynq-fg"
                >
                  <span className="font-semibold">Import failed: </span>
                  {parseError}
                </p>
              )}
            </div>
            <p id={f('editor-hint')} className="border-t border-lynq-border bg-lynq-accent px-4 py-2.5 text-xs text-lynq-fg">
              Paste a LynqForm and select “Import to UI” to load it into the form. Resource specs are not imported.
            </p>
          </div>
        </section>
      </div>

      <div role="status" aria-live="polite" className="pointer-events-none fixed right-6 bottom-6 z-50">
        {notice && (
          <p className="rounded-md bg-fd-primary px-4 py-2.5 text-sm font-medium text-fd-primary-foreground shadow-lg">
            {notice}
          </p>
        )}
      </div>

      <dialog
        ref={dialogRef}
        aria-labelledby={f('dialog-title')}
        onCancel={(e) => {
          e.preventDefault();
          closeDialog();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) closeDialog();
        }}
        className="m-auto max-h-[85vh] w-[min(36rem,calc(100vw-2rem))] overflow-hidden rounded-lg border border-lynq-border bg-lynq-surface p-0 text-lynq-fg shadow-2xl backdrop:bg-black/50"
      >
        {editing !== null && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveDraft();
            }}
            noValidate
            className="flex max-h-[85vh] flex-col"
          >
            <div className="flex items-center justify-between border-b border-lynq-border px-5 py-4">
              <h3 id={f('dialog-title')} className="text-lg font-semibold">
                {isEditing ? 'Edit resource' : 'Add resource'}
              </h3>
              <button type="button" onClick={closeDialog} aria-label="Close" className={ui.icon}>
                <X aria-hidden className="size-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <div>
                <label htmlFor={f('type')} className={ui.label}>
                  Resource type <span aria-hidden>*</span>
                </label>
                <select
                  id={f('type')}
                  required
                  value={draft.type}
                  onChange={(e) => update('type', e.target.value as Draft['type'])}
                  className={ui.input}
                >
                  <option value="">Select type...</option>
                  {RESOURCE_KINDS.map((k) => (
                    <option key={k.field} value={k.field}>
                      {k.kind}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor={f('id')} className={ui.label}>
                  Resource ID <span aria-hidden>*</span>
                </label>
                <input
                  id={f('id')}
                  type="text"
                  required
                  value={draft.id}
                  onChange={(e) => update('id', e.target.value)}
                  placeholder="my-resource"
                  aria-describedby={f('id-hint')}
                  className={cn(ui.input, 'font-mono')}
                />
                <span id={f('id-hint')} className={ui.hint}>
                  Unique within the form; other resources reference it in dependIds
                </span>
              </div>

              <div>
                <label htmlFor={f('name')} className={ui.label}>
                  Name template {draft.type !== 'manifests' && <span aria-hidden>*</span>}
                </label>
                <input
                  id={f('name')}
                  type="text"
                  required={draft.type !== 'manifests'}
                  value={draft.nameTemplate}
                  onChange={(e) => update('nameTemplate', e.target.value)}
                  placeholder="{{ .uid }}-app"
                  aria-describedby={f('name-hint')}
                  className={cn(ui.input, 'font-mono')}
                />
                <span id={f('name-hint')} className={ui.hint}>
                  Go template for the resource name (63-character limit; use trunc63 if needed)
                </span>
              </div>

              <fieldset>
                <legend className={ui.label}>Dependencies</legend>
                <div className="rounded-md bg-lynq-surface-muted p-2">
                  {others.length === 0 ? (
                    <p className="p-1.5 text-xs text-lynq-muted">No other resources to depend on yet.</p>
                  ) : (
                    others.map((dep) => {
                      const blocked = cycleRisk.has(dep.id);
                      const checkboxId = f(`dep-${dep.id}`);
                      return (
                        <div key={dep.id} className="flex items-center gap-2 rounded px-1.5 py-1 hover:bg-lynq-surface">
                          <input
                            id={checkboxId}
                            type="checkbox"
                            checked={draft.dependIds.includes(dep.id)}
                            disabled={blocked}
                            onChange={(e) => toggleDep(dep.id, e.target.checked)}
                            className="size-4 accent-lynq-primary"
                          />
                          <label htmlFor={checkboxId} className={cn('text-sm', blocked && 'text-lynq-muted')}>
                            <span className="font-mono">{dep.id}</span> ({kindOf(dep.type)})
                            {blocked && <span className="ml-1 text-xs">— depends on this resource, would form a cycle</span>}
                          </label>
                        </div>
                      );
                    })
                  )}
                </div>
              </fieldset>

              <h4 className="border-t border-lynq-border pt-4 text-xs font-semibold tracking-wide text-lynq-primary uppercase">
                Policies
              </h4>

              {(
                [
                  ['creationPolicy', 'Creation policy', CREATION_POLICIES, 'When the resource is created or reapplied'],
                  ['deletionPolicy', 'Deletion policy', DELETION_POLICIES, 'What happens when the node is deleted'],
                  ['conflictPolicy', 'Conflict policy', CONFLICT_POLICIES, 'How to handle a resource owned by someone else'],
                  ['patchStrategy', 'Patch strategy', PATCH_STRATEGIES, 'How updates are applied'],
                ] as const
              ).map(([key, label, options, hint]) => (
                <div key={key}>
                  <label htmlFor={f(key)} className={ui.label}>
                    {label}
                  </label>
                  <select
                    id={f(key)}
                    value={draft[key]}
                    onChange={(e) => update(key, e.target.value as Draft[typeof key])}
                    aria-describedby={f(`${key}-hint`)}
                    className={ui.input}
                  >
                    {options.map((o) => (
                      <option key={o} value={o}>
                        {(POLICY_LABELS[key] as Record<string, string>)[o]}
                      </option>
                    ))}
                  </select>
                  <span id={f(`${key}-hint`)} className={ui.hint}>
                    {hint}
                  </span>
                </div>
              ))}

              <div className="space-y-1">
                <div className="flex items-start gap-2">
                  <input
                    id={f('wait')}
                    type="checkbox"
                    checked={draft.waitForReady}
                    onChange={(e) => update('waitForReady', e.target.checked)}
                    className="mt-0.5 size-4 accent-lynq-primary"
                  />
                  <label htmlFor={f('wait')} className="text-sm">
                    Wait for the resource to be ready before applying its dependents
                  </label>
                </div>
                <div className="flex items-start gap-2">
                  <input
                    id={f('skip')}
                    type="checkbox"
                    checked={draft.skipOnDependencyFailure}
                    onChange={(e) => update('skipOnDependencyFailure', e.target.checked)}
                    className="mt-0.5 size-4 accent-lynq-primary"
                  />
                  <label htmlFor={f('skip')} className="text-sm">
                    Skip this resource if a dependency fails
                  </label>
                </div>
              </div>

              <div>
                <label htmlFor={f('timeout')} className={ui.label}>
                  Timeout (seconds)
                </label>
                <input
                  id={f('timeout')}
                  type="number"
                  inputMode="numeric"
                  min={MIN_TIMEOUT}
                  max={MAX_TIMEOUT}
                  step={1}
                  value={Number.isNaN(draft.timeoutSeconds) ? '' : draft.timeoutSeconds}
                  onChange={(e) => update('timeoutSeconds', e.target.valueAsNumber)}
                  placeholder="300"
                  aria-describedby={f('timeout-hint')}
                  className={ui.input}
                />
                <span id={f('timeout-hint')} className={ui.hint}>
                  Max wait for readiness, measured from when Lynq applies a change (default 300, max 3600)
                </span>
              </div>
            </div>

            <div aria-live="polite" className="px-5">
              {showErrors && draftErrors.length > 0 && (
                <ul className="mb-3 list-none space-y-0.5 rounded-md border-l-4 border-status-failed bg-lynq-surface-muted px-3 py-2 text-sm text-lynq-fg">
                  {draftErrors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-lynq-border px-5 py-4">
              <button type="button" onClick={closeDialog} className={ui.button}>
                Cancel
              </button>
              <button type="submit" className={ui.primary} aria-disabled={draftErrors.length > 0}>
                {isEditing ? 'Update' : 'Add'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}
