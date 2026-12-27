import { isolateHistory, undo } from "@codemirror/commands";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { LiveContext, LiveError, LivePreview, LiveProvider } from "react-live";
import * as React from "react";
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { LiveCodeEditor, applyRemoteCode, type EditorChangeKind } from "./LiveCodeEditor.js";
import { SandboxRegistry, type RegistryTab } from "./SandboxRegistry.js";
import {
  DEFAULT_CHECKPOINT_INTERVAL,
  DEFAULT_CODE,
  DEFAULT_HISTORY_LIMIT,
  addRequiredPropsToSnippet,
  addCheckpoint,
  createDefaultStorage,
  createPropAssignment,
  getBrowserStorage,
  getLiveCodeSandboxFlushEvent,
  getPreviewCode,
  getPropInsertionOffset,
  insertSnippet,
  insertSnippetSafely,
  normalizeCheckpointInterval,
  normalizeHistoryLimit,
  parseSandboxStoragePayload,
  readSandboxStorage,
  validateJsx,
  writeSandboxStorage,
} from "./editorState.js";
import { findPropTarget, getJsxTagAtCursor, getJsxTags, hasCodeShownAsText } from "./jsxTags.js";
import type {
  LiveCodeCheckpoint,
  LiveCodeRegistryItem,
  LiveCodeRegistryProp,
  LiveCodeSandboxProviderProps,
  LiveCodeSandboxStorage,
  LiveCodeScope,
} from "./types.js";
import { getLiveCodeSandboxSyncEvent } from "./events.js";
import { validateLiveCodeRegistry } from "./registryValidation.js";
import { SandboxButton, SandboxChip, SandboxDialog, SandboxField, SandboxNotification, SandboxSurface, SandboxTabs } from "./ui.js";
import "./styles.css";

type Notice = {
  actionLabel?: string;
  /** True for a problem with the draft that was run. It stops applying once the draft changes. */
  aboutDraft?: boolean;
  /** A new id renders a new alert, so the same failure is announced again. */
  id?: number;
  message: string;
  onAction?: () => void;
  tone: "status" | "warning";
};

const CODE_AS_TEXT_HINT = "some code appears as text. Only JSX runs here, so remove imports, declarations, and semicolons.";

type PendingRun = {
  code: string;
  id: number;
  previewCode: string;
};

const PERSISTENCE_DELAY_MS = 150;
const UNREADABLE_STORAGE_MESSAGE =
  "Saved sandbox data could not be read and was left unchanged. New edits are not saved. Choose Reset to replace it.";
const UNAVAILABLE_STORAGE_MESSAGE = "Sandbox storage is unavailable; changes will not persist.";

/** Keeps the previous scope while its members are the same, so an inline object does not remount the preview. */
function useStableScope(scope: LiveCodeScope): LiveCodeScope {
  const stableRef = useRef(scope);
  const previous = stableRef.current;
  const keys = Object.keys(scope);
  const unchanged = previous === scope || (
    keys.length === Object.keys(previous).length &&
    keys.every((key) => Object.prototype.hasOwnProperty.call(previous, key) && Object.is(previous[key], scope[key]))
  );
  if (!unchanged) stableRef.current = scope;
  return stableRef.current;
}


function RuntimeErrorReporter({ onError }: { onError: (message: string) => void }) {
  const { error } = useContext(LiveContext);
  const lastErrorRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!error) {
      lastErrorRef.current = undefined;
      return;
    }
    if (error === lastErrorRef.current) return;
    lastErrorRef.current = error;
    onError(error);
  }, [error, onError]);
  return null;
}

