import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

test.use({ baseURL: "http://localhost:3000", viewport: { width: 1440, height: 900 } });

const screenshotDirectory = join(process.cwd(), "artifacts", "screenshots");
const authoritativeRunId = /^RUN-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function gotoHydrated(page: Page, path: string) {
  const statePromise = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/state" && response.request().method() === "GET");
  await page.goto(path);
  const response = await statePromise;
  expect(response.ok()).toBeTruthy();
  await response.finished();
  await page.evaluate(() => new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

function waitForApi(page: Page, path: string, method = "POST") {
  return page.waitForResponse((response) =>
    new URL(response.url()).pathname === path && response.request().method() === method);
}

async function capture(page: Page, fileName: string) {
  const path = join(screenshotDirectory, fileName);
  await mkdir(dirname(path), { recursive: true });
  const toast = page.locator(".toast");
  if (await toast.isVisible()) await expect(toast).toBeHidden({ timeout: 5_000 });
  await page.evaluate(async () => {
    document.documentElement.style.setProperty("scroll-behavior", "auto", "important");
    document.documentElement.style.setProperty("overflow-anchor", "none");
    document.body.style.setProperty("scroll-behavior", "auto", "important");
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    const sidebar = document.querySelector<HTMLElement>(".sidebar");
    if (sidebar) sidebar.scrollTop = 0;
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    document.documentElement.style.removeProperty("scroll-behavior");
    document.documentElement.style.removeProperty("overflow-anchor");
    document.body.style.removeProperty("scroll-behavior");
  });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  const topbar = await page.locator(".topbar").boundingBox();
  const sidebar = await page.locator(".sidebar").boundingBox();
  expect(topbar?.y, `${fileName} topbar position`).toBe(0);
  expect(sidebar?.y, `${fileName} sidebar position`).toBe(0);
  await expect(page.locator(".brand"), `${fileName} brand`).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".topbar-kicker"), `${fileName} topbar kicker`).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path, animations: "disabled" });
  const png = await readFile(path);
  expect(png.readUInt32BE(16), `${fileName} width`).toBe(1440);
  expect(png.readUInt32BE(20), `${fileName} height`).toBe(900);
}

async function expectNoBrokenImages(page: Page) {
  const brokenImages = await page.locator("img").evaluateAll((images) => images
    .filter((image): image is HTMLImageElement => image instanceof HTMLImageElement)
    .filter((image) => !image.complete || image.naturalWidth === 0)
    .map((image) => image.currentSrc || image.getAttribute("src") || "unnamed image"));
  expect(brokenImages).toEqual([]);
}

