/**
 * Playground strings, English. Every other locale implements this shape (`satisfies
 * PlaygroundMessages`), so a missing or extra key fails the type check.
 *
 * Inline markup: `code` and [text](/path). {name} placeholders are filled at runtime.
 * Never translate: commands, SQL, file names, kind names (LynqNode, ConfigMap…), field names,
 * template expressions. kubectl and mysql output is not in here — it stays as the tools print it.
 */
export const en = {
  meta: {
    title: 'Playground',
    description:
      "Run Lynq in your browser: change a customers table with SQL, edit and apply a LynqForm, and watch the LynqNodes follow — every object rendered by Lynq's own engine.",
  },
  page: {
    eyebrow: 'Playground',
    title: 'Run Lynq in your browser',
    intro:
      "A guided session on the `customer-web` example: SQL on one side of Lynq, kubectl on the other. Follow the steps or type anything — `help` lists the commands. The table and cluster are simulated; every object is rendered by Lynq's own engine compiled to WebAssembly, so what you see is what the controller would apply. For a real cluster, use the [Quick Start](/docs/quickstart); to render from a shell, [`lynq render`](/docs/reference/cli).",
    language: 'Language',
    docsNote: 'Docs are in English.',
  },
  scenario: {
    stepsLabel: 'Steps',
    stepLabel: 'Step {n}: {title}',
    doneSuffix: '(done)',
    stepOf: 'Step {n} of {total}',
    runTitle: 'Run in the terminal',
    copy: 'Copy',
    copied: 'Copied',
    back: '← Back',
    next: 'Next →',
    skip: 'Skip →',
    lastStep: 'Last step',
    complete: 'Scenario complete',
    done: 'Done.',
    completeTitle: 'That is the whole loop.',
    completeBody: 'Run the same example on a real cluster in the [Quick Start](/docs/quickstart), or keep experimenting here.',
    steps: {
      table: {
        title: 'A table drives the cluster',
        body: 'The `{table}` table has one row per customer. A LynqHub reads it, and a LynqForm says what every active row gets: here, a Deployment and a Service. Look at both sides.',
        hint: 'Run both commands. beta is inactive, so it has no LynqNode.',
      },
      activate: {
        title: 'Turn a customer on',
        body: "Activate the inactive row. On the hub's next sync, Lynq creates a LynqNode for it and applies its resources.",
        hint: 'Watch the cluster pane: beta-web appears after the sync.',
      },
      insert: {
        title: 'Add a customer',
        body: "Insert a new row. Nothing in the example was rendered for it, so the playground loads Lynq's engine and renders it the way the controller would — check the plan and image in the output.",
        hint: 'zeta-web shows up after the sync, with image nginx:1.28.',
      },
      form: {
        title: 'Change the blueprint',
        body: 'Give every customer a ConfigMap. Add this under `spec:` in `lynqform.yaml`, save, then apply it. A LynqForm change reaches every node.',
        hint: 'Save the file first (⌘S), then apply it. Each node gets a ConfigMap.',
        open: 'Open lynqform.yaml',
        addForMe: 'Add it for me',
      },
      break: {
        title: 'Break it on purpose',
        body: 'Templates fail on a missing variable. In `lynqform.yaml`, change the first `.plan` to `.tier` (there is no tier column), save and apply. That resource fails to render, anything that depends on it is skipped, and the node turns Degraded. The messages are the engine\'s own.',
        hint: 'Nodes turn Degraded, and describe shows the TemplateRenderError.',
        changeForMe: 'Make the change for me',
      },
      fix: {
        title: 'Fix it, then turn a customer off',
        body: 'Put the variable back and apply. Then deactivate a row: its LynqNode and resources are removed on the next sync.',
        hint: 'All nodes Ready again, and acme-web is gone.',
        fixForMe: 'Fix it for me',
      },
      blueprints: {
        title: 'Same rows, other infrastructure',
        body: 'Nothing about the table changes — only the LynqForm. Switch blueprints with the bar above the topology: a database per customer, a preview environment, scheduled jobs, an Argo CD Application. Each is applied with kubectl and rendered by the engine.',
        hint: 'Pick a blueprint other than Web app. Each customer gets that infrastructure instead.',
        switchForMe: 'Switch to Database per customer',
      },
    },
  },
  workspace: {
    presetsLabel: 'Same rows, other infrastructure:',
    presetCustom: 'custom',
    presets: { web: 'Web app', database: 'Database per customer', preview: 'Preview environment', jobs: 'Scheduled jobs', gitops: 'Argo CD Application' },
    topology: 'Topology',
    terminal: 'Terminal',
    guide: 'Guide',
    tour: 'Tour',
    reset: 'Reset',
    save: 'Save',
    unsaved: 'unsaved',
    applyHint: 'Saved files take effect with kubectl apply -f',
    hideGuide: 'Hide guide',
    showGuide: 'Show guide',
  },
  topology: {
    nothing: 'nothing created',
    pending: 'waiting for sync',
    alertTitle: '{n} LynqNode(s) Degraded',
    details: 'Details',
    rows: 'rows',
    inactive: 'inactive',
    toggleOn: 'Activate this row (runs UPDATE … TRUE)',
    toggleOff: 'Deactivate this row (runs UPDATE … FALSE)',
    select: 'Click a card to see what Lynq rendered · click a row to switch it',
    close: 'Close',
    skipped: 'Skipped on apply: dependency failed',
    notApplied: 'Not applied',
    ready: 'Ready',
    degraded: 'Degraded',
    deleting: 'Deleting',
  },
  tour: {
    next: 'Next',
    back: 'Back',
    done: 'Start',
    skip: 'Skip tour',
    /** First tour, when the browser prefers another language: stay in this one. */
    continueIn: 'Continue in English',
    of: 'of',
    welcome: {
      title: 'Lynq, in your browser',
      body: 'Everything runs in this tab. Dashed: JavaScript stand-ins — a MySQL table in memory that understands SELECT, INSERT, UPDATE and DELETE, and a cluster that keeps what Lynq rendered and answers kubectl get, describe and apply. Solid: Lynq’s real engine, the controller’s own Go code compiled to WebAssembly.',
    },
    guide: { title: 'Follow the guide', body: 'Short steps. ▶ runs a command for you, and each step ticks itself off when the session gets there.' },
    topology: {
      title: 'Watch the cluster',
      body: 'Rows feed the LynqHub; the LynqForm turns each active row into a LynqNode and its resources. Click a row to switch it on or off, or a card to read its YAML.',
    },
    tabs: { title: 'Edit the manifests', body: 'Open lynqform.yaml or lynqhub.yaml here. Save, then apply it from the terminal — like on a real cluster.' },
    terminal: { title: 'Type anything', body: 'SQL and kubectl work here. Type help for the list. Up and down arrows bring back earlier commands.' },
    replay: { title: 'See this again', body: 'The Tour button replays this tour at any time.' },
  },
  repl: {
    degradedNotice: '⚠ {n} LynqNode(s) Degraded after the sync. See why: kubectl describe lynqnode {name}',
    typeHelp: 'Type help for commands',
    yourSession: 'Your session',
    tryIt: 'Try it yourself',
    welcome: 'Connected to mysql ({table}) and to a cluster where LynqHub {hub} and LynqForm {form} are applied.',
    followSteps: 'Follow the steps, or type help.',
    youreIn: "You're in. Type SQL or kubectl — try `help`.",
    resetDone: 'Table, files and cluster reset to the example.',
    saved: '{file} saved. Apply it: kubectl apply -f {file}',
    notFound: '{cmd}: command not found. Type help.',
    engineFailed: "Could not load Lynq's engine: {error}",
    syncFailed: 'LynqHub {hub}: sync failed: {error}',
    catMissing: 'cat: {file}: No such file. Files: {files}',
    editMissing: 'edit: choose a file: {files}',
    renderedNote: "# {kind} {name} as Lynq rendered it. The live object also has status, an ownerReference and Lynq's apply annotations.",
    editing: 'editing {file}',
    cancel: 'Cancel',
    save: 'Save',
    noActive: 'No active rows, so nothing is running.',
    rowsWithout: 'Rows without a LynqNode: {n}',
    loadingEngine: "loading Lynq's engine",
    hubSync: 'LynqHub sync',
    syncFailedShort: 'sync failed: {error}',
    degraded: 'Degraded',
    yourForm: 'your LynqForm',
    simulated: "Simulated table and cluster; every object is rendered by Lynq's engine. A real hub syncs every {interval}.",
    runForReal: 'Run it for real →',
    placeholderFull: 'Type a command, or help',
    inputLabel: 'Terminal input: SQL, kubectl or a file command',
    outputLabel: 'Terminal output',
    clusterLabel: 'Cluster',
    help: {
      sql: 'SQL against the customers table:',
      kubectl: 'kubectl:',
      files: 'Files: ls, cat lynqform.yaml, edit lynqform.yaml (also lynqhub.yaml)',
      also: 'Also: clear, reset, help.',
    },
  },
};

/** The shape every locale implements (strings only, so it can cross the server/client boundary). */
type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
export type PlaygroundMessages = Widen<typeof en>;
export type ReplMessages = PlaygroundMessages['repl'];
