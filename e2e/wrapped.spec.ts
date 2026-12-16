import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/** Signs in after seeding enough 2026 activity for the full film. */
async function signInWithYear(page: Page) {
  await page.goto("/");
  await page.getByLabel("HackerOne username").waitFor();
  await page.evaluate(() => {
    const backend = window.__mockBackend;
    const template = backend?.reports[0];
    if (!backend || !template) throw new Error("mock backend missing");
    const months = [0, 1, 2, 2, 2, 3, 5, 7, 8, 10, 11];
    months.forEach((month, index) => {
      backend.reports.push({
        ...template,
        id: String(3000 + index),
        title: `Finding ${index}`,
        state: index % 3 === 0 ? "triaged" : index % 4 === 0 ? "duplicate" : "resolved",
        submittedAt: new Date(Date.UTC(2026, month, 3 + index, (index * 5) % 24)).toISOString(),
        program: { id: String(index), handle: index % 2 ? "acme" : "private-bank" },
        severity: {
          id: `s${index}`,
          rating: index < 2 ? "critical" : index < 5 ? "high" : "medium",
          authorType: "User",
          score: null,
          attackVector: null,
          attackComplexity: null,
          privilegesRequired: null,
          userInteraction: null,
          scope: null,
          confidentiality: null,
          integrity: null,
          availability: null,
          createdAt: null,
        },
      });
    });
  });
  await page.getByLabel("HackerOne username").fill("researcher");
  await page.getByLabel("API token").fill("valid-token");
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByRole("heading", { name: "Programs" })).toBeVisible();
}

const film = (page: Page) => page.getByRole("region", { name: "Scopedeck Wrapped 2026" });
const scene = (page: Page, name: string) => film(page).getByRole("tab", { name, exact: true });

async function playMuted(page: Page, first = "Intro") {
  // CI renders WebGL in software, so the first frame can take well over the default 5 s.
  await expect(film(page).getByRole("heading", { name: "Your 2026 on HackerOne." })).toBeVisible({
    timeout: 30_000,
  });
  await film(page).getByRole("button", { name: "Play muted" }).click();
  await expect(scene(page, first)).toHaveAttribute("aria-current", "step");
}

/** Hash navigation keeps the page, and with it the seeded mock backend. */
async function go(page: Page, hash: string) {
  await page.evaluate((target) => {
    location.hash = target;
  }, hash);
}

test.describe.configure({ timeout: 120_000 });

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
});

/**
 * Stops the film's clock so scenes never auto-advance mid-test. Without Web Audio the film keeps
 * time with `performance.now`, which Playwright's clock controls; the score's own clock it does not.
 */
async function freezeFilmClock(page: Page) {
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, "AudioContext");
    Reflect.deleteProperty(window, "webkitAudioContext");
  });
  await page.clock.install();
}

/** A control outside the start card, which stays in the DOM, inert, once playback begins. */
const control = (page: Page, label: string) =>
  film(page).locator(`button[aria-label="${label}"]:not([inert] *)`);

const fullscreenCalls = (page: Page) => page.evaluate(() => window.__mockBackend?.fullscreenCalls ?? []);

