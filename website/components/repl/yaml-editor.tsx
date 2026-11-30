'use client';

import CodeMirror from '@uiw/react-codemirror';
import { yaml } from '@codemirror/lang-yaml';
import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';

// Token colors from the site's tokens, so YAML stays readable in both themes.
const lynqHighlight = HighlightStyle.define([
  { tag: [t.propertyName, t.definition(t.propertyName)], color: 'var(--lynq-primary)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--lynq-kind-row)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--lynq-status-info)' },
  { tag: [t.comment, t.lineComment], color: 'var(--lynq-foreground-muted)', fontStyle: 'italic' },
  { tag: [t.punctuation, t.separator, t.brace, t.squareBracket], color: 'var(--lynq-foreground-muted)' },
]);

const extensions = [
  yaml(),
  syntaxHighlighting(lynqHighlight),
  EditorView.lineWrapping,
  EditorView.theme({
    '&': { backgroundColor: 'transparent', color: 'var(--lynq-foreground)', fontSize: '13px' },
    '.cm-content': { fontFamily: 'var(--font-jetbrains), ui-monospace, monospace', caretColor: 'var(--lynq-primary)' },
    '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--lynq-foreground-muted)', border: 'none' },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--lynq-accent)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'color-mix(in srgb, var(--lynq-primary) 25%, transparent) !important' },
  }),
];

/** A YAML editor that follows the site theme. Loaded only in the browser (see playground.tsx). */
export default function YamlEditor({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      extensions={extensions}
      theme="none"
      aria-label={label}
      basicSetup={{ foldGutter: false, highlightActiveLine: true, autocompletion: false, searchKeymap: false, syntaxHighlighting: false }}
      minHeight="420px"
    />
  );
}