function RunResultReporter({
  pendingRun,
  onError,
  onSuccess,
}: {
  pendingRun: PendingRun | null;
  onError: (run: PendingRun, message: string) => void;
  onSuccess: (run: PendingRun) => void;
}) {
  const { error, newCode } = useContext(LiveContext);
  const handledRunRef = useRef<number | null>(null);

  useEffect(() => {
    if (!pendingRun || handledRunRef.current === pendingRun.id) return undefined;
    if (error) {
      handledRunRef.current = pendingRun.id;
      onError(pendingRun, error);
      return undefined;
    }
    if (newCode !== pendingRun.previewCode) return undefined;

    const timeout = window.setTimeout(() => {
      handledRunRef.current = pendingRun.id;
      onSuccess(pendingRun);
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [error, newCode, onError, onSuccess, pendingRun]);

  return null;
}

const formatCheckpointLabel = (checkpoint: LiveCodeCheckpoint) =>
  `${checkpoint.label} · ${new Date(checkpoint.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;

export function LiveCodeSandboxProvider({
  children,
  channel,
  scope: providedScope,
  registry,
  storageKey,
  initialCode = DEFAULT_CODE,
  checkpointInterval = DEFAULT_CHECKPOINT_INTERVAL,
  historyLimit = DEFAULT_HISTORY_LIMIT,
  managed = false,
  forceRegistryPinned = false,
  hideFullscreenAction = false,
  hideWorkspaceOrientationAction = false,
  onWorkspaceOrientationChange,
  toolbarActions,
  ui,
  workspaceOrientation = "horizontal",
}: LiveCodeSandboxProviderProps) {
  const scope = useStableScope(providedScope);
  const registryIssues = useMemo(() => validateLiveCodeRegistry(registry, scope), [registry, scope]);
  const invalidRegistryIndexes = useMemo(
    () => new Set(registryIssues.map((issue) => issue.itemIndex)),
    [registryIssues],
  );
  const validatedRegistry = useMemo(
    () => registry.filter((_, index) => !invalidRegistryIndexes.has(index)),
    [invalidRegistryIndexes, registry],
  );
  const [initialStorageResult] = useState(() =>
    readSandboxStorage(storageKey, initialCode, checkpointInterval, historyLimit));
  const [state, setState] = useState<LiveCodeSandboxStorage>(initialStorageResult.state);
  const [filter, setFilter] = useState("");
  const [activeCategory, setActiveCategory] = useState("");
  const [activeRegistryTab, setActiveRegistryTab] = useState<RegistryTab>("components");
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState(managed ? "code" : "components");
  const [registryOpen, setRegistryOpen] = useState(!managed || !state.code.trim());
  const [registryPinned, setRegistryPinned] = useState(false);
  const effectiveRegistryPinned = forceRegistryPinned || registryPinned;
  const [selectedItem, setSelectedItem] = useState<LiveCodeRegistryItem | null>(null);
  const [activeCheckpointId, setActiveCheckpointId] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(() => {
    if (typeof window === "undefined") return null;
    if (initialStorageResult.outcome === "invalid") {
      return { message: UNREADABLE_STORAGE_MESSAGE, tone: "warning" };
    }
    if (initialStorageResult.outcome === "unavailable") {
      return { message: UNAVAILABLE_STORAGE_MESSAGE, tone: "warning" };
    }
    return null;
  });
  const [resetOpen, setResetOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftInterval, setDraftInterval] = useState(state.checkpointInterval);
  const [draftLimit, setDraftLimit] = useState(state.historyLimit);
  const [resetVersion, setResetVersion] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pendingRun, setPendingRun] = useState<PendingRun | null>(null);
  const [previewVersion, setPreviewVersion] = useState(0);
  const surfaceRef = useRef<HTMLElement | null>(null);
  const editorViewRef = useRef<EditorView | null>(null);
  const stateRef = useRef(state);
  const typingDirtyRef = useRef(false);
  const pendingInsertionRef = useRef(false);
  const checkpointListRef = useRef<HTMLDivElement | null>(null);
  const resetTriggerRef = useRef<HTMLButtonElement | null>(null);
  const settingsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const typingCheckpointTimeoutRef = useRef<number | undefined>(undefined);
  const runButtonRef = useRef<HTMLButtonElement | null>(null);
  const runIdRef = useRef(0);
  const focusFrameRef = useRef(0);
  // The state object that storage already holds. A tab saves only its own changes.
  const savedStateRef = useRef<LiveCodeSandboxStorage | null>(
    initialStorageResult.outcome === "loaded" ? initialStorageResult.state : null,
  );
  // Data this version cannot read is never overwritten without an explicit Reset.
  const unreadableStorageRef = useRef(initialStorageResult.outcome === "invalid");
  const activeStorageKeyRef = useRef(storageKey);
  const workspaceTabsId = useId();
  const editorHintId = useId();
  stateRef.current = state;

  useEffect(() => {
    return () => {
      window.clearTimeout(typingCheckpointTimeoutRef.current);
      window.cancelAnimationFrame(focusFrameRef.current);
    };
  }, []);

  useEffect(() => {
    if (!registryIssues.length) return;
    const hiddenCount = invalidRegistryIndexes.size;
    setNotice({
      message: `Sandbox registry hid ${hiddenCount} invalid component ${hiddenCount === 1 ? "entry" : "entries"}.`,
      tone: "warning",
    });
  }, [invalidRegistryIndexes, registryIssues]);

  useEffect(() => {
    if (activeStorageKeyRef.current === storageKey) return;
    activeStorageKeyRef.current = storageKey;
    const result = readSandboxStorage(storageKey, initialCode, checkpointInterval, historyLimit);
    savedStateRef.current = result.outcome === "loaded" ? result.state : null;
    unreadableStorageRef.current = result.outcome === "invalid";
    window.clearTimeout(typingCheckpointTimeoutRef.current);
    setPendingRun(null);
    setState(result.state);
    setResetVersion((value) => value + 1);
    setActiveCheckpointId(null);
    typingDirtyRef.current = false;
    pendingInsertionRef.current = false;
    if (result.outcome === "invalid") {
      setNotice({ message: UNREADABLE_STORAGE_MESSAGE, tone: "warning" });
    } else if (result.outcome === "unavailable") {
      setNotice({ message: UNAVAILABLE_STORAGE_MESSAGE, tone: "warning" });
    } else {
      setNotice(null);
    }
  }, [checkpointInterval, historyLimit, initialCode, storageKey]);

  const saveState = useCallback(() => {
    const current = stateRef.current;
    if (unreadableStorageRef.current || savedStateRef.current === current) return null;
    const result = writeSandboxStorage(storageKey, current);
    if (result.ok) savedStateRef.current = current;
    return result;
  }, [storageKey]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (activeStorageKeyRef.current !== storageKey) return;
      const result = saveState();
      if (result && !result.ok) {
        setNotice({
          message: result.reason === "quota"
            ? "Sandbox storage is full; recent changes were not persisted."
            : "Sandbox storage is unavailable; recent changes were not persisted.",
          tone: "warning",
        });
      }
    }, PERSISTENCE_DELAY_MS);
    return () => window.clearTimeout(timeout);
  }, [saveState, state, storageKey]);

  useEffect(() => {
    const flushEvent = getLiveCodeSandboxFlushEvent(storageKey);
    const onFlush = (event: Event) => {
      if (saveState()?.ok === false) event.preventDefault();
    };
    window.addEventListener("pagehide", saveState);
    window.addEventListener(flushEvent, onFlush);
    return () => {
      window.removeEventListener("pagehide", saveState);
      window.removeEventListener(flushEvent, onFlush);
      saveState();
    };
  }, [saveState, storageKey]);

  useEffect(() => {
    const applyRemoteState = (remote: LiveCodeSandboxStorage, alreadySaved: boolean) => {
      const view = editorViewRef.current;
      const codeChanged = remote.code !== stateRef.current.code;
      const next = view ? { ...remote, cursor: applyRemoteCode(view, remote.code, remote.cursor) } : remote;
      // The page can close before the next render, so the latest state is recorded now.
      stateRef.current = next;
      if (alreadySaved) savedStateRef.current = next;
      setState(next);
      if (!codeChanged) return;
      setActiveCheckpointId(null);
      typingDirtyRef.current = false;
      pendingInsertionRef.current = false;
    };
    const parse = (payload: unknown) => parseSandboxStoragePayload(payload, checkpointInterval, historyLimit);
    const onStorage = (event: StorageEvent) => {
      // sessionStorage sends the same event.
      if (event.storageArea && event.storageArea !== getBrowserStorage()) return;
      // A null key means the whole store was cleared.
      if (event.key !== null && event.key !== storageKey) return;
      if (event.newValue === null) {
        const next = createDefaultStorage(initialCode, checkpointInterval, historyLimit);
        unreadableStorageRef.current = false;
        stateRef.current = next;
        savedStateRef.current = next;
        setPendingRun(null);
        setState(next);
        setResetVersion((value) => value + 1);
        setActiveCheckpointId(null);
        typingDirtyRef.current = false;
        pendingInsertionRef.current = false;
        return;
      }
      const next = parse(event.newValue);
      unreadableStorageRef.current = !next;
      if (next) applyRemoteState(next, true);
      else setNotice({ message: UNREADABLE_STORAGE_MESSAGE, tone: "warning" });
    };
    const onMessage = (payload: unknown) => {
      const next = parse(payload);
      if (next) applyRemoteState(next, false);
      else setNotice({ message: "Ignored invalid synchronized sandbox state.", tone: "warning" });
    };
    const onCustom = (event: Event) => onMessage((event as CustomEvent<unknown>).detail);
    window.addEventListener("storage", onStorage);
    window.addEventListener(`live-code-sandbox:${storageKey}`, onCustom);
    const channelEvent = getLiveCodeSandboxSyncEvent(storageKey);
    channel?.on?.(channelEvent, onMessage);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(`live-code-sandbox:${storageKey}`, onCustom);
      channel?.off?.(channelEvent, onMessage);
    };
  }, [channel, checkpointInterval, historyLimit, initialCode, storageKey]);

  useEffect(() => {
    // Notices with an action wait for the person, who may need time to reach it.
    if (!notice || notice.tone === "warning" || notice.onAction) return;
    const timeout = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    const newest = checkpointListRef.current?.lastElementChild;
    if (newest && "scrollIntoView" in newest) {
      newest.scrollIntoView({ block: "nearest", inline: "end" });
    }
  }, [state.checkpoints.length]);

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(document.fullscreenElement === surfaceRef.current);
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => document.removeEventListener("fullscreenchange", updateFullscreen);
  }, []);

  useEffect(() => {
    if (!managed || !registryOpen || effectiveRegistryPinned) return undefined;

    let suppressOutsideClick = false;
    let releaseSuppression: number | undefined;

    const trackResizeStart = (event: PointerEvent) => {
      const target = event.target;
      suppressOutsideClick = target instanceof Element && Boolean(target.closest('[role="separator"]'));
    };
    const trackResizeEnd = () => {
      releaseSuppression = window.setTimeout(() => {
        suppressOutsideClick = false;
      }, 500);
    };

    const closeRegistryOnOutsideClick = (event: MouseEvent) => {
      if (suppressOutsideClick) {
        suppressOutsideClick = false;
        return;
      }
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest(".sb-live-code-sandbox__registry") ||
        target.closest(".sb-live-code-sandbox__registryToggle") ||
        target.closest('[role="separator"]')
      ) return;
      setRegistryOpen(false);
    };

    document.addEventListener("pointerdown", trackResizeStart, true);
    document.addEventListener("pointerup", trackResizeEnd, true);
    document.addEventListener("click", closeRegistryOnOutsideClick, true);
    return () => {
      window.clearTimeout(releaseSuppression);
      document.removeEventListener("pointerdown", trackResizeStart, true);
      document.removeEventListener("pointerup", trackResizeEnd, true);
      document.removeEventListener("click", closeRegistryOnOutsideClick, true);
    };
  }, [effectiveRegistryPinned, managed, registryOpen]);

  const diagnostics = validateJsx(state.code);
  const liveScope = useMemo(() => ({ React, ...scope }), [scope]);
  const jsxTags = useMemo(() => getJsxTags(state.code), [state.code]);
  const cursorTagName = getJsxTagAtCursor(jsxTags, state.cursor)?.name;
  // Props follow the component under the cursor, which also keeps them available after a reload.
  const propsItem = validatedRegistry.find((item) =>
    item.name === cursorTagName && item.sandboxVisible !== false && !item.disabledReason) ?? selectedItem;
  const usedPropNames = propsItem
    ? findPropTarget(jsxTags, state.cursor, propsItem.name)?.attributeNames ?? []
    : [];

  const setCodeState = useCallback((current: LiveCodeSandboxStorage, code: string, cursor: number) => ({
    ...current,
    code,
    cursor,
  }), []);

  const updateCode = useCallback((code: string, cursor: number, changeKind: EditorChangeKind) => {
    if (changeKind === "selection") {
      setState((current) => ({ ...current, cursor }));
      return;
    }
    setActiveCheckpointId(null);
    setNotice((current) => current?.aboutDraft ? null : current);
    if (changeKind === "typing") typingDirtyRef.current = true;
    if (changeKind === "paste") typingDirtyRef.current = false;
    const isInsertion = changeKind === "programmatic" && pendingInsertionRef.current;
    if (isInsertion) pendingInsertionRef.current = false;
    setState((current) => {
      const next = setCodeState(current, code, cursor);
      if (changeKind === "paste") {
        return {
          ...next,
          insertionActionCount: 0,
          checkpoints: addCheckpoint(current.checkpoints, { label: "Pasted", code, cursor }, current.historyLimit),
        };
      }
      if (isInsertion) {
        const count = current.insertionActionCount + 1;
        const reached = current.checkpointInterval > 0 && count >= current.checkpointInterval;
        return {
          ...next,
          insertionActionCount: reached ? 0 : count,
          checkpoints: reached
            ? addCheckpoint(current.checkpoints, { label: `${current.checkpointInterval} insertions`, code, cursor }, current.historyLimit)
            : current.checkpoints,
        };
      }
      return next;
    });
  }, [setCodeState]);

  const finishTyping = useCallback(() => {
    if (!typingDirtyRef.current) return;
    typingDirtyRef.current = false;
    window.clearTimeout(typingCheckpointTimeoutRef.current);
    typingCheckpointTimeoutRef.current = window.setTimeout(() => {
      setState((current) => ({
        ...current,
        checkpoints: addCheckpoint(current.checkpoints, { label: "Edited", code: current.code, cursor: current.cursor }, current.historyLimit),
      }));
    }, 0);
  }, []);

  // Only the latest request may move focus.
  const scheduleFocus = useCallback((moveFocus: () => void) => {
    window.cancelAnimationFrame(focusFrameRef.current);
    focusFrameRef.current = window.requestAnimationFrame(moveFocus);
  }, []);

  /** Moves focus after a control removed itself, unless focus already went somewhere useful. */
  const recoverFocus = useCallback((getTarget: () => HTMLElement | null | undefined) => {
    scheduleFocus(() => {
      if (!document.activeElement || document.activeElement === document.body) getTarget()?.focus();
    });
  }, [scheduleFocus]);

  const focusEditor = useCallback(() => {
    // The narrow layout shows one pane at a time, so the editor may only appear with the next render.
    setActiveWorkspaceTab("code");
    scheduleFocus(() => {
      const view = editorViewRef.current;
      if (!view) return;
      view.focus();
      // A short window keeps the scroll position of the component list, which can hide the inserted line.
      view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { yMargin: 48 }) });
    });
  }, [scheduleFocus]);

  const insertText = useCallback((text: string, offset: number) => {
    const current = stateRef.current;
    const view = editorViewRef.current;
    const inserted = insertSnippet(current.code, text, { from: offset });
    pendingInsertionRef.current = true;
    if (view) {
      view.dispatch({ changes: { from: offset, insert: text }, selection: EditorSelection.cursor(inserted.cursor), annotations: isolateHistory.of("full") });
      focusEditor();
    } else {
      updateCode(inserted.code, inserted.cursor, "programmatic");
    }
  }, [focusEditor, updateCode]);

  const insertRegistryExample = useCallback((item: LiveCodeRegistryItem) => {
    if (item.disabledReason) {
      setNotice({ message: `${item.name}: ${item.disabledReason}`, tone: "warning" });
      return;
    }
    const example = item.examples[0]?.code;
    if (!example) {
      setNotice({ message: `${item.name}: no insertable example is registered.`, tone: "warning" });
      return;
    }
    const snippet = addRequiredPropsToSnippet(example, item.props);
    const current = stateRef.current;
    const view = editorViewRef.current;
    const insertion = insertSnippetSafely(
      current.code,
      snippet,
      view?.state.selection.main.head ?? current.cursor,
      item.props?.some((prop) => prop.name !== "children") ? getPropInsertionOffset(snippet) : snippet.length,
    );
    if (!insertion) {
      setNotice({ message: `${item.name} was not inserted because no safe render position is available.`, tone: "warning" });
      return;
    }
    setSelectedItem(item);
    setActiveRegistryTab("props");
    pendingInsertionRef.current = true;
    if (view) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: insertion.code },
        selection: EditorSelection.cursor(insertion.cursor),
        annotations: isolateHistory.of("full"),
      });
      focusEditor();
    } else {
      updateCode(insertion.code, insertion.cursor, "programmatic");
    }
  }, [focusEditor, updateCode]);

  const insertProp = useCallback((prop: LiveCodeRegistryProp) => {
    const assignment = createPropAssignment(prop);
    if (!assignment || !propsItem) return;
    const current = stateRef.current;
    const target = findPropTarget(getJsxTags(current.code), current.cursor, propsItem.name);
    if (!target) {
      setNotice({
        message: `${prop.name} was not added because the code has no complete ${propsItem.name} tag.`,
        tone: "warning",
      });
      return;
    }
    insertText(assignment, target.insertionOffset);
  }, [insertText, propsItem]);

  const confirmReset = useCallback(() => {
    unreadableStorageRef.current = false;
    setPendingRun(null);
    setState((current) => createDefaultStorage(initialCode, current.checkpointInterval, current.historyLimit));
    typingDirtyRef.current = false;
    pendingInsertionRef.current = false;
    setSelectedItem(null);
    setActiveRegistryTab("components");
    setActiveWorkspaceTab("components");
    setRegistryOpen(managed);
    setActiveCategory("");
    setFilter("");
    setActiveCheckpointId(null);
    setCanUndo(false);
    setNotice(null);
    setResetOpen(false);
    setResetVersion((value) => value + 1);
  }, [initialCode, managed]);

  const requestReset = useCallback(() => {
    const current = stateRef.current;
    if (current.code || current.checkpoints.length || canUndo || unreadableStorageRef.current) setResetOpen(true);
    else confirmReset();
  }, [canUndo, confirmReset]);

  const restoreCheckpoint = useCallback((checkpoint: LiveCodeCheckpoint) => {
    setState((current) => ({ ...setCodeState(current, checkpoint.code, checkpoint.cursor), insertionActionCount: 0 }));
    setActiveCheckpointId(checkpoint.id);
    setNotice({ message: `Restored ${checkpoint.label}. Press Run to update the preview.`, tone: "status" });
    focusEditor();
  }, [focusEditor, setCodeState]);

  const focusCheckpoint = useCallback((index: number) => {
    recoverFocus(() => {
      const chips = checkpointListRef.current?.children;
      const chip = chips?.[Math.min(index, chips.length - 1)];
      return chip?.querySelector<HTMLElement>("button") ?? runButtonRef.current;
    });
  }, [recoverFocus]);

  const dismissNotice = useCallback(() => {
    setNotice(null);
    recoverFocus(() => runButtonRef.current);
  }, [recoverFocus]);

  const deleteCheckpoint = useCallback((checkpoint: LiveCodeCheckpoint) => {
    const index = stateRef.current.checkpoints.findIndex((item) => item.id === checkpoint.id);
    setState((current) => ({ ...current, checkpoints: current.checkpoints.filter((item) => item.id !== checkpoint.id) }));
    if (activeCheckpointId === checkpoint.id) setActiveCheckpointId(null);
    focusCheckpoint(index);
    setNotice({
      actionLabel: "Undo",
      message: "Checkpoint deleted.",
      tone: "status",
      onAction: () => {
        setState((current) => {
          const checkpoints = [...current.checkpoints];
          checkpoints.splice(Math.min(index, checkpoints.length), 0, checkpoint);
          return { ...current, checkpoints: checkpoints.slice(-current.historyLimit) };
        });
        setNotice(null);
        focusCheckpoint(index);
      },
    });
  }, [activeCheckpointId, focusCheckpoint]);

  const saveSettings = useCallback(() => {
    const interval = normalizeCheckpointInterval(draftInterval);
    const limit = normalizeHistoryLimit(draftLimit);
    setState((current) => ({
      ...current,
      checkpointInterval: interval,
      historyLimit: limit,
      insertionActionCount: 0,
      checkpoints: current.checkpoints.slice(-limit),
    }));
    setDraftInterval(interval);
    setDraftLimit(limit);
    setSettingsOpen(false);
  }, [draftInterval, draftLimit]);

  const undoEditor = useCallback(() => {
    const view = editorViewRef.current;
    if (view && undo(view)) {
      setState((current) => ({ ...current, insertionActionCount: 0 }));
      setActiveCheckpointId(null);
      view.focus();
    }
  }, []);

  const runCode = useCallback(() => {
    const current = stateRef.current;
    const diagnostic = validateJsx(current.code);
    if (diagnostic) {
      setNotice({ aboutDraft: true, id: ++runIdRef.current, message: `Preview was not run: ${diagnostic}`, tone: "warning" });
      return;
    }
    setNotice(null);
    // A new preview starts without the previous one's error, so a run is judged only by its own result.
    setPreviewVersion((version) => version + 1);
    setPendingRun({
      code: current.code,
      id: ++runIdRef.current,
      previewCode: getPreviewCode(current.code),
    });
  }, []);

  const completeRun = useCallback((run: PendingRun) => {
    setState((current) => ({ ...current, lastSuccessfulCode: run.code }));
    setPendingRun((current) => current?.id === run.id ? null : current);
    setNotice(hasCodeShownAsText(run.code)
      ? { aboutDraft: true, id: run.id, message: `Preview updated, but ${CODE_AS_TEXT_HINT}`, tone: "warning" }
      : { message: run.code.trim() ? "Preview updated." : "Preview cleared.", tone: "status" });
    setActiveWorkspaceTab("preview");
  }, []);

  const failRun = useCallback((run: PendingRun, message: string) => {
    setPendingRun((current) => current?.id === run.id ? null : current);
    setNotice({ aboutDraft: true, message: `Preview was not updated: ${message}${hasCodeShownAsText(run.code) ? `. Also, ${CODE_AS_TEXT_HINT}` : ""}`, tone: "warning" });
  }, []);

  const copy = useCallback(async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(stateRef.current.code);
      setNotice({ message: "Composition copied.", tone: "status" });
    } catch {
      setNotice({
        message: "Copy failed. Select the code in the editor and copy it manually.",
        tone: "warning",
      });
    }
  }, []);

  const openSettings = useCallback(() => {
    setDraftInterval(stateRef.current.checkpointInterval);
    setDraftLimit(stateRef.current.historyLimit);
    setSettingsOpen(true);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement === surfaceRef.current) {
        if (!document.exitFullscreen) throw new Error("Fullscreen API unavailable");
        await document.exitFullscreen();
      } else {
        if (!surfaceRef.current?.requestFullscreen) throw new Error("Fullscreen API unavailable");
        await surfaceRef.current.requestFullscreen();
      }
    } catch {
      setNotice({
        message: "Fullscreen failed. Check browser permissions and try again.",
        tone: "warning",
      });
    }
  }, []);

  const rootClassName = [
    "sb-live-code-sandbox",
    isFullscreen ? "sb-live-code-sandbox--fullscreen" : "",
    managed ? "sb-live-code-sandbox--managed" : "",
    ui?.rootClassName,
  ].filter(Boolean).join(" ");
  return (
    <>
      {children}
      <div className={`sb-live-code-sandbox__backdrop${managed ? " sb-live-code-sandbox__backdrop--managed" : ""}`}>
      <SandboxSurface ariaLabel="Live code sandbox" className={rootClassName} fullscreen={isFullscreen} surfaceRef={surfaceRef} ui={ui}>
        <div className="sb-live-code-sandbox__toolbar">
          <strong>Live Sandbox</strong>
          <div className="sb-live-code-sandbox__actions">
            {managed ? <SandboxButton ariaLabel={registryOpen ? "Close components" : "Open components"} className="sb-live-code-sandbox__registryToggle" icon="components" onClick={() => setRegistryOpen((open) => !open)} ui={ui}>Components</SandboxButton> : null}
            <SandboxButton ariaLabel="Run code" buttonRef={runButtonRef} onClick={runCode} ui={ui}>{pendingRun ? "Running…" : "Run"}</SandboxButton>
            <SandboxButton ariaLabel="Undo" disabled={!canUndo} icon="undo" onClick={undoEditor} ui={ui}>Undo</SandboxButton>
            <SandboxButton ariaLabel="Copy code" icon="copy" onClick={copy} ui={ui}>Copy</SandboxButton>
            {managed && !hideWorkspaceOrientationAction && onWorkspaceOrientationChange ? <SandboxButton ariaLabel={`Use ${workspaceOrientation === "horizontal" ? "vertical" : "horizontal"} Code and Canvas layout`} icon={workspaceOrientation === "horizontal" ? "layout-vertical" : "layout-horizontal"} onClick={() => onWorkspaceOrientationChange(workspaceOrientation === "horizontal" ? "vertical" : "horizontal")} ui={ui}>Layout</SandboxButton> : null}
            {!hideFullscreenAction ? <SandboxButton ariaLabel={isFullscreen ? "Exit fullscreen" : "Fullscreen"} icon={isFullscreen ? "exit-fullscreen" : "fullscreen"} onClick={toggleFullscreen} ui={ui}>{isFullscreen ? "Exit fullscreen" : "Fullscreen"}</SandboxButton> : null}
            <span aria-orientation="vertical" className="sb-live-code-sandbox__actionDivider" role="separator" />
            <SandboxButton ariaLabel="Reset" buttonRef={resetTriggerRef} icon="reset" onClick={requestReset} tone="danger" ui={ui}>Reset</SandboxButton>
            <SandboxButton ariaLabel="History settings" buttonRef={settingsTriggerRef} icon="settings" onClick={openSettings} ui={ui}>Settings</SandboxButton>
            {toolbarActions}
          </div>
        </div>
        <div className="sb-live-code-sandbox__checkpoints" aria-label="Rollback checkpoints" role="group">
          <strong>History</strong>
          <span className="sb-live-code-sandbox__checkpointProgress">
            {state.checkpointInterval === 0 ? "Insert checkpoints off" : `${state.insertionActionCount}/${state.checkpointInterval}`}
          </span>
          <div ref={checkpointListRef}>
            {state.checkpoints.map((checkpoint) => (
              <SandboxChip
                ariaLabel={`Restore ${formatCheckpointLabel(checkpoint)}`}
                className="sb-live-code-sandbox__historyChip"
                deleteLabel={`Delete ${formatCheckpointLabel(checkpoint)} checkpoint`}
                key={checkpoint.id}
                label={formatCheckpointLabel(checkpoint)}
                onClick={() => restoreCheckpoint(checkpoint)}
                onDelete={() => deleteCheckpoint(checkpoint)}
                pressed={activeCheckpointId === checkpoint.id}
                title={new Date(checkpoint.createdAt).toLocaleString()}
                ui={ui}
              />
            ))}
          </div>
        </div>
        <SandboxTabs
          ariaLabel="Mobile sandbox views"
          className="sb-live-code-sandbox__workspaceTabs"
          onChange={(value) => {
            setActiveWorkspaceTab(value);
            if (managed && value === "components") setRegistryOpen(true);
          }}
          tabs={[
            { id: `${workspaceTabsId}-components-tab`, label: "Components", panelId: `${workspaceTabsId}-components-panel`, value: "components" },
            { id: `${workspaceTabsId}-code-tab`, label: "Code", panelId: `${workspaceTabsId}-code-panel`, value: "code" },
            { id: `${workspaceTabsId}-preview-tab`, label: "Preview", panelId: `${workspaceTabsId}-preview-panel`, value: "preview" },
          ]}
          ui={ui}
          value={activeWorkspaceTab}
        />
        <div className="sb-live-code-sandbox__body" data-mobile-view={activeWorkspaceTab} data-registry-open={registryOpen || undefined} data-registry-pinned={effectiveRegistryPinned || undefined}>
          {(ui?.renderWorkspace ?? (({ editor, preview, registry: registryPanel }) => <>{registryPanel}{editor}{preview}</>))({
            managed,
            orientation: workspaceOrientation,
            registry: <SandboxRegistry
            activeCategory={activeCategory}
            activeTab={activeRegistryTab}
            filter={filter}
            onCategoryChange={setActiveCategory}
            onFilterChange={setFilter}
            onInsert={insertRegistryExample}
            onInsertProp={insertProp}
            onClose={managed ? () => { setRegistryOpen(false); setRegistryPinned(false); } : undefined}
            onPinnedChange={managed ? (pinned) => { setRegistryPinned(pinned); setRegistryOpen(true); } : undefined}
            pinned={registryPinned}
            onTabChange={setActiveRegistryTab}
            registry={validatedRegistry}
            selectedItem={propsItem}
            workspacePanelId={`${workspaceTabsId}-components-panel`}
            ui={ui}
            usedPropNames={usedPropNames}
          />,
            editor: <div aria-label="Composition code" className="sb-live-code-sandbox__editorPane" id={`${workspaceTabsId}-code-panel`} role="tabpanel">
            <LiveCodeEditor
              describedBy={editorHintId}
              cursor={state.cursor}
              onBlur={finishTyping}
              onChange={updateCode}
              onHistoryChange={(undoAvailable) => setCanUndo(undoAvailable)}
              onReady={(view) => { editorViewRef.current = view; }}
              resetVersion={resetVersion}
              value={state.code}
            />
            {!state.code ? (
              <button className="sb-live-code-sandbox__editorEmpty" onClick={() => {
                editorViewRef.current?.focus();
                if (managed && !state.code.trim()) setRegistryOpen(true);
              }} type="button">
                <strong>Start composing</strong>
                <span>Choose a component from the sidebar, paste JS/JSX code, or add an example from Storybook.</span>
                <small>Place the cursor where you want the next component to appear.</small>
              </button>
            ) : null}
            <p className="sb-live-code-sandbox__editorHint" id={editorHintId}>Press Escape, then Tab, to leave the editor.</p>
          </div>,
            preview: <div aria-label="Composition preview" className="sb-live-code-sandbox__preview" id={`${workspaceTabsId}-preview-panel`} onClick={() => {
              if (managed && !state.code.trim()) setRegistryOpen(true);
            }} role="tabpanel">
            <LiveProvider key={previewVersion} code={pendingRun?.previewCode ?? getPreviewCode(state.lastSuccessfulCode)} scope={liveScope} noInline={false}>
              <RuntimeErrorReporter onError={(message) => {
                if (pendingRun) return;
                // After a failed Run the older preview returns. If it fails too, the draft's own error matters more.
                setNotice((current) => current?.aboutDraft
                  ? current
                  : { message: `Preview could not render: ${message}`, tone: "warning" });
              }} />
              <RunResultReporter pendingRun={pendingRun} onError={failRun} onSuccess={completeRun} />
              <LivePreview />
              <LiveError role="alert" />
            </LiveProvider>
            {!pendingRun && !state.lastSuccessfulCode.trim() ? (
              <p className="sb-live-code-sandbox__empty">
                {state.code.trim() ? "Press Run to preview the draft." : "The preview appears here after you press Run."}
              </p>
            ) : null}
            {diagnostics ? <p aria-live="polite" className="sb-live-code-sandbox__diagnostic" role="status">{diagnostics}</p> : null}
          </div>
          })}
        </div>
        <div className="sb-live-code-sandbox__notices" role={ui?.renderNotification ? undefined : "status"}>
          {notice?.tone === "status" ? <SandboxNotification actionLabel={notice.actionLabel} message={notice.message} onAction={notice.onAction} onDismiss={dismissNotice} tone="status" ui={ui} /> : null}
        </div>
        {notice?.tone === "warning" ? <SandboxNotification key={notice.id} actionLabel={notice.actionLabel} message={notice.message} onAction={notice.onAction} onDismiss={dismissNotice} tone="warning" ui={ui} /> : null}
        <SandboxDialog
          cancelLabel="Cancel"
          confirmLabel="Reset"
          description="This clears the composition, History checkpoints, and Undo history."
          onCancel={() => setResetOpen(false)}
          onConfirm={confirmReset}
          open={resetOpen}
          returnFocusRef={resetTriggerRef}
          title="Reset sandbox?"
          ui={ui}
        ><span /></SandboxDialog>
        <SandboxDialog
          cancelLabel="Cancel"
          confirmLabel="Save"
          description="Choose how often insertion checkpoints are created and how many checkpoints are retained."
          onCancel={() => setSettingsOpen(false)}
          onConfirm={saveSettings}
          open={settingsOpen}
          returnFocusRef={settingsTriggerRef}
          title="History settings"
          ui={ui}
        >
          <div className="sb-live-code-sandbox__settingsFields">
            <div>Checkpoint every <SandboxField ariaLabel="Checkpoint interval" min={0} onChange={(value) => setDraftInterval(Number(value))} type="number" ui={ui} value={draftInterval} /> insertions</div>
            <div>Keep <SandboxField ariaLabel="History limit" max={50} min={1} onChange={(value) => setDraftLimit(Number(value))} type="number" ui={ui} value={draftLimit} /> checkpoints</div>
          </div>
        </SandboxDialog>
      </SandboxSurface>
      </div>
    </>
  );
}
