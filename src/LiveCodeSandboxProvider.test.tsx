import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import userEvent from "@testing-library/user-event";
import { StrictMode, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LiveCodeSandboxProvider } from "./LiveCodeSandboxProvider.js";
import { addStoryToSandboxStorage, createDefaultStorage, safeParseStorage } from "./editorState.js";
import { getLiveCodeSandboxSyncEvent } from "./events.js";

const registry = [
  {
    name: "Button",
    category: "Actions",
    description: "Action control",
    examples: [{ name: "Primary", code: "<Button>Save</Button>" }],
    props: [
      { name: "children", type: "ReactNode", required: true },
      { name: "advancedProp", type: "string", importance: "advanced" as const },
      { name: "color", type: '"primary" | "secondary" | "danger"', importance: "high" as const },
      { name: "variant", type: '"primary" | "secondary"', defaultValue: "primary", importance: "high" as const },
      { name: "disabled", type: "boolean", required: true },
    ],
  },
  { name: "IconButton", category: "Actions", examples: [{ name: "Basic", code: "<IconButton />" }] },
  { name: "Link", category: "Actions", examples: [{ name: "Basic", code: "<Link />" }] },
  { name: "Card", category: "Layout", examples: [{ name: "Basic", code: "<Card />" }] },
  {
    name: "Unavailable",
    category: "Feedback",
    disabledReason: "The component is missing from the runtime scope.",
    examples: [],
  },
  { name: "Internal", category: "Internal", sandboxVisible: false, examples: [{ name: "Basic", code: "<Internal />" }] },
];

const Button = ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>;
const Card = () => <article>Card</article>;
const Broken = () => {
  throw new Error("Broken preview");
};
const IconButton = () => <button type="button">Icon</button>;
const Link = () => <a href="#test">Link</a>;

beforeEach(() => window.localStorage.clear());

const renderSandbox = (storageKey: string, checkpointInterval = 5) => render(
  <LiveCodeSandboxProvider
    checkpointInterval={checkpointInterval}
    scope={{ Button, Card, IconButton, Link }}
    registry={registry}
    storageKey={storageKey}
  />,
);

const editorText = () => document.querySelector(".cm-content")?.textContent ?? "";