test("fills the app window and only goes native fullscreen on request", async ({ page }) => {
  await signInWithYear(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Wrapped" }).click();
  await playMuted(page);
  expect(await fullscreenCalls(page)).toEqual([]);
  const box = await film(page).boundingBox();
  expect(box).toMatchObject({ x: 0, y: 0, width: 1360, height: 860 });

  await control(page, "Enter fullscreen").click();
  await expect(control(page, "Exit fullscreen")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(film(page)).toHaveCount(0);
  expect(await fullscreenCalls(page)).toEqual([true, false]);
});

test("plays the film from the sidebar and steps through its scenes", async ({ page }) => {
  await freezeFilmClock(page);
  await signInWithYear(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Wrapped" }).click();
  await playMuted(page);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);

  await film(page).getByRole("button", { name: "Next" }).click();
  await expect(scene(page, "Reports")).toHaveAttribute("aria-current", "step");
  await expect(film(page).getByText("2 of", { exact: false })).toBeVisible();

  await film(page).getByRole("button", { name: "Previous scene" }).click();
  await expect(scene(page, "Intro")).toHaveAttribute("aria-current", "step");
  await expect(scene(page, "Reports")).not.toHaveAttribute("aria-current", "step");

  await scene(page, "Severity").click();
  await expect(scene(page, "Severity")).toHaveAttribute("aria-current", "step");

  await page.keyboard.press("ArrowRight");
  await expect(scene(page, "Weakness")).toHaveAttribute("aria-current", "step");
  await page.keyboard.press("ArrowLeft");
  await expect(scene(page, "Severity")).toHaveAttribute("aria-current", "step");

  await page.mouse.move(700, 380);
  await page.mouse.down();
  await page.clock.runFor(400);
  await expect(film(page).getByRole("button", { name: "Play", exact: true })).toBeAttached();
  await page.mouse.up();
  await expect(film(page).getByRole("button", { name: "Pause" })).toBeAttached();
  await expect(scene(page, "Severity")).toHaveAttribute("aria-current", "step");

  await film(page).getByRole("button", { name: "Pause" }).click();
  await expect(film(page).getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(film(page).getByRole("button", { name: "Pause" })).toBeVisible();

  await page.mouse.click(1200, 380);
  await expect(scene(page, "Weakness")).toHaveAttribute("aria-current", "step");
  await page.mouse.click(150, 380);
  await expect(scene(page, "Severity")).toHaveAttribute("aria-current", "step");

  await page.keyboard.press("Escape");
  await expect(film(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Programs" })).toBeVisible();
});

test("ends on the recap with stats, a share-safe recap and the export sheet", async ({ page }) => {
  await page.addInitScript(() => {
    class FakeRecorder extends EventTarget {
      static isTypeSupported(type: string) {
        return type === "video/webm";
      }
      state: "inactive" | "recording" = "inactive";
      mimeType = "video/webm";
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        const data = new Event("dataavailable") as Event & { data: Blob };
        data.data = new Blob([new Uint8Array([26, 69, 223, 163])], { type: "video/webm" });
        this.dispatchEvent(data);
        this.dispatchEvent(new Event("stop"));
      }
    }
    Object.defineProperty(window, "MediaRecorder", { value: FakeRecorder, configurable: true });
  });
  await signInWithYear(page);
  await go(page, "#/wrapped?scene=99");
  await playMuted(page, "Recap");
  await expect(film(page).getByRole("button", { name: "Replay" })).toBeVisible();
  await expect(film(page).getByText("reports filed")).toBeVisible();

  await film(page).getByRole("button", { name: "Copy recap" }).click();
  await expect(film(page).getByRole("button", { name: "Copied" })).toBeVisible();
  const recap = await page.evaluate(() => navigator.clipboard.readText());
  expect(recap).toContain("My 2026 on HackerOne");
  expect(recap).not.toContain("private-bank");

  await film(page).getByRole("button", { name: "Save video" }).click();
  const sheet = page.getByRole("dialog", { name: "Save your film" });
  await expect(sheet.getByRole("radio", { name: /Vertical 9:16/ })).toBeChecked();
  await sheet.getByRole("radio", { name: /Wide 16:9/ }).check({ force: true });
  await expect(sheet.getByRole("radio", { name: /Wide 16:9/ })).toBeChecked();
  const programs = sheet.getByRole("checkbox", { name: "Include program names" });
  await expect(programs).not.toBeChecked();
  await programs.check();
  await expect(sheet.getByText(/disclosure rules/)).toBeVisible();

  for (let press = 0; press < 12; press += 1) {
    await page.keyboard.press(press % 3 === 0 ? "Shift+Tab" : "Tab");
    expect(await sheet.evaluate((card) => card.contains(document.activeElement))).toBe(true);
  }

  await sheet.getByRole("button", { name: "Render video" }).click();
  const rendering = page.getByRole("dialog", { name: "Rendering" });
  await expect(rendering.locator("canvas")).toBeAttached();
  // The chrome is hidden while recording, so look past the accessibility filter.
  await expect(
    film(page).getByRole("tab", { name: "Intro", exact: true, includeHidden: true }),
  ).toHaveAttribute("aria-current", "step");
  await rendering.getByRole("button", { name: "Stop" }).click();
  await expect(rendering).toHaveCount(0);

  await scene(page, "Recap").click();
  await film(page).getByRole("button", { name: "Copy recap" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("private-bank");
});

test("opens from the seasonal banner and remembers a dismissal", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-16T12:00:00"));
  await signInWithYear(page);
  const banner = page.getByRole("region", { name: "Your 2026 Wrapped" });
  await expect(banner).toContainText("Your 2026 Wrapped is ready");
  await banner.getByRole("button", { name: "Open" }).click();
  await expect(film(page).getByRole("heading", { name: "Your 2026 on HackerOne." })).toBeVisible();
  expect(page.url()).toContain("year=2026");
  await film(page).getByRole("button", { name: "Close Wrapped" }).click();

  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "Dismiss" }).click();
  await expect(banner).toHaveCount(0);
  await signInWithYear(page);
  await expect(page.getByRole("region", { name: "Your 2026 Wrapped" })).toHaveCount(0);
});

test("opens from the command palette", async ({ page }) => {
  await signInWithYear(page);
  await page.keyboard.press("Control+k");
  await page.getByRole("option", { name: "Open Wrapped" }).click();
  await expect(film(page).getByRole("heading", { name: "Your 2026 on HackerOne." })).toBeVisible();
});

test("still plays without WebGL", async ({ page }) => {
  await page.addInitScript(() => {
    const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext")?.value as (
      this: HTMLCanvasElement,
      type: string,
      options?: unknown,
    ) => unknown;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      configurable: true,
      value(this: HTMLCanvasElement, type: string, options?: unknown) {
        if (type.startsWith("webgl")) return null;
        return original.call(this, type, options);
      },
    });
  });
  await signInWithYear(page);
  await go(page, "#/wrapped");
  await expect(film(page).getByText("This film needs WebGL")).toBeVisible();
  await playMuted(page);
  await expect(film(page).getByRole("heading", { level: 2 })).toContainText("@researcher");
  await film(page).getByRole("button", { name: "Next" }).click();
  await expect(scene(page, "Reports")).toHaveAttribute("aria-current", "step");
});
