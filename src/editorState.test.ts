import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addCheckpoint,
  addStoryToSandboxStorage,
  createDefaultStorage,
  createPropAssignment,
  getStringLiteralOptions,
  addRequiredPropsToSnippet,
  getPreviewCode,
  getPropInsertionOffset,
  getSafeTopLevelInsertionOffset,
  insertSnippet,
  insertSnippetSafely,
  parseSandboxStoragePayload,
  readSandboxStorage,
  safeParseStorage,
  validateJsx,
  writeSandboxStorage,
} from "./editorState.js";

describe("insertSnippet", () => {
  it("inserts at a cursor", () => {
    expect(insertSnippet("<A />", "<B />", { from: 3 })).toEqual({
      code: "<A <B />/>",
      cursor: 8,
    });
  });

  it("replaces a selection", () => {
    expect(insertSnippet("<A><Old /></A>", "<New />", { from: 3, to: 10 })).toEqual({
      code: "<A><New /></A>",
      cursor: 10,
    });
  });
});

describe("safe component insertion", () => {
  it("keeps a top-level cursor and inserts between render nodes", () => {
    const code = "<Before /><After />";
    expect(insertSnippetSafely(code, "<Button />", 10)?.code).toBe(
      "<Before />\n<Button />\n<After />",
    );
  });

  it("moves a cursor inside nested JSX after its containing top-level node", () => {
    const code = "<Card><Button>Save</Button></Card><After />";
    const cursor = code.indexOf("Save") + 2;
    const result = insertSnippetSafely(code, "<Divider />", cursor);

    expect(getSafeTopLevelInsertionOffset(code, cursor)).toBe(code.indexOf("<After"));
    expect(result?.code).toBe("<Card><Button>Save</Button></Card>\n<Divider />\n<After />");
  });

  it("refuses insertion when the existing render source cannot be parsed safely", () => {
    expect(insertSnippetSafely("<Card>", "<Button />", 3)).toBeNull();
  });
});

