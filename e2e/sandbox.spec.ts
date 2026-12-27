import { expect, test } from "@playwright/test";
import {
  editor,
  failSandboxBrowserApi,
  failSandboxStorage,
  openSandbox,
  preview,
  sandboxStorageKey,
  seedSandboxStorage,
} from "./helpers";

test("keeps drafts explicit and restores the last good preview after an error", async ({ page }) => {
  await openSandbox(page);

  await editor(page).fill('<Button label="Draft only" variant="primary" />');
  await expect(preview(page).getByRole("button", { name: "Draft only" })).toHaveCount(0);

  await page.getByRole("button", { name: "Run code" }).click();
  await expect(preview(page).getByRole("button", { name: "Draft only" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("Preview updated.");

  await editor(page).fill("<MissingComponent />");
  await page.getByRole("button", { name: "Run code" }).click();

  await expect(page.locator('.sb-live-code-sandbox__toast[role="alert"]')).toContainText(
    /Preview was not updated: ReferenceError:.*MissingComponent/,
  );
  await expect(preview(page).getByRole("button", { name: "Draft only" })).toBeVisible();
});

test("supports fallback search, tabs, and modal keyboard behavior", async ({ page }) => {
  await openSandbox(page);

  await page.getByRole("searchbox", { name: "Search components" }).fill("Button");
  await expect(editor(page)).not.toContainText("Button");
  await page.getByRole("button", { name: /^Button\b/ }).press("Enter");
  await expect(editor(page)).toContainText("<Button");
  await expect(editor(page)).toBeFocused();

  const sidebarTabs = page.getByRole("tablist", { name: "Sandbox sidebar views" });
  const propsTab = sidebarTabs.getByRole("tab", { name: "Props" });
  const componentsTab = sidebarTabs.getByRole("tab", { name: "Components" });
  await expect(propsTab).toHaveAttribute("aria-selected", "true");
  const propsPanelId = await propsTab.getAttribute("aria-controls");
  expect(propsPanelId).toBeTruthy();
  await expect(page.locator(`[id="${propsPanelId}"]`)).toHaveAttribute("role", "tabpanel");

  await propsTab.press("ArrowLeft");
  await expect(componentsTab).toBeFocused();
  await expect(componentsTab).toHaveAttribute("aria-selected", "true");

  const settingsTrigger = page.getByRole("button", { name: "History settings" });
  await settingsTrigger.click();
  const dialog = page.getByRole("dialog", { name: "History settings" });
  const interval = dialog.getByRole("spinbutton", { name: "Checkpoint interval" });
  await expect(interval).toBeFocused();
  await interval.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Save" })).toBeFocused();
  await dialog.getByRole("button", { name: "Save" }).press("Tab");
  await expect(interval).toBeFocused();
  await interval.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(settingsTrigger).toBeFocused();
});

test("persists successful code across reloads", async ({ page }) => {
  await openSandbox(page);
  const code = '<Button label="Persisted preview" variant="secondary" />';

  await editor(page).fill(code);
  await page.getByRole("button", { name: "Run code" }).click();
  await expect(preview(page).getByRole("button", { name: "Persisted preview" })).toBeVisible();
  await page.reload();

  await expect(editor(page)).toContainText(code);
  await expect(preview(page).getByRole("button", { name: "Persisted preview" })).toBeVisible();
});

test("synchronizes drafts and successful previews between pages", async ({ context, page }) => {
  await openSandbox(page);
  const secondPage = await context.newPage();
  await openSandbox(secondPage);
  const code = '<Button label="Synchronized preview" variant="quiet" />';

  await editor(page).fill(code);
  await expect(editor(secondPage)).toContainText(code);
  await expect(preview(secondPage).getByRole("button", { name: "Synchronized preview" })).toHaveCount(0);

  await page.getByRole("button", { name: "Run code" }).click();
  await expect(preview(page).getByRole("button", { name: "Synchronized preview" })).toBeVisible();
  await expect(preview(secondPage).getByRole("button", { name: "Synchronized preview" })).toBeVisible();
});

test("keeps the workspace usable when sandbox storage is blocked", async ({ page }) => {
  await failSandboxStorage(page, "blocked");
  await openSandbox(page);

  await expect(page.getByRole("alert")).toContainText(
    /Sandbox storage is unavailable; (?:changes will not persist|recent changes were not persisted)\./,
  );
  await editor(page).fill('<Button label="Blocked storage draft" />');
  await page.getByRole("button", { name: "Run code" }).click();

  await expect(preview(page).getByRole("button", { name: "Blocked storage draft" })).toBeVisible();
});

test("keeps quota-limited drafts in memory and reports the persistence failure", async ({ page }) => {
  await failSandboxStorage(page, "quota");
  await openSandbox(page);

  await editor(page).fill('<Button label="Quota-limited draft" />');
  await expect(page.getByRole("alert")).toContainText(
    "Sandbox storage is full; recent changes were not persisted.",
  );
  await page.getByRole("button", { name: "Run code" }).click();

  await expect(preview(page).getByRole("button", { name: "Quota-limited draft" })).toBeVisible();
});

test("migrates a legacy browser payload before persisting it", async ({ page }) => {
  const code = '<Button label="Migrated preview" variant="secondary" />';
  await seedSandboxStorage(page, {
    version: 1,
    code,
    cursor: code.length,
    lastSuccessfulCode: code,
    checkpoints: [],
  });
  await openSandbox(page);

  await expect(editor(page)).toContainText(code);
  await expect(preview(page).getByRole("button", { name: "Migrated preview" })).toBeVisible();
  await expect.poll(() => page.evaluate((storageKey) => {
    const raw = window.localStorage.getItem(storageKey);
    return raw ? JSON.parse(raw).version : null;
  }, sandboxStorageKey)).toBe(3);
});

test("reports clipboard failures without claiming the composition was copied", async ({ page }) => {
  await failSandboxBrowserApi(page, "clipboard");
  await openSandbox(page);

  await page.getByRole("button", { name: "Copy code" }).click();

  await expect(page.getByRole("alert")).toContainText(
    "Copy failed. Select the code in the editor and copy it manually.",
  );
  await expect(page.getByRole("status")).toBeEmpty();
});

test("reports fullscreen failures and keeps the workspace operable", async ({ page }) => {
  await failSandboxBrowserApi(page, "fullscreen");
  await openSandbox(page);

  await page.getByRole("button", { name: "Fullscreen" }).click();

  await expect(page.getByRole("alert")).toContainText(
    "Fullscreen failed. Check browser permissions and try again.",
  );
  await expect(page.getByRole("region", { name: "Live code sandbox" })).toBeVisible();
});

test("types without losing text while a second tab is open", async ({ context, page }) => {
  await openSandbox(page);
  const secondPage = await context.newPage();
  await openSandbox(secondPage);
  await page.bringToFront();
  const text = "The quick brown fox jumps over the lazy dog";

  await editor(page).pressSequentially(text, { delay: 60 });

  await expect(editor(page)).toHaveText(text);
  await expect(editor(secondPage)).toHaveText(text);
});

test("composes with props, checkpoints, undo, and reset", async ({ page }) => {
  await openSandbox(page);
  const run = page.getByRole("button", { name: "Run code" });

  await page.getByRole("button", { name: /^Button\b/ }).click();
  await editor(page).press("ControlOrMeta+End");
  await page.getByRole("button", { name: "Choose size value" }).click();
  await page.getByRole("button", { name: "Set size to sm" }).click();
  await expect(editor(page)).toContainText(/<Button [^>]*size="sm"[^>]*\/>/);
  await run.click();
  await expect(preview(page).getByRole("button")).toBeVisible();
  await expect(run).toBeFocused();

  await editor(page).fill("Second draft");
  await editor(page).blur();
  await editor(page).fill("Third draft");
  await page.getByRole("button", { name: /^Restore Edited/ }).first().click();
  await expect(editor(page)).toHaveText("Second draft");
  await expect(preview(page).getByRole("button")).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(editor(page)).toHaveText("Third draft");

  const checkpoints = page.getByRole("button", { name: /^Restore / });
  const count = await checkpoints.count();
  await page.getByRole("button", { name: /^Delete Edited/ }).first().click();
  await expect(checkpoints).toHaveCount(count - 1);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(checkpoints).toHaveCount(count);

  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Reset" }).click();
  await expect(editor(page)).toHaveText("");
  await expect(checkpoints).toHaveCount(0);
  await page.reload();
  await expect(editor(page)).toHaveText("");
});

test("transfers a story as an unexecuted draft and reports a refused transfer", async ({ page }) => {
  await page.goto("/iframe.html?id=examples-product-ui--action-set&viewMode=story");
  await page.getByRole("button", { name: "Add to sandbox" }).click();
  await expect(page.getByRole("status")).toHaveText("Added to the sandbox.");
  await openSandbox(page);
  await expect(editor(page)).toContainText("Save changes");
  await expect(preview(page).getByRole("button")).toHaveCount(0);

  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ version: 4, code: "" })), sandboxStorageKey);
  await page.goto("/iframe.html?id=examples-product-ui--action-set&viewMode=story");
  await page.getByRole("button", { name: "Add to sandbox" }).click();
  await expect(page.getByRole("status")).toHaveText("Not added: Saved sandbox data cannot be read.");
});

