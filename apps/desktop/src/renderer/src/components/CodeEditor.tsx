import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { html } from "@codemirror/lang-html";
import { json } from "@codemirror/lang-json";
import { xml } from "@codemirror/lang-xml";
import {
  bracketMatching,
  foldGutter,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import {
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
} from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
  placeholder as placeholderExt,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";

export type EditorLanguage = "json" | "xml" | "html" | "text";

const highlight = HighlightStyle.define([
  { tag: tags.propertyName, color: "var(--syntax-key)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--syntax-string)" },
  { tag: [tags.number, tags.integer, tags.float], color: "var(--syntax-number)" },
  { tag: [tags.bool, tags.null, tags.atom], color: "var(--syntax-keyword)" },
  { tag: [tags.keyword, tags.tagName], color: "var(--syntax-keyword)" },
  { tag: tags.attributeName, color: "var(--syntax-key)" },
  { tag: tags.comment, color: "var(--text-muted)", fontStyle: "italic" },
  { tag: tags.invalid, color: "var(--danger)" },
]);

const theme = EditorView.theme({
  "&": {
    height: "100%",
    fontSize: "13px",
    backgroundColor: "var(--bg-input)",
    color: "var(--text)",
  },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.5" },
  ".cm-content": { caretColor: "var(--text)" },
  ".cm-gutters": {
    backgroundColor: "var(--bg-elevated)",
    color: "var(--text-muted)",
    borderRight: "1px solid var(--border)",
  },
  ".cm-activeLine": { backgroundColor: "var(--hover)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent" },
  "&.cm-focused": { outline: "2px solid var(--accent)", outlineOffset: "-2px" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
    backgroundColor: "rgba(91,140,255,0.35) !important",
  },
  ".cm-searchMatch": { backgroundColor: "rgba(255,210,0,0.3)" },
  ".cm-panels": { backgroundColor: "var(--bg-elevated)", color: "var(--text)" },
  ".cm-panel input, .cm-panel button": { font: "inherit", fontSize: "12px" },
});

function languageFor(lang: EditorLanguage): Extension {
  switch (lang) {
    case "json":
      return json();
    case "xml":
      return xml();
    case "html":
      return html();
    default:
      return [];
  }
}

type Props = {
  value: string;
  onChange?: (value: string) => void;
  language?: EditorLanguage;
  readOnly?: boolean;
  label: string;
  placeholder?: string;
  /** Called once with the view, e.g. to open the search panel from outside. */
  onView?: (view: EditorView | null) => void;
  /** Extra extensions (e.g. GraphQL support); reapplied when they change. */
  extensions?: Extension;
};

/** The default keys, minus Ctrl/Cmd+Enter: that sends the request, so it must not add a line. */
const editingKeymap = defaultKeymap.filter((binding) => binding.key !== "Mod-Enter");

/** A CodeMirror 6 editor. The document is only replaced when `value` changes from outside. */
export function CodeEditor({
  value,
  onChange,
  language = "text",
  readOnly = false,
  label,
  placeholder,
  onView,
  extensions,
}: Props): JSX.Element {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const langCompartment = useRef(new Compartment());
  const extraCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          foldGutter(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          search({ top: true }),
          syntaxHighlighting(highlight),
          keymap.of([...editingKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
          theme,
          EditorView.lineWrapping,
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
          EditorView.contentAttributes.of({ "aria-label": label }),
          placeholder ? placeholderExt(placeholder) : [],
          langCompartment.current.of(languageFor(language)),
          extraCompartment.current.of(extensions ?? []),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) onChangeRef.current?.(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = v;
    onView?.(v);
    return () => {
      onView?.(null);
      v.destroy();
      view.current = null;
    };
    // The editor is created once; later prop changes are applied by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly]);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
    }
  }, [value]);

  useEffect(() => {
    view.current?.dispatch({ effects: langCompartment.current.reconfigure(languageFor(language)) });
  }, [language]);

  useEffect(() => {
    view.current?.dispatch({ effects: extraCompartment.current.reconfigure(extensions ?? []) });
  }, [extensions]);

  return <div ref={host} style={{ height: "100%", minHeight: 0 }} />;
}

export { openSearchPanel };