test("capture the eight populated browser-verification screens", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const runtimeErrors: string[] = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") runtimeErrors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.status() >= 400) runtimeErrors.push(`HTTP ${response.status()} ${response.url()}`);
  });

  await gotoHydrated(page, "/");
  await expect(page.getByTestId("command-center")).toBeVisible();
  await capture(page, "01-command-center.png");

  await gotoHydrated(page, "/capture");
  await expect(page.getByTestId("capture-workspace")).toBeVisible();
  await page.getByRole("button", { name: "Restart" }).click();
  const interviewPersistence = waitForApi(page, "/api/interviews");
  const interviewAnalysis = waitForApi(page, "/api/ai/interview");
  await page.getByLabel("Interview response").fill("Retail savings pricing is administered by the bank. The middle pass-through estimate is 0.62, with a two-month convergence lag.");
  await page.getByRole("button", { name: "Send response" }).click();
  expect((await interviewPersistence).ok()).toBeTruthy();
  expect((await interviewAnalysis).ok()).toBeTruthy();
  await expect(page.getByText("Question 2 of 17")).toBeVisible();
  await expect(page.getByTestId("ai-proposal-0")).toBeVisible();
  const informationalProposal = page.locator('[data-testid^="ai-proposal-"]').filter({ hasText: "priceSetter" });
  await expect(informationalProposal).toContainText("Informational · not consumed by engine");
  const informationalPersistence = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/assumptions"
      && ["POST", "PATCH"].includes(response.request().method()));
  await informationalProposal.getByRole("button", { name: "Mark unknown" }).click();
  expect((await informationalPersistence).ok()).toBeTruthy();
  await capture(page, "02-capture-workspace.png");

  const navigation = page.locator('aside[aria-label="Primary navigation"]');
  await navigation.locator('a[href="/hypotheses"]').click();
  await expect(page.getByTestId("hypothesis-book")).toBeVisible();
  await expect(page.locator('tr[data-testid^="hypothesis-"]').filter({ hasText: "Price setter" })).toContainText("unknown");
  await capture(page, "03-hypothesis-book.png");

  await navigation.locator('a[href="/scenarios"]').click();
  await page.getByTestId("scenario-narrative").fill(
    "Rapid easing cuts policy rates by 150 basis points over six months while deposit competition remains intense for another quarter and mortgage prepayments rise.",
  );
  const interpretationResponse = waitForApi(page, "/api/ai/scenario");
  await page.getByTestId("interpret-scenario").click();
  expect((await interpretationResponse).ok()).toBeTruthy();
  await page.getByRole("button", { name: "Confirm all current paths" }).click();
  await page.getByTestId("confirm-calculation-assumptions").click();
  await expect(page.getByTestId("run-scenario")).toBeEnabled();
  await capture(page, "04-scenario-studio.png");

  const runPersistence = waitForApi(page, "/api/runs");
  const narrativeGeneration = waitForApi(page, "/api/ai/narrative");
  await page.getByTestId("run-scenario").click();
  const runResponse = await runPersistence;
  expect(runResponse.status()).toBe(201);
  const persisted = await runResponse.json() as { output: { run: { id: string } } };
  expect(persisted.output.run.id).toMatch(authoritativeRunId);
  expect((await narrativeGeneration).ok()).toBeTruthy();
  await expect(page.getByTestId("outcomes-workspace").getByText(`${persisted.output.run.id} complete`, { exact: true })).toBeVisible();
  await expect(page.getByTestId("executive-narrative")).toContainText("Calculated facts selected by AI");
  await capture(page, "05-outcomes.png");
  await page.getByTestId("scenario-copilot-launcher").click();
  const copilotPanel = page.getByTestId("scenario-copilot-panel");
  await expect(copilotPanel).toBeVisible();
  const copilotResponse = waitForApi(page, "/api/ai/copilot");
  await copilotPanel.getByRole("button", { name: "What is the decision takeaway?" }).first().click();
  expect((await copilotResponse).ok()).toBeTruthy();
  await expect(copilotPanel.getByText("What drives the result", { exact: true })).toBeVisible();
  await capture(page, "08-scenario-copilot.png");
  await page.keyboard.press("Escape");
  await expect(copilotPanel).toBeHidden();
  const heatmap = page.getByRole("table", { name: "Calculated product by scenario factor NII impacts" });
  await expect(heatmap).toBeVisible();
  await expect(heatmap.getByRole("rowheader")).toHaveCount(6);
  const heatmapScroller = heatmap.locator("..");
  const heatmapLayout = await heatmapScroller.evaluate((element) => ({
    overflowX: getComputedStyle(element).overflowX,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }));
  expect(heatmapLayout.overflowX).toBe("auto");
  expect(heatmapLayout.scrollWidth).toBeGreaterThanOrEqual(heatmapLayout.clientWidth);
  expect(heatmapLayout.scrollHeight).toBeLessThanOrEqual(heatmapLayout.clientHeight + 1);
  await testInfo.attach("05-outcomes-heatmap-detail", {
    body: await heatmapScroller.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });

  const calibrationResponse = waitForApi(page, "/api/ai/calibration");
  await navigation.locator('a[href="/backtest"]').click();
  expect((await calibrationResponse).ok()).toBeTruthy();
  await expect(page.getByTestId("backtest-lab")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Controlled calibration review" })).toBeVisible();
  await capture(page, "06-backtest-lab.png");

  await page.getByRole("link", { name: /Open executive brief/ }).click();
  await expect(page.getByTestId("executive-brief")).toBeVisible();
  await capture(page, "07-executive-brief.png");

  await expectNoBrokenImages(page);
  expect(runtimeErrors).toEqual([]);
});
