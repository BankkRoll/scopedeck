import { describe, expect, it } from "vitest";
import type { DraftContent } from "@/ipc/workspace";
import { scope, weakness } from "@/testing/fixtures";
import {
  TITLE_LIMIT,
  attentionRequired,
  canSubmit,
  exceedsMaxSeverity,
  submissionPath,
  toNewReport,
  validateDraft,
} from "./composer-validation";

const context = {
  scopes: [
    scope({ id: "1", assetIdentifier: "api.acme.com" }),
    scope({ id: "2", assetIdentifier: "old.acme.com", eligibleForSubmission: false }),
    scope({ id: "3", assetIdentifier: "blog.acme.com", maxSeverity: "medium" }),
  ],
  weaknesses: [weakness({ id: "60", name: "XSS" })],
  exclusions: [
    { id: "e1", category: "Clickjacking", details: null, createdAt: null, updatedAt: null },
    { id: "e2", category: "Rate limiting", details: null, createdAt: null, updatedAt: null },
  ],
};

const complete: DraftContent = {
  programHandle: "acme",
  title: "IDOR on invoices",
  structuredScopeId: "1",
  weaknessId: "60",
  severityRating: "high",
  vulnerabilityInformation: "Steps",
  impact: "Data exposure",
  acknowledgedExclusions: ["e1", "e2"],
};

const fields = (draft: DraftContent) => validateDraft(draft, context).map((problem) => problem.field);

describe("validateDraft", () => {
  it("passes a complete draft", () => {
    expect(validateDraft(complete, context)).toEqual([]);
    expect(canSubmit(validateDraft(complete, context))).toBe(true);
  });

  it("blocks on missing required fields", () => {
    const empty: DraftContent = {
      ...complete,
      programHandle: null,
      title: " ",
      vulnerabilityInformation: "",
      impact: "\n",
    };
    expect(fields(empty)).toEqual(["programHandle", "title", "vulnerabilityInformation", "impact"]);
    expect(canSubmit(validateDraft(empty, context))).toBe(false);
  });

  it("enforces the title limit", () => {
    expect(fields({ ...complete, title: "x".repeat(TITLE_LIMIT + 1) })).toEqual(["title"]);
  });

  it("blocks ineligible or stale assets and foreign weaknesses", () => {
    expect(fields({ ...complete, structuredScopeId: "2" })).toEqual(["structuredScopeId"]);
    expect(fields({ ...complete, structuredScopeId: "999" })).toEqual(["structuredScopeId"]);
    expect(fields({ ...complete, weaknessId: "1" })).toEqual(["weaknessId"]);
  });

  it("asks for attention, without blocking, when no asset is selected", () => {
    const problems = validateDraft({ ...complete, structuredScopeId: null }, context);
    expect(problems).toEqual([
      {
        field: "structuredScopeId",
        message: "You have not selected the asset for this report.",
        blocking: false,
      },
    ]);
    expect(canSubmit(problems)).toBe(true);
    expect(attentionRequired(problems)).toEqual(["You have not selected the asset for this report."]);
    expect(validateDraft({ ...complete, structuredScopeId: null }, { ...context, scopes: [] })).toEqual([]);
  });

  it("treats severity as an explicit with/without choice", () => {
    const unrated = { ...complete, severityRating: null };
    expect(validateDraft(unrated, context)).toEqual([]);
    expect(validateDraft(unrated, context, { severity: "without" })).toEqual([]);
    expect(validateDraft(unrated, context, { severity: "with" })).toEqual([
      expect.objectContaining({ field: "severityRating", blocking: false }),
    ]);
  });

  it("flags a severity above the asset maximum for acknowledgement", () => {
    const problems = validateDraft({ ...complete, structuredScopeId: "3", severityRating: "high" }, context);
    expect(problems).toEqual([expect.objectContaining({ field: "severityRating", blocking: false })]);
    expect(problems[0]?.message).toContain("blog.acme.com has a maximum severity rating of medium");
    expect(validateDraft({ ...complete, structuredScopeId: "3", severityRating: "medium" }, context)).toEqual(
      [],
    );
  });

  it("requires every scope exclusion to be acknowledged", () => {
    const problems = validateDraft({ ...complete, acknowledgedExclusions: ["e1"] }, context);
    expect(problems).toEqual([expect.objectContaining({ field: "acknowledgedExclusions", blocking: true })]);
  });
});

describe("exceedsMaxSeverity", () => {
  it("compares ratings case-insensitively and ignores unknown caps", () => {
    expect(exceedsMaxSeverity("critical", "High")).toBe(true);
    expect(exceedsMaxSeverity("high", "high")).toBe(false);
    expect(exceedsMaxSeverity("low", "medium")).toBe(false);
    expect(exceedsMaxSeverity("critical", "unknown")).toBe(false);
    expect(exceedsMaxSeverity(null, "low")).toBe(false);
    expect(exceedsMaxSeverity("high", null)).toBe(false);
  });
});

describe("toNewReport", () => {
  it("builds the API input and refuses drafts without a program", () => {
    expect(toNewReport({ ...complete, title: "  padded " })).toMatchObject({
      teamHandle: "acme",
      title: "padded",
    });
    expect(toNewReport({ ...complete, programHandle: null })).toBeNull();
  });
});

describe("submissionPath", () => {
  it("uses report intents only for drafts with attachments on programs that allow them", () => {
    expect(submissionPath({ attachmentCount: 0, intentSupport: "supported" })).toBe("direct");
    expect(submissionPath({ attachmentCount: 2, intentSupport: "unknown" })).toBe("intent");
    expect(submissionPath({ attachmentCount: 2, intentSupport: "unsupported" })).toBe("direct");
  });
});