describe("storage", () => {
  beforeEach(() => window.localStorage.clear());

  it("restores version 3 state", () => {
    const stored = {
      version: 3 as const,
      code: "<Button />",
      cursor: 5,
      lastSuccessfulCode: "<Button />",
      checkpoints: [],
      checkpointInterval: 3,
      historyLimit: 12,
      insertionActionCount: 2,
    };

    expect(safeParseStorage(JSON.stringify(stored))).toEqual(stored);
  });

  it("falls back on invalid storage", () => {
    expect(safeParseStorage("{")).toEqual(createDefaultStorage());
  });

  it("rejects malformed synchronization payloads instead of resetting state", () => {
    expect(parseSandboxStoragePayload({ version: 3, code: 42 })).toBeNull();
    expect(parseSandboxStoragePayload("not-json")).toBeNull();
    expect(() => parseSandboxStoragePayload({ version: Symbol("invalid"), code: "" })).not.toThrow();
    expect(parseSandboxStoragePayload({ version: Symbol("invalid"), code: "" })).toBeNull();
  });

  it("reports unavailable reads and quota-limited writes without throwing", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    expect(readSandboxStorage("blocked")).toMatchObject({ outcome: "unavailable" });
    getItem.mockRestore();

    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    expect(writeSandboxStorage("full", createDefaultStorage())).toEqual({ ok: false, reason: "quota" });
    setItem.mockRestore();
  });

  it.each([1, 2])("migrates version %s storage without losing the composition", (version) => {
    expect(safeParseStorage(JSON.stringify({
      version,
      code: "<Button />",
      cursor: 4,
      open: true,
      layout: "drawer",
      lastSuccessfulCode: "<Button />",
      checkpoints: [{ id: "old", label: "Old", code: "<Button />", cursor: 4, createdAt: 1 }],
    }))).toMatchObject({
      version: 3,
      code: "<Button />",
      cursor: 4,
      checkpointInterval: 5,
      historyLimit: 8,
      insertionActionCount: 0,
      checkpoints: [{ id: "old" }],
    });
  });

  it("adds exact Storybook source at the next safe boundary and creates a checkpoint", () => {
    const storageKey = "source-transfer";
    window.localStorage.setItem(storageKey, JSON.stringify({
      ...createDefaultStorage("<Before /><After />"),
      cursor: 10,
    }));
    const listener = vi.fn();
    window.addEventListener(`live-code-sandbox:${storageKey}`, listener);

    const source = '<Button variant="quiet">Exact source</Button>';
    const result = addStoryToSandboxStorage({ storageKey, code: source, storyName: "Quiet" });

    expect(result.code).toBe(`<Before />\n${source}\n<After />`);
    expect(result.lastSuccessfulCode).toBe("<Before /><After />");
    const stored = safeParseStorage(window.localStorage.getItem(storageKey));
    expect(stored.code).toBe(`<Before />\n${source}\n<After />`);
    expect(stored.lastSuccessfulCode).toBe("<Before /><After />");
    expect(stored.checkpoints.at(-1)?.label).toBe("Added Quiet");
    expect(stored.insertionActionCount).toBe(0);
    expect(listener).toHaveBeenCalledOnce();
  });

  it("refuses a transfer into saved data it cannot read and leaves that data alone", () => {
    const newer = JSON.stringify({ version: 4, code: "<Future />" });
    window.localStorage.setItem("newer", newer);

    expect(() => addStoryToSandboxStorage({ storageKey: "newer", code: "<Button />", storyName: "Story" }))
      .toThrow("Saved sandbox data cannot be read.");
    expect(window.localStorage.getItem("newer")).toBe(newer);
  });

  it("normalizes Windows line endings from every source of code", () => {
    const code = "<Card>\r\n  <A />\r\n</Card>";
    const normalized = "<Card>\n  <A />\n</Card>";
    expect(createDefaultStorage(code)).toMatchObject({ code: normalized, cursor: normalized.length });
    expect(parseSandboxStoragePayload({
      version: 3,
      code,
      cursor: code.length,
      lastSuccessfulCode: code,
      checkpoints: [{ id: "a", label: "A", code, cursor: code.length, createdAt: 1 }],
    })).toMatchObject({
      code: normalized,
      cursor: normalized.length,
      lastSuccessfulCode: normalized,
      checkpoints: [{ code: normalized, cursor: normalized.length }],
    });
    expect(addStoryToSandboxStorage({ storageKey: "crlf", code, storyName: "Windows" }))
      .toMatchObject({ code: normalized, cursor: normalized.length });
  });

  it("does not treat a draft as executed when no run was recorded", () => {
    expect(parseSandboxStoragePayload({ version: 3, code: "<Draft />" })?.lastSuccessfulCode).toBe("");
  });

  it("rejects missing Storybook source without changing the workspace", () => {
    const storageKey = "missing-source";
    const original = createDefaultStorage("<Before />");
    window.localStorage.setItem(storageKey, JSON.stringify(original));

    expect(() => addStoryToSandboxStorage({ storageKey, code: "", storyName: "Missing" })).toThrow(
      "Story source is unavailable",
    );
    expect(safeParseStorage(window.localStorage.getItem(storageKey))).toEqual(original);
  });

  it("reports an unavailable storage write", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage unavailable", "QuotaExceededError");
    });

    expect(() => addStoryToSandboxStorage({
      storageKey: "blocked-storage",
      code: "<Button />",
      storyName: "Blocked",
    })).toThrow("Sandbox storage quota was exceeded");

    setItem.mockRestore();
  });
});

describe("checkpoints", () => {
  it("honors a custom retention limit", () => {
    const checkpoints = Array.from({ length: 5 }, (_, index) => index).reduce(
      (current, index) => addCheckpoint(current, {
        label: `Point ${index}`,
        code: `<div>${index}</div>`,
        cursor: index,
      }, 3),
      [] as ReturnType<typeof addCheckpoint>,
    );

    expect(checkpoints.map((checkpoint) => checkpoint.label)).toEqual(["Point 2", "Point 3", "Point 4"]);
  });

  it("creates unique checkpoint IDs when crypto is unavailable", () => {
    vi.stubGlobal("crypto", undefined);
    const first = addCheckpoint([], { label: "First", code: "", cursor: 0 }, 8, 1);
    const second = addCheckpoint(first, { label: "Second", code: "", cursor: 0 }, 8, 1);
    vi.unstubAllGlobals();

    expect(first[0].id).not.toBe(second[1].id);
  });
});

