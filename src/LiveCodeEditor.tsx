import {
  history,
  historyKeymap,
  indentWithTab,
  isolateHistory,
  redoDepth,
  undoDepth,
} from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { Annotation, EditorSelection, EditorState, Transaction } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { useLayoutEffect, useRef } from "react";

export type EditorChangeKind = "typing" | "paste" | "programmatic" | "selection";

type LiveCodeEditorProps = {
  describedBy?: string;
  value: string;
  cursor: number;
  resetVersion: number;
  onBlur?: () => void;
  onChange: (value: string, cursor: number, changeKind: EditorChangeKind) => void;
  onHistoryChange?: (canUndo: boolean, canRedo: boolean) => void;
  onReady?: (view: EditorView) => void;
};

/** Marks a change that came from the workspace state, so it is not reported back as an edit. */
const fromWorkspace = Annotation.define<boolean>();

const cursorIn = (doc: string, cursor: number) =>
  EditorSelection.cursor(Math.max(0, Math.min(cursor, doc.length)));

/**
 * Applies source that arrived from another tab or from a story transfer. Only
 * the text that differs is replaced and it stays out of the undo history, so a
 * person's own cursor and Undo steps survive. Returns the resulting cursor.
 */
export const applyRemoteCode = (view: EditorView, code: string, cursor: number): number => {
  const current = view.state.doc.toString();
  if (current !== code) {
    const shortest = Math.min(current.length, code.length);
    let start = 0;
    while (start < shortest && current[start] === code[start]) start += 1;
    let end = 0;
    while (end < shortest - start && current[current.length - 1 - end] === code[code.length - 1 - end]) end += 1;
    view.dispatch({
      changes: { from: start, to: current.length - end, insert: code.slice(start, code.length - end) },
      selection: view.hasFocus ? undefined : cursorIn(code, cursor),
      annotations: [fromWorkspace.of(true), Transaction.addToHistory.of(false)],
    });
  }
  return view.state.selection.main.head;
};

const editorTheme = EditorView.theme({
  "&": { minHeight: "100%", fontSize: "13px" },
  "&.cm-focused": { outline: "2px solid var(--sb-sandbox-primary)", outlineOffset: "-2px" },
  ".cm-content": {
    caretColor: "var(--sb-sandbox-text)",
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    padding: "12px",
  },
  ".cm-scroller": { minHeight: "220px" },
});

export function LiveCodeEditor({
  describedBy,
  value,
  cursor,
  resetVersion,
  onBlur,
  onChange,
  onHistoryChange,
  onReady,
}: LiveCodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onBlurRef = useRef(onBlur);
  const onChangeRef = useRef(onChange);
  const onHistoryChangeRef = useRef(onHistoryChange);
  const resetVersionRef = useRef(resetVersion);

  onBlurRef.current = onBlur;
  onChangeRef.current = onChange;
  onHistoryChangeRef.current = onHistoryChange;

  const createState = (doc: string, selection: number) => EditorState.create({
    doc,
    selection: cursorIn(doc, selection),
    extensions: [
      javascript({ jsx: true, typescript: true }),
      history(),
      keymap.of([...historyKeymap, indentWithTab]),
      editorTheme,
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({
        "aria-label": "Composition code editor",
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
      }),
      EditorView.domEventHandlers({ blur: () => onBlurRef.current?.() }),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged && !update.selectionSet) return;
        const isPaste = update.transactions.some((transaction) => transaction.isUserEvent("input.paste"));
        const isUserInput = update.transactions.some((transaction) =>
          transaction.isUserEvent("input") || transaction.isUserEvent("delete"),
        );
        if (!update.transactions.some((transaction) => transaction.annotation(fromWorkspace))) {
          onChangeRef.current(
            update.state.doc.toString(),
            update.state.selection.main.head,
            !update.docChanged ? "selection" : isPaste ? "paste" : isUserInput ? "typing" : "programmatic",
          );
        }
        onHistoryChangeRef.current?.(undoDepth(update.state) > 0, redoDepth(update.state) > 0);
      }),
    ],
  });

  useLayoutEffect(() => {
    if (!hostRef.current || viewRef.current) return;
    const view = new EditorView({ state: createState(value, cursor), parent: hostRef.current });
    viewRef.current = view;
    onReady?.(view);
    onHistoryChangeRef.current?.(false, false);
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (resetVersionRef.current !== resetVersion) {
      resetVersionRef.current = resetVersion;
      view.setState(createState(value, cursor));
      onHistoryChangeRef.current?.(false, false);
      return;
    }
    const currentValue = view.state.doc.toString();
    if (currentValue === value) return;
    view.dispatch({
      changes: { from: 0, to: currentValue.length, insert: value },
      selection: cursorIn(value, cursor),
      annotations: [fromWorkspace.of(true), isolateHistory.of("full")],
    });
  }, [cursor, resetVersion, value]);

  return <div className="sb-live-code-sandbox__editorHost" ref={hostRef} />;
}
