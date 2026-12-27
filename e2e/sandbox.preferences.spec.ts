import { expect, test } from "@playwright/test";
import { openSandbox } from "./helpers";

test("respects dark, reduced-motion, forced-color, and RTL preferences", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "active", reducedMotion: "reduce" });
  await openSandbox(page);

  await expect.poll(() => page.evaluate(() => ({
    dark: matchMedia("(prefers-color-scheme: dark)").matches,
    forced: matchMedia("(forced-colors: active)").matches,
    reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
  }))).toEqual({ dark: true, forced: true, reduced: true });

  await page.locator("html").evaluate((element) => { element.dir = "rtl"; });
  await page.getByRole("button", { name: /^Button\b/ }).click();
  const sidebarTabs = page.getByRole("tablist", { name: "Sandbox sidebar views" });
  await sidebarTabs.getByRole("tab", { name: "Props" }).press("ArrowRight");
  await expect(sidebarTabs.getByRole("tab", { name: "Components" })).toBeFocused();
  await expect(page.getByRole("region", { name: "Live code sandbox" })).toBeVisible();
});

test("hides invalid registry entries and reports the configuration failure", async ({ page }) => {
  await openSandbox(page, "/iframe.html?id=tools-live-sandbox--invalid-registry&viewMode=story");

  await expect(page.getByRole("alert")).toContainText(
    "Sandbox registry hid 2 invalid component entries.",
  );
  await expect(page.getByRole("button", { name: /^Button\b/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Missing" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Unsafe" })).toHaveCount(0);
  await expect(page.locator("vite-error-overlay, #webpack-dev-server-client-overlay")).toHaveCount(0);
});

test("names the component list by what it shows", async ({ page }) => {
  await openSandbox(page);
  // The visible description is part of the name, so speech control and screen readers match the screen.
  await expect(page.getByRole("button", { name: "Badge Compact status label.", exact: true })).toBeVisible();
  // Every example category is too small to name, so there is nothing to filter by.
  await expect(page.getByRole("group", { name: "Component groups" })).toHaveCount(0);
});

test("keeps notifications inside the workspace at Storybook's default height", async ({ page }) => {
  await page.setViewportSize({ width: 1140, height: 560 });
  await openSandbox(page);
  await page.getByRole("button", { name: /^Button\b/ }).click();
  await page.getByRole("button", { name: "Run code" }).click();

  const workspace = await page.getByRole("region", { name: "Live code sandbox" }).boundingBox();
  const notification = await page.locator(".sb-live-code-sandbox__toast").boundingBox();
  if (!workspace || !notification) throw new Error("The workspace or its notification is not visible.");
  expect(notification.x + notification.width).toBeLessThan(workspace.x + workspace.width);
  expect(notification.y + notification.height).toBeLessThan(workspace.y + workspace.height);
});
