/**
 * Markdown editing on CodeMirror with a sanitized preview.
 *
 * Two layouts:
 * - `split`: editor and live preview side by side, filling the parent. Used for long-lived
 *   notes.
 * - `tabs`: hackerone.com's report textarea. Write and Preview tabs over an editor that grows with
 *   its content, with a "Parsed with Markdown" note. Used by the report composer.
 */
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { EditorView, keymap } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { Tabs as RadixTabs } from "radix-ui";
import { useDeferredValue, useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { Markdown } from "./markdown";

const editorTheme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", color: "var(--ink)", fontSize: "13px" },
  ".cm-content": { fontFamily: "var(--font-mono)", padding: "12px 0", caretColor: "var(--ink)" },
  ".cm-line": { padding: "0 14px", lineHeight: "20px" },
  ".cm-cursor": { borderLeftColor: "var(--ink)" },
  "&.cm-focused": { outline: "none" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
    backgroundColor: "color-mix(in srgb, var(--accent) 30%, transparent) !important",
  },
  ".cm-activeLine": { backgroundColor: "transparent" },
  ".cm-placeholder": { color: "var(--faint)" },
  ".cm-scroller": { overflow: "auto" },
});

const markdownHighlight = HighlightStyle.define([
  { tag: tags.heading, color: "var(--ink)", fontWeight: "600" },
  { tag: tags.strong, color: "var(--ink)", fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.link, tags.url], color: "var(--link)" },
  { tag: tags.monospace, color: "var(--muted)" },
  {
    tag: [tags.processingInstruction, tags.meta, tags.labelName, tags.contentSeparator],
    color: "var(--faint)",
  },
  { tag: tags.quote, color: "var(--muted)" },
]);

const BASIC_SETUP = {
  lineNumbers: false,
  foldGutter: false,
  highlightActiveLine: false,
  highlightActiveLineGutter: false,
  autocompletion: false,
  syntaxHighlighting: false,
};

/** Props for {@link MarkdownEditor}. */
export interface MarkdownEditorProps {
  /** Accessible name of the editable area; also names the preview. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** Called on Mod+Enter, for example to open the submit review. */
  onSubmitShortcut?: () => void;
  /** `split` (default) shows editor and preview side by side; `tabs` switches between them. */
  layout?: "split" | "tabs";
  /** `id` of the editable element, so a step list can scroll to and focus it. */
  id?: string;
  /** Marks the editor invalid for assistive technology and styling. */
  invalid?: boolean;
  /** `id` of the element describing the field, such as its helper text or error. */
  describedBy?: string;
  /** Minimum editor height in `tabs` layout, as a CSS length. Defaults to `200px`. */
  minHeight?: string;
}

/**
 * A Markdown editor with a sanitized preview rendered by the same component that renders
 * reports, so the preview matches what the report page shows.
 *
 * @example
 * <MarkdownEditor layout="tabs" label="Impact" value={impact} onChange={setImpact} placeholder="" />
 */
export function MarkdownEditor({
  label,
  value,
  onChange,
  placeholder,
  onSubmitShortcut,
  layout = "split",
  id,
  invalid = false,
  describedBy,
  minHeight = "200px",
}: MarkdownEditorProps) {
  const preview = useDeferredValue(value);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const extensions = useMemo(
    () => [
      markdown(),
      syntaxHighlighting(markdownHighlight),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({
        "aria-label": label,
        "aria-multiline": "true",
        ...(id ? { id } : {}),
        ...(invalid ? { "aria-invalid": "true" } : {}),
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
      }),
      keymap.of(
        onSubmitShortcut
          ? [
              {
                key: "Mod-Enter",
                run: () => {
                  onSubmitShortcut();
                  return true;
                },
              },
            ]
          : [],
      ),
    ],
    [label, id, invalid, describedBy, onSubmitShortcut],
  );

  if (layout === "split") {
    return (
      <div className="grid min-h-0 flex-1 grid-cols-2 divide-x divide-line">
        <div className="min-h-0 overflow-hidden">
          <CodeMirror
            value={value}
            onChange={onChange}
            extensions={extensions}
            theme={editorTheme}
            placeholder={placeholder}
            height="100%"
            className="h-full"
            basicSetup={BASIC_SETUP}
          />
        </div>
        <div className="min-h-0 overflow-y-auto px-4 py-3" aria-label={`${label} preview`}>
          {preview.trim() ? (
            <Markdown source={preview} />
          ) : (
            <p className="text-faint">The sanitized preview appears here.</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <RadixTabs.Root
      value={tab}
      onValueChange={(next) => {
        setTab(next === "preview" ? "preview" : "write");
      }}
      className={cn(
        "flex flex-col overflow-hidden rounded-md border bg-surface transition-colors focus-within:border-focus",
        invalid ? "border-danger" : "border-line hover:border-line-strong",
      )}
    >
      <div className="flex items-center justify-between gap-3 border-b border-line px-3">
        <RadixTabs.List aria-label={`${label} editor`} className="flex gap-3">
          {(["write", "preview"] as const).map((pane) => (
            <RadixTabs.Trigger
              key={pane}
              value={pane}
              className="-mb-px h-8 border-b-2 border-transparent text-[13px] text-muted transition-colors hover:text-ink data-[state=active]:border-ink data-[state=active]:text-ink"
            >
              {pane === "write" ? "Write" : "Preview"}
            </RadixTabs.Trigger>
          ))}
        </RadixTabs.List>
        <span className="text-[12px] text-faint">Parsed with Markdown</span>
      </div>
      {/* NOTE: The write pane stays mounted while previewing so CodeMirror keeps its undo history. */}
      <RadixTabs.Content value="write" forceMount className="data-[state=inactive]:hidden">
        <CodeMirror
          value={value}
          onChange={onChange}
          extensions={extensions}
          theme={editorTheme}
          placeholder={placeholder}
          minHeight={minHeight}
          basicSetup={BASIC_SETUP}
        />
      </RadixTabs.Content>
      <RadixTabs.Content value="preview" className="overflow-y-auto px-4 py-3" style={{ minHeight }}>
        {preview.trim() ? <Markdown source={preview} /> : <p className="text-faint">Nothing to preview</p>}
      </RadixTabs.Content>
    </RadixTabs.Root>
  );
}
