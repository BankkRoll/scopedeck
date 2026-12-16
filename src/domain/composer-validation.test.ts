import { describe, expect, it } from "vitest";
import type { Program } from "@/ipc/programs";
import type { DraftContent } from "@/ipc/workspace";
import { scope, weakness } from "@/testing/fixtures";
import {
  TITLE_LIMIT,
  attentionRequired,
  canSubmit,
  NO_PROGRAM_RULES,
  exceedsMaxSeverity,
  programNotices,
  programRules,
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

describe("program rules", () => {
  const rules = { ...NO_PROGRAM_RULES, assetRequired: true, weaknessRequired: true };

  it("blocks a missing asset or weakness when the program requires them", () => {
    const problems = validateDraft(
      { ...complete, structuredScopeId: null, weaknessId: null },
      { ...context, rules },
    );
    expect(problems).toEqual([
      { field: "structuredScopeId", message: "Asset is required by this program.", blocking: true },
      { field: "weaknessId", message: "Weakness is required by this program.", blocking: true },
    ]);
    expect(validateDraft(complete, { ...context, rules })).toEqual([]);
    expect(
      validateDraft({ ...complete, structuredScopeId: null }, { ...context, scopes: [], rules }).map(
        (p) => p.field,
      ),
    ).toEqual([]);
  });

  it("blocks reporting while identity verification is pending or trial reports are used up", () => {
    const identity = validateDraft(complete, {
      ...context,
      rules: { ...NO_PROGRAM_RULES, identityVerificationNeeded: true },
    });
    expect(identity).toEqual([expect.objectContaining({ field: "programHandle", blocking: true })]);
    expect(identity[0]?.message).toContain("verify your identity");
    const trial = validateDraft(complete, {
      ...context,
      rules: { ...NO_PROGRAM_RULES, trialReportsExhausted: true },
    });
    expect(trial).toEqual([expect.objectContaining({ field: "programHandle", blocking: true })]);
  });
});

function program(overrides: Partial<Program> = {}): Program {
  return {
    id: "1",
    handle: "acme",
    name: "Acme",
    currency: null,
    policy: null,
    profilePicture: null,
    submissionState: "open",
    state: null,
    triageActive: null,
    startedAcceptingAt: null,
    numberOfReportsForUser: null,
    numberOfValidReportsForUser: null,
    bountyEarnedForUser: null,
    lastInvitationAcceptedAtForUser: null,
    bookmarked: null,
    allowsBountySplitting: null,
    offersBounties: null,
    openScope: null,
    fastPayments: null,
    goldStandardSafeHarbor: null,
    submissionRequirements: null,
    submissionEligibility: null,
    hasRequiredCustomFields: null,
    criticalSubmissionsEnabled: null,
    credentialsAvailable: null,
    credentialInstructions: null,
    introduction: null,
    disclosureDeclaration: null,
    contactEmail: null,
    aiSafeHarbor: null,
    gateway: null,
    platformStandardsExclusions: null,
    exemplaryStandardsExclusions: null,
    attachments: null,
    ...overrides,
  };
}

const eligibility = {
  identityVerificationNeeded: false,
  remainingTrialReports: null,
  subjectToSignalRequirement: false,
  trialReportsExhaustedReason: null,
};
const requirements = {
  severityCalculationMethods: ["manual"],
  assetRequired: true,
  weaknessRequired: null,
  signalRequirement: 2,
};

describe("programRules", () => {
  it("imposes nothing for unknown requirements", () => {
    expect(programRules(null)).toEqual(NO_PROGRAM_RULES);
    expect(programRules(program())).toEqual(NO_PROGRAM_RULES);
  });

  it("reads requirements and eligibility", () => {
    const rules = programRules(
      program({
        submissionRequirements: requirements,
        submissionEligibility: { ...eligibility, remainingTrialReports: 0 },
      }),
    );
    expect(rules).toEqual({
      assetRequired: true,
      weaknessRequired: false,
      identityVerificationNeeded: false,
      trialReportsExhausted: true,
    });
  });
});

describe("programNotices", () => {
  const ids = (p: Program, signal: number | null) => programNotices(p, signal).map((notice) => notice.id);

  it("says nothing when every value is unknown or fine", () => {
    expect(programNotices(null, 5)).toEqual([]);
    expect(ids(program(), null)).toEqual([]);
    expect(
      ids(program({ submissionRequirements: requirements, submissionEligibility: eligibility }), 5),
    ).toEqual([]);
  });

  it("compares the signal requirement only when the signal is known", () => {
    const subject = { ...eligibility, subjectToSignalRequirement: true };
    const p = program({ submissionRequirements: requirements, submissionEligibility: subject });
    expect(programNotices(p, 1.5)).toEqual([
      expect.objectContaining({
        id: "signal",
        title: "This program asks for signal 2 or higher; yours is 1.50.",
      }),
    ]);
    expect(ids(p, null)).toEqual([]);
    expect(
      ids(program({ submissionRequirements: { ...requirements, signalRequirement: -10 } }), -12),
    ).toEqual(["signal"]);
  });

  it("explains identity verification, trial reports and custom fields", () => {
    const p = program({
      hasRequiredCustomFields: true,
      submissionEligibility: { ...eligibility, identityVerificationNeeded: true, remainingTrialReports: 2 },
    });
    expect(ids(p, null)).toEqual(["identity", "trial", "custom-fields"]);
    expect(programNotices(p, null)[1]?.title).toBe("You have 2 trial reports left for this program");
    const exhausted = program({
      submissionEligibility: { ...eligibility, trialReportsExhaustedReason: "signal_too_low" },
    });
    expect(programNotices(exhausted, null)).toEqual([
      expect.objectContaining({ id: "trial", tone: "danger", body: "Signal too low." }),
    ]);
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