describe("LiveCodeSandboxProvider", () => {
  it("opens Components when a managed workspace starts empty", () => {
    render(
      <LiveCodeSandboxProvider
        initialCode=""
        managed
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="managed-empty"
      />
    );

    expect(screen.getByRole("button", { name: "Close components" })).toBeInTheDocument();
    expect(document.querySelector(".sb-live-code-sandbox__body")).toHaveAttribute("data-registry-open", "true");
  });

  it("keeps Components closed when a managed workspace starts with code", () => {
    render(
      <LiveCodeSandboxProvider
        initialCode="<Button>Save</Button>"
        managed
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="managed-filled"
      />
    );

    expect(screen.getByRole("button", { name: "Open components" })).toBeInTheDocument();
    expect(document.querySelector(".sb-live-code-sandbox__body")).not.toHaveAttribute("data-registry-open");
  });

  it("closes an unpinned managed component panel when pointing outside it", () => {
    render(
      <LiveCodeSandboxProvider
        initialCode="<Card />"
        managed
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="managed-outside-click"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Open components" }));
    expect(document.querySelector(".sb-live-code-sandbox__body")).toHaveAttribute("data-registry-open", "true");

    const separator = document.createElement("button");
    separator.setAttribute("role", "separator");
    document.body.append(separator);
    fireEvent.pointerDown(separator);
    fireEvent.pointerUp(separator);
    fireEvent.click(screen.getByLabelText("Composition preview"));
    expect(document.querySelector(".sb-live-code-sandbox__body")).toHaveAttribute("data-registry-open", "true");
    separator.remove();

    fireEvent.click(screen.getByLabelText("Composition preview"));
    expect(document.querySelector(".sb-live-code-sandbox__body")).not.toHaveAttribute("data-registry-open");
  });

  it("reopens Components when an empty managed stage is clicked", async () => {
    const user = userEvent.setup();
    render(
      <LiveCodeSandboxProvider
        initialCode=""
        managed
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="managed-empty-stage"
      />
    );

    await user.click(screen.getByRole("button", { name: "Close components" }));
    expect(screen.getByRole("button", { name: "Open components" })).toBeInTheDocument();

    await user.click(screen.getByLabelText("Composition preview"));
    expect(screen.getByRole("button", { name: "Close components" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Start composingChoose a component/ }));
    expect(screen.getByRole("button", { name: "Close components" })).toBeInTheDocument();
  });

  it("does not dismiss the component panel when using its toolbar toggle", async () => {
    const user = userEvent.setup();
    render(
      <LiveCodeSandboxProvider
        initialCode=""
        managed
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="managed-toggle"
      />
    );

    await user.click(screen.getByRole("button", { name: "Close components" }));
    expect(screen.getByRole("button", { name: "Open components" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open components" }));
    expect(screen.getByRole("button", { name: "Close components" })).toBeInTheDocument();
  });

  it("renders the managed Layout action only when it can change orientation", async () => {
    const user = userEvent.setup();
    const onOrientationChange = vi.fn();
    const { rerender } = render(
      <LiveCodeSandboxProvider
        managed
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="managed-layout"
      />
    );

    expect(screen.queryByRole("button", { name: "Use vertical Code and Canvas layout" }))
      .not.toBeInTheDocument();

    rerender(
      <LiveCodeSandboxProvider
        managed
        onWorkspaceOrientationChange={onOrientationChange}
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="managed-layout"
      />
    );
    await user.click(screen.getByRole("button", { name: "Use vertical Code and Canvas layout" }));

    expect(onOrientationChange).toHaveBeenCalledWith("vertical");
  });

  it("reports a clipboard rejection instead of claiming success", async () => {
    const user = userEvent.setup();
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError")) },
    });

    try {
      renderSandbox("clipboard-failure");
      await user.click(screen.getByRole("button", { name: "Copy code" }));

      expect(screen.getByRole("alert")).toHaveTextContent(
        "Copy failed. Select the code in the editor and copy it manually.",
      );
    } finally {
      if (clipboardDescriptor) Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
      else delete (navigator as Navigator & { clipboard?: Clipboard }).clipboard;
    }
  });

  it("reports a fullscreen rejection without leaving an unhandled promise", async () => {
    const user = userEvent.setup();
    const fullscreenDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "requestFullscreen");
    Object.defineProperty(Element.prototype, "requestFullscreen", {
      configurable: true,
      value: vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError")),
    });

    try {
      renderSandbox("fullscreen-failure");
      await user.click(screen.getByRole("button", { name: "Fullscreen" }));

      expect(screen.getByRole("alert")).toHaveTextContent(
        "Fullscreen failed. Check browser permissions and try again.",
      );
    } finally {
      if (fullscreenDescriptor) Object.defineProperty(Element.prototype, "requestFullscreen", fullscreenDescriptor);
      else delete (Element.prototype as Element & { requestFullscreen?: () => Promise<void> }).requestFullscreen;
    }
  });

  it("opens as an empty dedicated workspace with only visual components", () => {
    renderSandbox("empty");

    expect(screen.getByLabelText("Live code sandbox")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Start composingChoose a component/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Internal" })).not.toBeInTheDocument();
    expect(screen.queryByText(/unbalanced/i)).not.toBeInTheDocument();
  });

  it("lets a UI artifact compose the workspace panels", () => {
    render(
      <LiveCodeSandboxProvider
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="custom-workspace"
        ui={{
          renderWorkspace: ({ editor, preview, registry: registryPanel }) => (
            <div data-testid="custom-workspace">{registryPanel}{editor}{preview}</div>
          )
        }}
      />
    );

    const workspace = screen.getByTestId("custom-workspace");
    expect(within(workspace).getByLabelText("Sandbox sidebar views")).toBeInTheDocument();
    expect(within(workspace).getByRole("textbox")).toBeInTheDocument();
    expect(within(workspace).getByLabelText("Composition preview")).toBeInTheDocument();
  });

  it("combines groups smaller than three under Other", async () => {
    const user = userEvent.setup();
    renderSandbox("groups");

    expect(screen.getByText("Actions")).toBeInTheDocument();
    expect(screen.queryByText("Layout")).not.toBeInTheDocument();
    await user.click(screen.getByText("Other"));

    expect(screen.getByRole("button", { name: /^Card\b/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Unavailable: unavailable" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Button\b/ })).not.toBeInTheDocument();
  });

  it("drops a category filter that a changed registry no longer offers", async () => {
    const user = userEvent.setup();
    const sandbox = (items: typeof registry) => (
      <LiveCodeSandboxProvider registry={items} scope={{ Button, Card, IconButton, Link }} storageKey="changed-registry" />
    );
    const { rerender } = render(sandbox(registry));
    await user.click(screen.getByText("Actions"));
    expect(screen.queryByRole("button", { name: /^Card\b/ })).not.toBeInTheDocument();

    rerender(sandbox(registry.filter((item) => item.name === "Button" || item.name === "Card")));

    expect(screen.queryByRole("group", { name: "Component groups" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Card\b/ })).toBeInTheDocument();
  });

  it("inserts a component selected from an adapted search field", async () => {
    const user = userEvent.setup();
    render(
      <LiveCodeSandboxProvider
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="search-select"
        ui={{
          renderField: ({ ariaLabel, onOptionSelect, options }) => (
            <button onClick={() => onOptionSelect?.(options?.[0]?.value ?? "")} type="button">
              {ariaLabel}
            </button>
          )
        }}
      />
    );

    await user.click(screen.getByRole("button", { name: "Search components" }));
    expect(editorText()).toContain("<Button disabled>Save</Button>");
  });

  it("inserts a component, switches to Props, and sorts suggestions", async () => {
    const user = userEvent.setup();
    renderSandbox("props");

    await user.click(screen.getByRole("button", { name: /^Button\b/ }));
    expect(editorText()).toContain("Save</Button>");
    expect(editorText()).toContain("disabled");
    expect(screen.getByRole("tab", { name: "Props" })).toHaveAttribute("aria-selected", "true");

    const suggestions = within(screen.getByLabelText("Button prop suggestions")).getAllByRole("button");
    expect(suggestions.map((item) => item.getAttribute("aria-label"))).toEqual([
      "Choose color value",
      "Choose variant value",
      "Add advancedProp prop",
    ]);

    await user.click(screen.getByRole("button", { name: "Choose color value" }));
    expect(screen.getByLabelText("color values")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Set color to secondary" }));
    expect(editorText()).toContain('color="secondary"');
    expect(screen.getByRole("tab", { name: "Props" })).toHaveAttribute("aria-selected", "true");

    await user.click(screen.getByRole("button", { name: "Choose variant value" }));
    expect(screen.getByLabelText("variant values")).toBeInTheDocument();
    await user.click(within(screen.getByLabelText("Sandbox sidebar views")).getByRole("tab", { name: "Components" }));
    await user.click(screen.getByRole("button", { name: /^Button\b/ }));
    await user.click(screen.getByRole("button", { name: "Choose variant value" }));
    expect(screen.getByLabelText("variant values")).toBeInTheDocument();
  });

  it("keeps valid edits as draft code until Run is activated", async () => {
    const user = userEvent.setup();
    render(
      <LiveCodeSandboxProvider
        initialCode="<Card />"
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="explicit-run"
      />
    );

    const preview = screen.getByLabelText("Composition preview");
    await waitFor(() => expect(preview).toHaveTextContent("Card"));
    await user.click(screen.getByRole("button", { name: /^Button\b/ }));

    expect(editorText()).toContain("Save</Button>");
    expect(preview).toHaveTextContent("Card");
    expect(preview).not.toHaveTextContent("Save");
    await waitFor(() => expect(
      safeParseStorage(window.localStorage.getItem("explicit-run")).lastSuccessfulCode,
    ).toBe("<Card />"));

    await user.click(screen.getByRole("button", { name: "Run code" }));

    await waitFor(() => expect(preview).toHaveTextContent("Save"));
    await waitFor(() => expect(
      safeParseStorage(window.localStorage.getItem("explicit-run")).lastSuccessfulCode,
    ).toContain("Save</Button>"));
  });

  it("restores the last good preview when a Run attempt throws", async () => {
    const user = userEvent.setup();
    render(
      <LiveCodeSandboxProvider
        initialCode="<Card />"
        registry={[{ name: "Broken", examples: [{ name: "Broken", code: "<Broken />" }] }]}
        scope={{ Broken, Card }}
        storageKey="runtime-run-error"
      />
    );

    const preview = screen.getByLabelText("Composition preview");
    await waitFor(() => expect(preview).toHaveTextContent("Card"));
    await user.click(screen.getByRole("button", { name: "Broken" }));
    await user.click(screen.getByRole("button", { name: "Run code" }));

    expect(await screen.findByText(/Preview was not updated:.*Broken preview/)).toBeInTheDocument();
    await waitFor(() => expect(preview).toHaveTextContent("Card"));
    await waitFor(() => expect(
      safeParseStorage(window.localStorage.getItem("runtime-run-error")).lastSuccessfulCode,
    ).toBe("<Card />"));
  });

  it("reports a repeated runtime error after the preview recovers", async () => {
    const user = userEvent.setup();
    render(
      <LiveCodeSandboxProvider
        initialCode="<Card />"
        registry={registry}
        scope={{ Broken, Card }}
        storageKey="runtime-repeat-error"
      />
    );

    const preview = screen.getByLabelText("Composition preview");
    await waitFor(() => expect(preview).toHaveTextContent("Card"));

    const sync = (code: string) => act(() => {
      window.dispatchEvent(new CustomEvent("live-code-sandbox:runtime-repeat-error", {
        detail: createDefaultStorage(code),
      }));
    });

    sync("<Broken />");
    expect(await screen.findByText(/Preview could not render:.*Broken preview/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Close notification" }));
    sync("<Card />");
    await waitFor(() => expect(preview).toHaveTextContent("Card"));

    sync("<Broken />");
    expect(await screen.findByText(/Preview could not render:.*Broken preview/)).toBeInTheDocument();
  });

  it("does not replace the last good preview when draft JSX is invalid", async () => {
    const user = userEvent.setup();
    render(
      <LiveCodeSandboxProvider
        initialCode="<Card />"
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="invalid-run"
      />
    );

    const preview = screen.getByLabelText("Composition preview");
    await waitFor(() => expect(preview).toHaveTextContent("Card"));
    act(() => {
      window.dispatchEvent(new CustomEvent("live-code-sandbox:invalid-run", {
        detail: { ...createDefaultStorage("<Card />"), code: "<Card" },
      }));
    });
    await waitFor(() => expect(editorText()).toBe("<Card"));

    await user.click(screen.getByRole("button", { name: "Run code" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Preview was not run");
    expect(preview).toHaveTextContent("Card");
    await waitFor(() => expect(
      safeParseStorage(window.localStorage.getItem("invalid-run")).lastSuccessfulCode,
    ).toBe("<Card />"));
  });

  it("runs an empty draft and clears the last successful preview", async () => {
    const user = userEvent.setup();
    render(
      <LiveCodeSandboxProvider
        initialCode="<Card />"
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="empty-run"
      />
    );

    const preview = screen.getByLabelText("Composition preview");
    await waitFor(() => expect(preview).toHaveTextContent("Card"));
    act(() => {
      window.dispatchEvent(new CustomEvent("live-code-sandbox:empty-run", {
        detail: { ...createDefaultStorage("<Card />"), code: "", cursor: 0 },
      }));
    });
    await waitFor(() => expect(editorText()).toBe(""));

    await user.click(screen.getByRole("button", { name: "Run code" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Preview cleared."));
    expect(preview).toHaveTextContent("The preview appears here after you press Run.");
    expect(safeParseStorage(window.localStorage.getItem("empty-run")).lastSuccessfulCode).toBe("");
  });

  it("promotes each successful Run while keeping later edits as drafts", async () => {
    const user = userEvent.setup();
    render(
      <LiveCodeSandboxProvider
        initialCode="<Card />"
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="repeated-runs"
      />
    );

    const preview = screen.getByLabelText("Composition preview");
    act(() => {
      window.dispatchEvent(new CustomEvent("live-code-sandbox:repeated-runs", {
        detail: { ...createDefaultStorage("<Card />"), code: "<Button>One</Button>" },
      }));
    });
    await user.click(screen.getByRole("button", { name: "Run code" }));
    await waitFor(() => expect(preview).toHaveTextContent("One"));
    await waitFor(() => expect(
      safeParseStorage(window.localStorage.getItem("repeated-runs")).lastSuccessfulCode,
    ).toBe("<Button>One</Button>"));

    const afterFirstRun = safeParseStorage(window.localStorage.getItem("repeated-runs"));
    act(() => {
      window.dispatchEvent(new CustomEvent("live-code-sandbox:repeated-runs", {
        detail: { ...afterFirstRun, code: "<Button>Two</Button>" },
      }));
    });
    await waitFor(() => expect(editorText()).toBe("<Button>Two</Button>"));
    expect(preview).toHaveTextContent("One");

    await user.click(screen.getByRole("button", { name: "Run code" }));

    await waitFor(() => expect(preview).toHaveTextContent("Two"));
    await waitFor(() => expect(
      safeParseStorage(window.localStorage.getItem("repeated-runs")).lastSuccessfulCode,
    ).toBe("<Button>Two</Button>"));
  });

  it("hides components that are not ready for sandbox insertion", () => {
    renderSandbox("warning");

    expect(screen.queryByRole("button", { name: "Unavailable: unavailable" })).not.toBeInTheDocument();
    expect(screen.queryByText("The component is missing from the runtime scope.")).not.toBeInTheDocument();
  });

  it("fails closed and warns when selectable registry entries are invalid", async () => {
    render(
      <LiveCodeSandboxProvider
        registry={[
          registry[0],
          { name: "Missing", examples: [{ name: "Missing", code: "<Missing />" }] },
          { name: "Unsafe", examples: [{ name: "Unsafe", code: "<Button />; window.alert('no')" }] },
        ]}
        scope={{ Button }}
        storageKey="invalid-registry"
      />
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Sandbox registry hid 2 invalid component entries.",
    );
    expect(screen.getByRole("button", { name: /^Button\b/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Missing" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Unsafe" })).not.toBeInTheDocument();
  });

  it("fails closed instead of crashing for malformed runtime registry shapes", async () => {
    render(
      <LiveCodeSandboxProvider
        registry={[
          registry[0],
          { name: "BadCategory", category: 1, examples: [{ name: "Basic", code: "<BadCategory />" }] } as never,
          { name: "BadExample", examples: [null] } as never,
          { name: "BadProps", examples: [{ name: "Basic", code: "<BadProps />" }], props: {} } as never,
        ]}
        scope={{ Button }}
        storageKey="malformed-registry"
      />
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Sandbox registry hid 3 invalid component entries.",
    );
    expect(screen.getByRole("button", { name: /^Button\b/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "BadCategory" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "BadExample" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "BadProps" })).not.toBeInTheDocument();
  });

  it("creates an interval checkpoint and lets the user delete then undo it", async () => {
    const user = userEvent.setup();
    renderSandbox("history", 2);
    await user.click(screen.getByRole("button", { name: /^Button\b/ }));
    await user.click(screen.getByRole("button", { name: "Choose variant value" }));
    await user.click(screen.getByRole("button", { name: "Set variant to primary" }));

    expect(screen.getByRole("button", { name: /^Restore 2 insertions/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Delete 2 insertions/ }));
    expect(screen.queryByRole("button", { name: /^Restore 2 insertions/ })).not.toBeInTheDocument();
    expect(editorText()).toContain("Button");

    await user.click(within(screen.getByRole("status")).getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("button", { name: /^Restore 2 insertions/ })).toBeInTheDocument();
  });

  it("creates one typing checkpoint on blur", async () => {
    const user = userEvent.setup();
    renderSandbox("typing");
    const content = screen.getByRole("textbox");
    await user.click(content);
    await user.keyboard("<Card />");
    fireEvent.blur(content);

    expect(await screen.findByRole("button", { name: /^Restore Edited/ })).toBeInTheDocument();
    await waitFor(() => expect(
      safeParseStorage(window.localStorage.getItem("typing")).checkpoints
        .filter((checkpoint) => checkpoint.label === "Edited"),
    ).toHaveLength(1));
  });

  it("resets code and all history after confirmation without leaving the view", async () => {
    const user = userEvent.setup();
    renderSandbox("reset", 1);
    await user.click(screen.getByRole("button", { name: /^Button\b/ }));
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByRole("dialog", { name: "Reset sandbox?" })).toBeInTheDocument();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reset" }));

    expect(screen.getByLabelText("Live code sandbox")).toBeInTheDocument();
    expect(editorText()).toBe("");
    expect(screen.queryByRole("button", { name: /^Restore 1 insertions/ })).not.toBeInTheDocument();
    expect(safeParseStorage(window.localStorage.getItem("reset"))).toMatchObject({
      code: "",
      checkpoints: [],
      insertionActionCount: 0,
    });
  });

  it("applies a synchronized Storybook channel state to the mounted provider", async () => {
    const listeners = new Map<string, (payload: unknown) => void>();
    const channel = {
      emit: vi.fn(),
      on: vi.fn((eventName: string, listener: (payload: unknown) => void) => listeners.set(eventName, listener)),
      off: vi.fn(),
    };

    render(
      <LiveCodeSandboxProvider
        channel={channel}
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="channel-sync"
      />
    );

    const synchronized = createDefaultStorage("<Card />");
    listeners.get(getLiveCodeSandboxSyncEvent("channel-sync"))?.(synchronized);

    await waitFor(() => expect(editorText()).toContain("<Card />"));
    await waitFor(() =>
      expect(screen.getByLabelText("Composition preview")).toHaveTextContent("Card")
    );
  });

  it("ignores malformed synchronized payloads", async () => {
    const listeners = new Map<string, (payload: unknown) => void>();
    render(
      <LiveCodeSandboxProvider
        channel={{
          emit: vi.fn(),
          on: (eventName, listener) => listeners.set(eventName, listener),
        }}
        initialCode="<Card />"
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="invalid-sync"
      />
    );

    act(() => listeners.get(getLiveCodeSandboxSyncEvent("invalid-sync"))?.({ version: 3, code: 42 }));

    expect(await screen.findByText("Ignored invalid synchronized sandbox state.")).toBeInTheDocument();
    expect(editorText()).toBe("<Card />");
    await waitFor(() =>
      expect(screen.getByLabelText("Composition preview")).toHaveTextContent("Card")
    );
  });

  it("keeps saved data it cannot read until the person resets", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("invalid-initial-storage", "not-json");
    render(
      <LiveCodeSandboxProvider
        initialCode="<Card />"
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="invalid-initial-storage"
      />
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("was left unchanged");
    expect(editorText()).toBe("<Card />");
    await user.click(screen.getByRole("button", { name: /^Button\b/ }));
    act(() => window.dispatchEvent(new Event("pagehide")));
    expect(window.localStorage.getItem("invalid-initial-storage")).toBe("not-json");

    await user.click(screen.getByRole("button", { name: "Reset" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(
      safeParseStorage(window.localStorage.getItem("invalid-initial-storage")).code,
    ).toBe("<Card />"));
  });

  it("rehydrates deliberately when the storage key changes", async () => {
    window.localStorage.setItem("workspace-a", JSON.stringify(createDefaultStorage("<Card />")));
    window.localStorage.setItem("workspace-b", JSON.stringify(createDefaultStorage("<Button>Second</Button>")));
    const view = render(
      <LiveCodeSandboxProvider
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="workspace-a"
      />
    );
    await waitFor(() => expect(editorText()).toBe("<Card />"));

    view.rerender(
      <LiveCodeSandboxProvider
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="workspace-b"
      />
    );

    await waitFor(() => expect(editorText()).toBe("<Button>Second</Button>"));
    await waitFor(() =>
      expect(screen.getByLabelText("Composition preview")).toHaveTextContent("Second")
    );
  });

  it("debounces writes and lets the last arriving valid synchronized state win", async () => {
    const listeners = new Map<string, (payload: unknown) => void>();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    render(
      <LiveCodeSandboxProvider
        channel={{
          emit: vi.fn(),
          on: (eventName, listener) => listeners.set(eventName, listener),
        }}
        registry={registry}
        scope={{ Button, Card, IconButton, Link }}
        storageKey="last-arrival-wins"
      />
    );
    const synchronize = listeners.get(getLiveCodeSandboxSyncEvent("last-arrival-wins"));
    act(() => synchronize?.(createDefaultStorage("<Button>One</Button>")));
    act(() => synchronize?.(createDefaultStorage("<Button>Two</Button>")));
    act(() => synchronize?.(createDefaultStorage("<Button>Three</Button>")));

    await waitFor(() => expect(setItem).toHaveBeenCalledTimes(1));
    expect(safeParseStorage(window.localStorage.getItem("last-arrival-wins")).code)
      .toBe("<Button>Three</Button>");
    setItem.mockRestore();
  });

  it("flushes the latest draft when the page is hidden", async () => {
    const user = userEvent.setup();
    renderSandbox("pagehide-flush");
    await user.click(screen.getByRole("button", { name: /^Button\b/ }));

    act(() => window.dispatchEvent(new Event("pagehide")));

    expect(safeParseStorage(window.localStorage.getItem("pagehide-flush")).code)
      .toContain("Save</Button>");
  });

  it("reports persistence quota failures without losing the in-memory draft", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    renderSandbox("quota-failure");

    expect(await screen.findByText("Sandbox storage is full; recent changes were not persisted."))
      .toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    setItem.mockRestore();
  });

  it("judges a Run by its own result when the saved preview no longer renders", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("stale-preview", JSON.stringify({
      ...createDefaultStorage("<Card />"),
      lastSuccessfulCode: "<Gone />",
    }));
    renderSandbox("stale-preview");
    expect(await screen.findByText(/Preview could not render:.*Gone is not defined/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Run code" }));

    await waitFor(() => expect(screen.getByLabelText("Composition preview")).toHaveTextContent("Card"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("runs a valid draft after a component crashes on interaction", async () => {
    const user = userEvent.setup();
    const Fragile = () => {
      const [broken, setBroken] = useState(false);
      if (broken) throw new Error("Crashed on click");
      return <button onClick={() => setBroken(true)} type="button">Break</button>;
    };
    render(
      <LiveCodeSandboxProvider initialCode="<Fragile />" registry={registry} scope={{ Card, Fragile }} storageKey="crash" />,
    );
    await user.click(await screen.findByRole("button", { name: "Break" }));
    expect(await screen.findByText(/Preview could not render:.*Crashed on click/)).toBeInTheDocument();

    act(() => window.dispatchEvent(new CustomEvent("live-code-sandbox:crash", {
      detail: { ...createDefaultStorage("<Fragile />"), code: "<Card />" },
    })));
    await user.click(screen.getByRole("button", { name: "Run code" }));

    await waitFor(() => expect(screen.getByLabelText("Composition preview")).toHaveTextContent("Card"));
  });

  it("loads source with Windows line endings", () => {
    const code = "<Card />\r\n<Card />\r\n<Card />";
    window.localStorage.setItem("crlf", JSON.stringify({ ...createDefaultStorage(), code, cursor: code.length }));
    renderSandbox("crlf");
    expect(document.querySelectorAll(".cm-line")).toHaveLength(3);
  });

  it("does not write back state that came from storage or another tab", async () => {
    window.localStorage.setItem("idle-tab", JSON.stringify(createDefaultStorage("<Card />")));
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    renderSandbox("idle-tab");
    act(() => window.dispatchEvent(new StorageEvent("storage", {
      key: "idle-tab",
      newValue: JSON.stringify(createDefaultStorage("<Link />")),
    })));
    expect(editorText()).toBe("<Link />");
    await new Promise((resolve) => setTimeout(resolve, 200));
    act(() => window.dispatchEvent(new Event("pagehide")));
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });

  it("keeps Undo when another tab changes the code", async () => {
    const user = userEvent.setup();
    renderSandbox("remote-undo");
    await user.click(screen.getByRole("button", { name: /^Button\b/ }));
    const draft = editorText();
    act(() => window.dispatchEvent(new StorageEvent("storage", {
      key: "remote-undo",
      newValue: JSON.stringify(createDefaultStorage(`${draft}<Card />`)),
    })));
    expect(editorText()).toBe(`${draft}<Card />`);

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(editorText()).toBe("<Card />");
  });

  it("keeps a newer payload that another tab writes", async () => {
    const user = userEvent.setup();
    renderSandbox("newer-tab");
    const newer = JSON.stringify({ version: 4, code: "<Future />" });
    window.localStorage.setItem("newer-tab", newer);
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: "newer-tab", newValue: newer })));
    expect(screen.getByRole("alert")).toHaveTextContent("was left unchanged");

    await user.click(screen.getByRole("button", { name: /^Button\b/ }));
    act(() => window.dispatchEvent(new Event("pagehide")));
    expect(window.localStorage.getItem("newer-tab")).toBe(newer);
  });

  it("includes unsaved typing in a story transfer", async () => {
    const user = userEvent.setup();
    renderSandbox("transfer-flush");
    await user.click(screen.getByRole("textbox"));
    await user.keyboard("<Card />");
    act(() => { addStoryToSandboxStorage({ storageKey: "transfer-flush", code: "<Link />", storyName: "Link" }); });
    expect(safeParseStorage(window.localStorage.getItem("transfer-flush")).code).toBe("<Card />\n<Link />");
  });

  it("adds a prop to the component's tag wherever the cursor is", async () => {
    const user = userEvent.setup();
    renderSandbox("prop-target");
    await user.click(screen.getByRole("button", { name: /^Button\b/ }));
    const view = EditorView.findFromDOM(screen.getByRole("textbox"));
    act(() => view?.dispatch({ selection: { anchor: view.state.doc.length } }));
    await user.click(screen.getByRole("button", { name: "Add advancedProp prop" }));
    expect(editorText()).toBe('<Button disabled advancedProp="value">Save</Button>');
  });

  it("offers props for the component at the cursor after a reload", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("reload-props", JSON.stringify({ ...createDefaultStorage("<Button>Save</Button>"), cursor: 7 }));
    renderSandbox("reload-props");
    await user.click(screen.getByRole("tab", { name: "Props" }));
    expect(screen.getByLabelText("Button prop suggestions")).toBeInTheDocument();
  });

  it("counts insertion checkpoints in StrictMode", async () => {
    const user = userEvent.setup();
    render(
      <StrictMode>
        <LiveCodeSandboxProvider checkpointInterval={1} registry={registry} scope={{ Button, Card, IconButton, Link }} storageKey="strict" />
      </StrictMode>,
    );
    await user.click(screen.getByRole("button", { name: /^Button\b/ }));
    expect(screen.getAllByRole("button", { name: /^Restore 1 insertions/ })).toHaveLength(1);
  });

  it("marks the restored checkpoint", async () => {
    const user = userEvent.setup();
    renderSandbox("pressed", 1);
    await user.click(screen.getByRole("button", { name: /^Button\b/ }));
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(editorText()).toBe("");
    await user.click(screen.getByRole("button", { name: /^Restore 1 insertions/ }));
    expect(editorText()).toContain("Save</Button>");
    expect(screen.getByRole("button", { name: /^Restore 1 insertions/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps preview state when a parent passes an equal inline scope", async () => {
    const user = userEvent.setup();
    const Counter = () => {
      const [count, setCount] = useState(0);
      return <button onClick={() => setCount(count + 1)} type="button">Count {count}</button>;
    };
    const sandbox = () => (
      <LiveCodeSandboxProvider initialCode="<Counter />" registry={registry} scope={{ Counter }} storageKey="inline-scope" />
    );
    const view = render(sandbox());
    await user.click(await screen.findByRole("button", { name: "Count 0" }));
    view.rerender(sandbox());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByRole("button", { name: "Count 1" })).toBeInTheDocument();
  });

  it("clears a failed Run message when the draft changes, and keeps focus on Run", async () => {
    const user = userEvent.setup();
    renderSandbox("stale-message");
    await user.click(screen.getByRole("textbox"));
    await user.keyboard("<Missing />");
    await user.click(screen.getByRole("button", { name: "Run code" }));
    expect(await screen.findByText(/Preview was not updated:.*Missing is not defined/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run code" })).toHaveFocus();

    await user.click(screen.getByRole("textbox"));
    await user.keyboard("x");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("moves focus somewhere useful when a control removes itself", async () => {
    const user = userEvent.setup();
    renderSandbox("focus", 1);
    await user.click(screen.getByRole("button", { name: /^Button\b/ }));
    await user.click(screen.getByRole("button", { name: "Add advancedProp prop" }));
    await user.click(screen.getAllByRole("button", { name: /^Delete 1 insertions/ })[0]!);
    await waitFor(() => expect(screen.getByRole("button", { name: /^Restore 1 insertions/ })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Close notification" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Run code" })).toHaveFocus());

    await user.click(screen.getByRole("button", { name: /^Delete 1 insertions/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Run code" })).toHaveFocus());
  });

  it("reports the draft's own error when the saved preview is broken too", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("two-errors", JSON.stringify({
      ...createDefaultStorage("<Missing />"),
      lastSuccessfulCode: "<Gone />",
    }));
    renderSandbox("two-errors");
    await screen.findByText(/Gone is not defined/);
    await user.click(screen.getByRole("button", { name: "Run code" }));
    await screen.findByText(/Preview was not updated:.*Missing is not defined/);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText(/Preview was not updated:.*Missing is not defined/)).toBeInTheDocument();
  });

  it("announces the same invalid draft again on the next Run", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem("repeat-invalid", JSON.stringify({ ...createDefaultStorage(), code: "<Card" }));
    renderSandbox("repeat-invalid");
    await user.click(screen.getByRole("button", { name: "Run code" }));
    const first = screen.getByRole("alert");
    await user.click(screen.getByRole("button", { name: "Run code" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Preview was not run");
    expect(screen.getByRole("alert")).not.toBe(first);
  });

  it("saves a draft again after a failed write", async () => {
    const user = userEvent.setup();
    renderSandbox("retry-write");
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    await user.click(screen.getByRole("button", { name: /^Card\b/ }));
    expect(await screen.findByText(/Sandbox storage is full/)).toBeInTheDocument();
    expect(() => addStoryToSandboxStorage({ storageKey: "retry-write", code: "<Link />", storyName: "Link" }))
      .toThrow("could not be saved");
    setItem.mockRestore();
    act(() => window.dispatchEvent(new Event("pagehide")));
    expect(safeParseStorage(window.localStorage.getItem("retry-write")).code).toBe("<Card />");
  });

  it("saves pending edits on unmount", async () => {
    const user = userEvent.setup();
    const view = renderSandbox("unmount-flush");
    await user.click(screen.getByRole("button", { name: /^Card\b/ }));
    view.unmount();
    expect(safeParseStorage(window.localStorage.getItem("unmount-flush")).code).toBe("<Card />");
  });

  it("protects unreadable data and writes nothing extra when the storage key changes", async () => {
    window.localStorage.setItem("readable", JSON.stringify(createDefaultStorage("<Card />")));
    window.localStorage.setItem("unreadable", "not-json");
    window.localStorage.setItem("other", JSON.stringify(createDefaultStorage("<Link />")));
    const sandbox = (storageKey: string) => (
      <LiveCodeSandboxProvider registry={registry} scope={{ Button, Card, IconButton, Link }} storageKey={storageKey} />
    );
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const view = render(sandbox("readable"));
    for (const key of ["unreadable", "other"]) {
      view.rerender(sandbox(key));
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    view.unmount();
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
    expect(window.localStorage.getItem("unreadable")).toBe("not-json");
  });

  it("starts over without writing when another tab clears storage", async () => {
    window.localStorage.setItem("cleared", "not-json");
    const user = userEvent.setup();
    renderSandbox("cleared");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    window.localStorage.clear();
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
    await user.click(screen.getByRole("button", { name: /^Card\b/ }));
    act(() => window.dispatchEvent(new Event("pagehide")));
    expect(safeParseStorage(window.localStorage.getItem("cleared")).code).toBe("<Card />");
  });

  it("ignores changes to sessionStorage", () => {
    window.localStorage.setItem("session-event", JSON.stringify(createDefaultStorage("<Card />")));
    renderSandbox("session-event");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null, storageArea: window.sessionStorage }));
    });
    expect(editorText()).toBe("<Card />");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null, storageArea: window.localStorage }));
    });
    expect(editorText()).toBe("");
  });

  it("does not write an older state back when the page closes during a sync", () => {
    renderSandbox("close-during-sync");
    const newer = JSON.stringify(createDefaultStorage("<Link />"));
    window.localStorage.setItem("close-during-sync", newer);
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "close-during-sync", newValue: newer }));
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(window.localStorage.getItem("close-during-sync")).toBe(newer);
  });
});