describe("prop suggestions", () => {
  it("positions suggestions inside the first component opening tag", () => {
    expect(getPropInsertionOffset("<Button>Save</Button>")).toBe(7);
    expect(getPropInsertionOffset("<Divider />")).toBe(8);
  });

  it("creates typed JSX prop assignments", () => {
    expect(createPropAssignment({ name: "disabled", type: "boolean" })).toBe(" disabled");
    expect(createPropAssignment({
      name: "variant",
      type: '"primary" | "secondary"',
      defaultValue: "primary",
    })).toBe(' variant="primary"');
    expect(createPropAssignment({ name: "onClick", type: "() => void" })).toBe(
      " onClick={() => {}}",
    );
  });

  it("extracts available values from string-union props", () => {
    expect(getStringLiteralOptions('"primary" | "secondary" | "danger"')).toEqual([
      "primary",
      "secondary",
      "danger",
    ]);
    expect(getStringLiteralOptions("ButtonBaseColor")).toEqual([]);
  });

  it("adds missing required props without replacing authored values or children", () => {
    expect(addRequiredPropsToSnippet('<Button label="Save">Continue</Button>', [
      { name: "label", required: true, type: "ReactNode" },
      { name: "aria-label", required: true, type: "string", defaultValue: "Save changes" },
      { name: "children", required: true, type: "ReactNode" },
    ])).toBe('<Button label="Save" aria-label="Save changes">Continue</Button>');
  });

  it("does not mistake an arrow function for the end of the tag", () => {
    const code = "<Button onClick={() => {}}>Save</Button>";
    expect(getPropInsertionOffset(code)).toBe(code.indexOf(">Save"));
    expect(addRequiredPropsToSnippet(code, [
      { name: "onClick", required: true, type: "() => void" },
      { name: "disabled", required: true, type: "boolean" },
    ])).toBe("<Button onClick={() => {}} disabled>Save</Button>");
  });

  it("writes string defaults as valid JSX", () => {
    const assign = (defaultValue: string) => createPropAssignment({ name: "v", type: "string", defaultValue });
    expect(assign('"primary"')).toBe(' v="primary"');
    expect(assign("'primary'")).toBe(' v="primary"');
    expect(assign('Say "hi"')).toBe(' v={"Say \\"hi\\""}');
    for (const value of ['"primary"', 'Say "hi"', "back\\slash", "two\nlines"]) {
      expect(validateJsx(`<A${assign(value)} />`)).toBeNull();
    }
  });
});

describe("preview source", () => {
  it("keeps multiple top-level snippets untouched in storage and wraps only evaluation", () => {
    expect(getPreviewCode("<Button /><Card />")).toBe("<><Button /><Card /></>");
    expect(getPreviewCode("")).toBe("null");
  });

  it("does not warn for empty JSX", () => {
    expect(validateJsx("")).toBeNull();
    expect(validateJsx("<Button")).toMatch("not valid JSX");
  });

  it("does not treat JavaScript arrow functions as unbalanced JSX", () => {
    expect(validateJsx('<SplitButton onAction={() => {}} />')).toBeNull();
  });

  it("does not count angle characters inside JSX expressions", () => {
    expect(validateJsx('<TextField value={items.length > 0 ? items[0] : ""} />')).toBeNull();
  });

  it("accepts compound JSX components with nested options", () => {
    expect(validateJsx(`
      <RadioGroup.Root name="notification-frequency" onChange={() => {}} value="option2">
        <RadioGroup.Option label="Instant" value="option1" />
        <RadioGroup.Option label="Daily digest" value="option2" />
      </RadioGroup.Root>
    `)).toBeNull();
  });
});
