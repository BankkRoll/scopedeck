import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

async function openProgram(page: Page, name: string) {
  await page.getByRole("region", { name: "Programs" }).getByText(name, { exact: true }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

test("rewards tab shows the bounty table with ranges", async ({ signedIn: page }) => {
  await openProgram(page, "Acme Corp");
  await page.getByRole("tab", { name: "Rewards" }).click();

  const table = page.getByRole("table", { name: "Bounty table" });
  const api = table.getByRole("row", { name: /api\.acme\.com/ });
  await expect(api.getByRole("cell").nth(0)).toHaveText("$100–$200");
  await expect(api.getByRole("cell").nth(2)).toHaveText("$2,500–$5,000");
  await expect(api.getByRole("cell").nth(3)).toHaveText("Up to $15,000");

  const wildcard = table.getByRole("row", { name: /\*\.acme\.com/ });
  await expect(wildcard.getByRole("cell").nth(3)).toHaveText("$5,000");
  const fallback = table.getByRole("row", { name: /Everything else/ });
  await expect(fallback.getByRole("cell").nth(0)).toHaveText("—");

  await expect(page.getByRole("tabpanel").locator("strong", { hasText: "per asset" })).toBeVisible();
});

test("programs without bounties have no rewards tab", async ({ signedIn: page }) => {
  await openProgram(page, "Globex");
  await expect(page.getByRole("tab", { name: "Updates" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Rewards" })).toHaveCount(0);
});

test("updates tab marks new updates unread, then clears them", async ({ signedIn: page }) => {
  await openProgram(page, "Acme Corp");
  const updatesTab = page.getByRole("tab", { name: "Updates" });
  await expect(updatesTab.getByRole("img", { name: "2 unread" })).toBeVisible();

  await updatesTab.click();
  const list = page.getByRole("list", { name: "Program updates" });
  await expect(list.getByRole("heading", { name: "Bonus for GraphQL findings" })).toBeVisible();
  await expect(list.locator("strong", { hasText: "valid GraphQL authorization bugs" })).toBeVisible();
  await expect(list.getByRole("img", { name: "Unread" })).toHaveCount(2);
  await expect(updatesTab.getByRole("img", { name: /unread/ })).toHaveCount(0);

  await page.getByRole("tab", { name: "Policy" }).click();
  await updatesTab.click();
  await expect(list.getByRole("heading", { name: "Bonus for GraphQL findings" })).toBeVisible();
  await expect(list.getByRole("img", { name: "Unread" })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("tab", { name: "Updates" }).getByRole("img", { name: /unread/ })).toHaveCount(
    0,
  );
});

test("policy history shows a diff and the changed commitments", async ({ signedIn: page }) => {
  await openProgram(page, "Acme Corp");
  await expect(page.getByText("Policy changed 4 days ago")).toBeVisible();

  await page.getByRole("button", { name: /History/ }).click();
  const versions = page.getByRole("navigation", { name: "Policy versions" });
  await expect(versions.getByRole("button")).toHaveCount(3);

  const changes = page.getByRole("region", { name: "Changes in this version" });
  const diff = changes.getByLabel("Policy diff");
  await expect(diff.locator('[data-diff="removed"]', { hasText: "Avoid denial of service." })).toBeVisible();
  await expect(diff.locator('[data-diff="added"]', { hasText: "**No denial of service.**" })).toBeVisible();
  await expect(changes.getByText("AI safe harbor")).toBeVisible();
  await expect(changes.getByText("Rate limiting")).toBeVisible();
  await expect(changes.getByText("Vulnerable network connection in client applications")).toBeVisible();

  await versions.getByRole("button").nth(1).click();
  await expect(
    diff.locator('[data-diff="added"]', { hasText: "Do not contact Acme support staff." }),
  ).toBeVisible();
  await expect(changes.getByText("Pays within a month")).toBeVisible();

  await page.getByRole("button", { name: /History/ }).click();
  await expect(page.getByRole("heading", { name: "Acme Corp policy" })).toBeVisible();
});

test("program facts render beside the policy", async ({ signedIn: page }) => {
  await page.evaluate(() => {
    const acme = window.__mockBackend?.programs.find((program) => program.handle === "acme");
    if (!acme) throw new Error("the mock backend has no acme program");
    Object.assign(acme, {
      credentialsAvailable: true,
      credentialInstructions: "Sign up at the staging portal with a **@wearehackerone.com** address.",
      introduction: "Acme builds invoicing software for small businesses.",
      gateway: true,
      contactEmail: "security@acme.example",
      platformStandardsExclusions: [
        {
          platformStandard: "VULNERABLE_NETWORK_CONNECTION_IN_CLIENT_APPLICATIONS",
          justification: "The legacy desktop client is being retired.",
        },
      ],
      submissionEligibility: {
        identityVerificationNeeded: true,
        remainingTrialReports: 2,
        subjectToSignalRequirement: false,
        trialReportsExhaustedReason: null,
      },
      attachments: [
        {
          id: "a1",
          fileName: "architecture.pdf",
          contentType: "application/pdf",
          fileSize: 245_760,
          expiringUrl: null,
          createdAt: null,
        },
      ],
    });
  });
  await openProgram(page, "Acme Corp");
  await expect(page.getByText("AI safe harbor", { exact: true })).toBeVisible();
  await expect(page.getByText("Gateway required", { exact: true }).first()).toBeVisible();

  const facts = page.getByRole("complementary", { name: "Program facts" });
  await expect(facts.getByText("HackerOne Gateway, a VPN the program requires")).toBeVisible();
  await expect(facts.getByText("The program provides test accounts")).toBeVisible();
  await expect(facts.locator("strong", { hasText: "@wearehackerone.com" })).toBeVisible();
  await expect(facts.getByText("Acme builds invoicing software")).toBeVisible();
  await expect(facts.getByText("Severity by CVSS 4.0, CVSS 3.1, CVSS 3.0 (HackerOne), Manual")).toBeVisible();
  await expect(facts.getByText("Verify your identity on HackerOne before reporting")).toBeVisible();
  await expect(facts.getByText("2 trial reports remaining")).toBeVisible();
  await expect(facts.getByText("Vulnerable network connection in client applications")).toBeVisible();
  await expect(facts.getByText("architecture.pdf")).toBeVisible();
  await expect(facts.getByText("240.0 KB")).toBeVisible();
  await expect(facts.getByText("security@acme.example")).toBeVisible();
});

test("required custom fields are listed for programs that have them", async ({ signedIn: page }) => {
  await openProgram(page, "Globex");
  const facts = page.getByRole("complementary", { name: "Program facts" });
  await expect(facts.getByText("Tested region")).toBeVisible();
  await expect(facts.getByText("An asset from scope")).toBeVisible();
});
