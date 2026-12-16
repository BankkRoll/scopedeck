import type { Page } from "@playwright/test";
import { expect, signIn, test } from "./fixtures";

async function pick(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: option }).click();
}

test("onboarding rejects bad credentials, then connects with a valid token", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Connect your HackerOne API token" })).toBeVisible();
  await page.getByLabel("HackerOne username").fill("researcher");
  await page.getByLabel("API token").fill("wrong-token");
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByRole("alert")).toContainText("HackerOne rejected your API credentials");

  await signIn(page);
  await expect(page.getByRole("link", { name: "researcher" })).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("browses a program, its scope, exclusions and sanitized policy", async ({ signedIn: page }) => {
  await page.getByRole("region", { name: "Programs" }).getByText("Acme Corp").click();
  await expect(page.getByRole("heading", { name: "Acme Corp", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Policy", selected: true })).toBeVisible();
  await page.getByRole("tab", { name: /Scope/ }).click();
  await expect(page.getByText("api.acme.com")).toBeVisible();
  await expect(page.getByText("legacy.acme.com")).toBeHidden();
  await expect(page.getByText("New", { exact: true })).toBeVisible();

  await page.getByRole("switch", { name: "Only assets accepting submissions" }).click();
  await expect(page.getByText("legacy.acme.com")).toBeVisible();

  await page.getByRole("tab", { name: /Exclusions/ }).click();
  await expect(page.getByText("Clickjacking")).toBeVisible();

  await page.getByRole("tab", { name: "Policy" }).click();
  await expect(page.getByRole("heading", { name: "Acme Corp policy" })).toBeVisible();
  await expect(page.locator("script", { hasText: "alert(1)" })).toHaveCount(0);
});

test("composes a report, reviews the exact payload and submits it", async ({ signedIn: page }) => {
  await page.getByRole("link", { name: "New report" }).click();
  await expect(page.getByRole("heading", { name: "Submit vulnerability report" })).toBeVisible();
  await pick(page, "Program", "Acme Corp");
  await expect(page.getByRole("combobox", { name: "Asset", exact: true })).toBeEnabled();
  await page.getByRole("combobox", { name: "Asset", exact: true }).click();
  await expect(page.getByRole("option", { name: "legacy.acme.com" })).toHaveCount(0);
  await page.getByRole("option", { name: "api.acme.com" }).click();
  await pick(page, "Weakness", "Insecure Direct Object Reference (IDOR)");

  await expect(page.getByRole("radio", { name: "Submit report with severity" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.getByLabel("Calculation method").click();
  await page.getByRole("option", { name: "Manual" }).click();
  await page.getByRole("radiogroup", { name: "Rating" }).getByRole("radio", { name: "High" }).click();
  await expect(page.getByText(/^Expected reward/)).toHaveText(/\$2,500\s*–\s*\$5,000/);

  await page.getByRole("textbox", { name: "Title", exact: true }).fill("IDOR on invoice export");
  await page.getByRole("textbox", { name: "Description" }).fill("1. Request /invoices/2 as user 1");
  await page.getByRole("textbox", { name: "Impact" }).fill("Any user can read **every** invoice.");
  const impactEditor = page.getByRole("tablist", { name: "Impact editor" });
  await impactEditor.getByRole("tab", { name: "Preview" }).click();
  await expect(page.getByRole("tabpanel", { name: "Preview" }).locator("strong")).toHaveText("every");

  const review = page.getByRole("region", { name: "Submit your report" });
  await expect(review.getByText("IDOR on invoice export")).toBeVisible();
  await review.getByRole("button", { name: "Submit report" }).click();
  await expect(page.getByText("Confirm the finding is not in the excluded category.")).toBeVisible();
  await page.getByRole("checkbox", { name: /Clickjacking/ }).check();

  await review.getByRole("button", { name: "Submit report" }).click();
  const dialog = page.getByRole("dialog", { name: "Review and submit" });
  await expect(dialog.getByRole("region", { name: "Attention required" })).toHaveCount(0);
  await expect(dialog.locator("pre")).toContainText('"team_handle": "acme"');
  await expect(dialog.locator("pre")).toContainText('"structured_scope_id": 1');
  await expect(dialog.locator("pre")).toContainText('"weakness_id": 60');
  await expect(dialog.locator("pre")).toContainText('"severity_rating": "high"');

  const submit = dialog.getByRole("button", { name: "Submit report" });
  await expect(submit).toBeDisabled();
  await dialog.getByRole("checkbox", { name: /I reviewed exactly what will be sent/ }).check();
  await submit.click();

  await expect(page.getByRole("heading", { name: "IDOR on invoice export" })).toBeVisible();
  const submitted = await page.evaluate(() => window.__mockBackend?.submitted.length);
  expect(submitted).toBe(1);
});

test("requires the title, description and impact, and asks for attention without an asset", async ({
  signedIn: page,
}) => {
  await page.goto("/#/compose?program=acme");
  await expect(page.getByRole("combobox", { name: "Asset", exact: true })).toBeEnabled();
  const review = page.getByRole("region", { name: "Submit your report" });
  await review.getByRole("button", { name: "Submit report" }).click();
  await expect(page.getByText("Title is required.")).toBeVisible();
  await expect(page.getByText("Description is required.")).toBeVisible();
  await expect(page.getByText("Impact is required.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("radio", { name: "Submit report without severity" }).click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Open redirect on login");
  await page.getByRole("textbox", { name: "Description" }).fill("Visit /login?next=//evil.example");
  await page.getByRole("textbox", { name: "Impact" }).fill("Phishing from a trusted origin.");
  await page.getByRole("checkbox", { name: /Clickjacking/ }).check();
  await review.getByRole("button", { name: "Submit report" }).click();

  const dialog = page.getByRole("dialog", { name: "Review and submit" });
  await expect(dialog.getByRole("region", { name: "Attention required" })).toContainText(
    "You have not selected the asset for this report.",
  );
  await expect(dialog.locator("pre")).not.toContainText("severity_rating");
  const submit = dialog.getByRole("button", { name: "Submit report" });
  await dialog.getByRole("checkbox", { name: /I reviewed exactly what will be sent/ }).check();
  await expect(submit).toBeDisabled();
  await dialog.getByRole("checkbox", { name: /could impact my reputation points/ }).check();
  await expect(submit).toBeEnabled();
});

test("applies a report template only after confirming it replaces written content", async ({
  signedIn: page,
}) => {
  await page.goto("/#/compose?program=acme");
  await pick(page, "Weakness", "Cross-site Scripting (XSS) - Stored");
  await page.getByRole("textbox", { name: "Impact" }).fill("My own impact statement");

  await page.getByRole("combobox", { name: "Report template" }).click();
  await expect(page.getByRole("group", { name: "Suggested for this weakness" })).toContainText(
    "Cross-site scripting",
  );
  await page.getByRole("option", { name: "Cross-site scripting" }).click();
  await expect(page.getByText("Applying this template will replace the report's impact.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Impact" })).toHaveText("My own impact statement");
  await page.getByRole("button", { name: "Apply template" }).click();
  await expect(page.getByRole("textbox", { name: "Description" })).toContainText("## Steps to reproduce");
  await expect(page.getByText("Please replace all the [square] sections")).toBeVisible();
});

test("imports a finding from JSON and flags fields it cannot match", async ({ signedIn: page }) => {
  await page.goto("/#/compose?program=acme");
  await expect(page.getByRole("combobox", { name: "Asset", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Import JSON" }).click();
  await page.getByLabel(/Drop a .json file/).fill(
    JSON.stringify({
      schemaVersion: 1,
      title: "SSRF via webhook URL",
      asset: "https://hooks.example.net",
      weakness: { cwe: "CWE-918" },
      severity: "critical",
      steps: ["Set the webhook to http://169.254.169.254/"],
      impact: "Cloud credentials exposure.",
    }),
  );
  const fields = page.getByRole("list", { name: "Fields that need attention" });
  await expect(fields).toContainText("not in this program's scope");
  await expect(fields).toContainText("not one of this program's weaknesses");
  await page.getByRole("button", { name: "Import with flagged fields" }).click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue("SSRF via webhook URL");
});

test("scores CVSS into the report and drafts with the assistant after consent", async ({
  signedIn: page,
}) => {
  await page.evaluate(() => {
    if (window.__mockBackend)
      window.__mockBackend.ai = { ...window.__mockBackend.ai, enabled: true, hasKey: true };
  });
  await page.getByRole("link", { name: "New report" }).click();
  await pick(page, "Program", "Acme Corp");

  const severity = page.getByRole("region", { name: "Severity (optional)" });
  await expect(page.getByLabel("Calculation method")).toHaveText("CVSS 4.0");
  await page.getByLabel("Calculation method").click();
  await page.getByRole("option", { name: "CVSS 3.1" }).click();
  const metrics = [
    ["Attack vector", "Network"],
    ["Attack complexity", "Low"],
    ["Privileges required", "None"],
    ["User interaction", "None"],
    ["Scope", "Unchanged"],
    ["Confidentiality", "High"],
    ["Integrity", "High"],
    ["Availability", "High"],
  ] as const;
  for (const [metric, choice] of metrics) {
    await severity
      .getByRole("radiogroup", { name: metric })
      .getByRole("radio", { name: choice, exact: true })
      .click();
  }
  await expect(severity.getByText("9.8")).toBeVisible();
  const vector = "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H";
  await expect(page.getByRole("textbox", { name: "Description" })).toContainText(vector);
  await expect(page.getByRole("region", { name: "Submit your report" })).toContainText("Critical");

  await severity.getByRole("radio", { name: "Submit report without severity" }).click();
  await expect(page.getByRole("textbox", { name: "Description" })).not.toContainText(vector);

  await page.getByRole("button", { name: "Assistant" }).click();
  const assistant = page.getByRole("dialog", { name: "Assistant" });
  await expect(assistant.getByText(/forbid sharing/)).toBeVisible();
  await assistant.getByRole("button", { name: "Allow for Acme Corp" }).click();
  await assistant.getByLabel("Notes").fill("bio renders html, img onerror fires for admins");
  await assistant.getByRole("button", { name: "Write draft" }).click();
  await assistant.getByRole("button", { name: "Apply" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
    "Stored XSS in profile bio runs script in the admin user list",
  );
});

test("offers only the program's severity methods and scores CVSS 4.0", async ({ signedIn: page }) => {
  await page.getByRole("link", { name: "New report" }).click();
  await pick(page, "Program", "Globex");
  await expect(page.getByText("This program asks for signal 10 or higher; yours is 7.")).toBeVisible();
  await expect(page.getByText("This program has required custom fields")).toBeVisible();

  const severity = page.getByRole("region", { name: "Severity (optional)" });
  const method = page.getByLabel("Calculation method");
  await expect(method).toHaveText("CVSS 4.0");
  await method.click();
  await expect(page.getByRole("option")).toHaveText(["CVSS 4.0", "Manual"]);
  await page.keyboard.press("Escape");
  await expect(severity.getByText("Base metrics.", { exact: false })).toBeVisible();

  const vector = "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N";
  await severity.getByLabel("Paste a vector").fill(vector);
  await expect(severity.getByText("9.3")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Description" })).toContainText(vector);
  const review = page.getByRole("region", { name: "Submit your report" });
  await expect(review).toContainText("Critical");
  await expect(review).toContainText(`9.3 · ${vector}`);

  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Account takeover via reset token");
  await page.getByRole("textbox", { name: "Impact" }).fill("Any account can be taken over.");
  await page.getByRole("checkbox", { name: /Clickjacking/ }).check();
  await review.getByRole("button", { name: "Submit report" }).click();
  await expect(page.getByText("Asset is required by this program.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await pick(page, "Asset", "api.acme.com");
  await review.getByRole("button", { name: "Submit report" }).click();
  const dialog = page.getByRole("dialog", { name: "Review and submit" });
  await expect(dialog.locator("pre")).toContainText('"severity_rating": "critical"');
  await expect(dialog.locator("pre")).toContainText(vector);
});

test("scores HackerOne's CVSS 3.0 with the asset's requirements", async ({ signedIn: page }) => {
  await page.goto("/#/compose?program=acme");
  const severity = page.getByRole("region", { name: "Severity (optional)" });
  await page.getByLabel("Calculation method").click();
  await page.getByRole("option", { name: "CVSS 3.0 HackerOne" }).click();
  await expect(severity).toContainText("With no asset selected, this is the base score.");
  const vector = "CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H";
  await severity.getByLabel("Paste a vector").fill(vector);
  await expect(severity.getByText("7.5")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Description" })).toContainText(vector);

  // api.acme.com sets availability to Low, which halves the availability impact.
  await pick(page, "Asset", "api.acme.com");
  await expect(severity).toContainText("availability Low");
  await expect(severity.getByText("5.7")).toBeVisible();
  await expect(page.getByRole("region", { name: "Submit your report" })).toContainText(`5.7 · ${vector}`);

  await page.getByLabel("Calculation method").click();
  await page.getByRole("option", { name: "CVSS 3.1" }).click();
  await expect(page.getByRole("textbox", { name: "Description" })).toContainText(
    "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H",
  );
  await expect(page.getByRole("region", { name: "Submit your report" })).toContainText("High");
});

test("opens a report with its activity timeline", async ({ signedIn: page }) => {
  await page.getByRole("link", { name: "Reports" }).click();
  await page
    .getByRole("region", { name: "Reports" })
    .getByText("IDOR exposes other tenants' invoices")
    .click();
  await expect(page.getByRole("heading", { name: "IDOR exposes other tenants' invoices" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Activity" })).toContainText(
    "Thanks, we are looking into this.",
  );
  await expect(page.getByRole("button", { name: "Reply on HackerOne" })).toBeVisible();
});

test("searches hacktivity with the query builder", async ({ signedIn: page }) => {
  await page.getByRole("link", { name: "Hacktivity" }).click();
  await expect(page.getByText("SSRF in PDF renderer")).toBeVisible();
  await page.getByRole("button", { name: "Filters" }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await sheet.getByRole("group", { name: "Severity" }).getByRole("button", { name: "Critical" }).click();
  await sheet.getByLabel("Program handle").fill("acme");
  await expect(sheet.getByLabel("Compiled query")).toHaveText(
    "disclosed:true AND severity_rating:critical AND team:acme",
  );
  await sheet.getByRole("button", { name: "Apply" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__mockBackend?.hacktivityQueries.at(-1)))
    .toBe("disclosed:true AND severity_rating:critical AND team:acme");
  await expect(page.getByRole("button", { name: /Remove filter Severity: Critical/ })).toBeVisible();
});

test("filters programs from the sheet and switches between cards and list", async ({ signedIn: page }) => {
  const programs = page.getByRole("region", { name: "Programs" });
  await expect(programs.getByText("Globex", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Filters" }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await sheet.getByRole("group", { name: "Program type" }).getByRole("button", { name: /VDP/ }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(programs.getByText("Acme Corp", { exact: true })).toBeHidden();
  await expect(programs.getByText("Globex", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "List view" }).click();
  await expect(page.getByRole("columnheader", { name: "Program" })).toBeVisible();
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(programs.getByText("Acme Corp", { exact: true })).toBeVisible();
});

test("opens the command palette and jumps to a program", async ({ signedIn: page }) => {
  await page.keyboard.press("Control+K");
  await page.getByPlaceholder("Jump to a program, asset, report or action").fill("glob");
  await page.getByRole("option", { name: /Globex/ }).click();
  await expect(page.getByRole("heading", { name: "Globex", exact: true })).toBeVisible();
});

test("a revoked token blocks the app until new credentials are saved", async ({ signedIn: page }) => {
  await page.evaluate(() => {
    if (window.__mockBackend) window.__mockBackend.revoked = true;
  });
  await page.getByRole("link", { name: "Reports" }).click();
  await page.keyboard.press("r");

  const dialog = page.getByRole("alertdialog", { name: "HackerOne rejected your API credentials" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.mouse.click(8, 8);
  await expect(dialog).toBeVisible();

  await dialog.getByLabel("HackerOne username").fill("researcher");
  await dialog.getByLabel("API token").fill("wrong-token");
  await dialog.getByRole("button", { name: "Update credentials" }).click();
  await expect(dialog.getByRole("alert")).toContainText("HackerOne rejected your API credentials");

  await dialog.getByLabel("API token").fill("valid-token");
  await dialog.getByRole("button", { name: "Update credentials" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Reports" })).toBeVisible();
});