test("lets the keyboard leave the editor", async ({ page }) => {
  await openSandbox(page);
  await editor(page).focus();
  await expect(page.getByText("Press Escape, then Tab, to leave the editor.")).toBeVisible();
  await editor(page).press("Escape");
  await page.keyboard.press("Tab");
  await expect(editor(page)).not.toBeFocused();
});

test("never covers the line being edited", async ({ page }) => {
  await openSandbox(page);
  await editor(page).fill(Array.from({ length: 60 }, (_, index) => `Line ${index}`).join("\n"));
  await editor(page).press("ControlOrMeta+End");
  const hint = page.getByText("Press Escape, then Tab, to leave the editor.");
  await expect(hint).toBeVisible();
  await expect.poll(async () => {
    const line = await page.locator(".cm-line").last().boundingBox();
    const cover = await hint.boundingBox();
    return Boolean(line && cover && line.y + line.height <= cover.y);
  }).toBe(true);
});

test("keeps dialogs inside a small window", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await openSandbox(page);
  await page.getByRole("button", { name: "History settings" }).click();
  const box = await page.getByRole("dialog").boundingBox();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(320);
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("shows the inserted code at 400% zoom", async ({ page }) => {
  // 1280 by 1024 at 400%, the size WCAG 1.4.10 uses for reflow.
  await page.setViewportSize({ width: 320, height: 256 });
  await openSandbox(page);

  await page.getByRole("button", { name: /^Button\b/ }).click();

  await expect(editor(page)).toBeFocused();
  await expect(editor(page).locator(".cm-line").last()).toBeInViewport({ ratio: 1 });
});

test("says so when pasted code appears as text", async ({ page }) => {
  await openSandbox(page);
  const warning = page.locator('.sb-live-code-sandbox__toast[role="alert"]');

  await editor(page).fill('import { Button } from "./Button";\n\n<Button label="Pasted" />;');
  await page.getByRole("button", { name: "Run code" }).click();
  await expect(preview(page).getByRole("button", { name: "Pasted" })).toBeVisible();
  await expect(warning).toContainText("some code appears as text");

  await editor(page).fill('<Button label="Pasted" />');
  await expect(warning).toHaveCount(0);
  await page.getByRole("button", { name: "Run code" }).click();
  await expect(page.getByRole("status")).toContainText("Preview updated.");
});
