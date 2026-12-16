/**
 * Submission rules for the report composer, modelled on hackerone.com's report form.
 *
 * Responsibilities:
 * - Validate a draft the way the website gates its submit button: title, description and impact
 *   are required; asset and weakness are optional unless the program requires them; severity is
 *   an explicit with/without choice.
 * - Apply the program's submission requirements and the hacker's eligibility: identity
 *   verification and exhausted trial reports block, a signal shortfall and required custom fields
 *   are notices.
 * - Separate blocking problems from the website's "Attention required" prompts (no asset, an
 *   unrated severity, a severity above the asset's maximum), which the hacker may acknowledge and
 *   submit anyway.
 * - Build the Hacker API input and pick the submission path (direct POST or report intent).
 */
import type { SeverityRating } from "@/ipc/common";
import type { Program, ScopeExclusion, StructuredScope, Weakness } from "@/ipc/programs";
import type { NewReport } from "@/ipc/reports";
import type { DraftContent } from "@/ipc/workspace";

/**
 * Longest title the composer accepts. hackerone.com injects its own limit at runtime
 * (`constants.report.maxTitleLength`), so this mirrors what the Hacker API accepts.
 */
export const TITLE_LIMIT = 250;

/** Severity ratings from least to most severe. */
export const SEVERITY_ORDER: readonly SeverityRating[] = ["none", "low", "medium", "high", "critical"];

/** A draft field a {@link ComposerProblem} points at. */
export type ComposerField =
  | "programHandle"
  | "title"
  | "structuredScopeId"
  | "weaknessId"
  | "severityRating"
  | "vulnerabilityInformation"
  | "impact"
  | "acknowledgedExclusions";

/** One validation finding for a draft. */
export interface ComposerProblem {
  field: ComposerField;
  message: string;
  /**
   * Blocking problems stop submission. Non-blocking ones are the website's "Attention required"
   * prompts: shown at review time and acknowledged before submitting.
   */
  blocking: boolean;
}

/** Program data the rules depend on. */
export interface ComposerContext {
  scopes: readonly StructuredScope[];
  weaknesses: readonly Weakness[];
  exclusions: readonly ScopeExclusion[];
  /** The program's own rules; omitted or unknown rules impose nothing. */
  rules?: ProgramRules;
}

/** What a program demands beyond hackerone.com's defaults, from its detail sync. */
export interface ProgramRules {
  assetRequired: boolean;
  weaknessRequired: boolean;
  /** HackerOne refuses reports from this hacker until they verify their identity. */
  identityVerificationNeeded: boolean;
  /** The hacker has no trial reports left for the program. */
  trialReportsExhausted: boolean;
}

/** Rules that impose nothing, for programs whose requirements are not known yet. */
export const NO_PROGRAM_RULES: ProgramRules = {
  assetRequired: false,
  weaknessRequired: false,
  identityVerificationNeeded: false,
  trialReportsExhausted: false,
};

/**
 * The rules a program's submission requirements and the hacker's eligibility impose. Unknown
 * values impose nothing.
 *
 * @example programRules(detail.program).assetRequired
 */
export function programRules(program: Program | null | undefined): ProgramRules {
  const requirements = program?.submissionRequirements;
  const eligibility = program?.submissionEligibility;
  return {
    assetRequired: requirements?.assetRequired === true,
    weaknessRequired: requirements?.weaknessRequired === true,
    identityVerificationNeeded: eligibility?.identityVerificationNeeded === true,
    trialReportsExhausted:
      eligibility?.remainingTrialReports === 0 || Boolean(eligibility?.trialReportsExhaustedReason),
  };
}

/** A non-field notice about reporting to a program, shown on the program step. */
export interface ProgramNotice {
  id: "identity" | "trial" | "signal" | "custom-fields";
  tone: "info" | "warning" | "danger";
  title: string;
  body?: string;
}

/**
 * Notices about the hacker's standing with a program and fields the API cannot send, in the order
 * hackerone.com shows them above its form.
 *
 * @param program - The program from its detail sync.
 * @param signal - The hacker's signal from the cached profile, or `null` when unknown.
 * @example programNotices(detail.program, profile?.signal ?? null)
 */
export function programNotices(program: Program | null | undefined, signal: number | null): ProgramNotice[] {
  if (!program) return [];
  const notices: ProgramNotice[] = [];
  const eligibility = program.submissionEligibility;
  if (eligibility?.identityVerificationNeeded === true) {
    notices.push({
      id: "identity",
      tone: "danger",
      title: "HackerOne needs to verify your identity before you can report to this program",
      body: "Complete identity verification on hackerone.com, then sync the program again.",
    });
  }
  const remaining = eligibility?.remainingTrialReports ?? null;
  const reason = eligibility?.trialReportsExhaustedReason ?? null;
  if (remaining === 0 || reason) {
    notices.push({
      id: "trial",
      tone: "danger",
      title: "You have no trial reports left for this program",
      ...(reason ? { body: humanizeReason(reason) } : {}),
    });
  } else if (remaining !== null) {
    notices.push({
      id: "trial",
      tone: "info",
      title: `You have ${remaining} trial ${remaining === 1 ? "report" : "reports"} left for this program`,
    });
  }
  const required = program.submissionRequirements?.signalRequirement ?? null;
  if (
    required !== null &&
    signal !== null &&
    signal < required &&
    eligibility?.subjectToSignalRequirement !== false
  ) {
    notices.push({
      id: "signal",
      tone: "warning",
      title: `This program asks for signal ${formatSignal(required)} or higher; yours is ${formatSignal(signal)}.`,
    });
  }
  if (program.hasRequiredCustomFields === true) {
    notices.push({
      id: "custom-fields",
      tone: "warning",
      title: "This program has required custom fields",
      body: "The Hacker API cannot send them, so a report submitted from here may be rejected. If it is, finish the report on hackerone.com.",
    });
  }
  return notices;
}

function formatSignal(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function humanizeReason(reason: string): string {
  const text = reason.replace(/[_-]+/g, " ").trim();
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}.` : "";
}

/**
 * Whether the hacker chose "Submit report with severity" or "without severity". The choice is
 * not stored in the draft, so callers derive it from UI state; when omitted, a draft with a
 * rating counts as "with".
 */
export type SeverityChoice = "with" | "without";

/** Options for {@link validateDraft}. */
export interface ValidateOptions {
  severity?: SeverityChoice;
}

/**
 * Whether `rating` is above the asset's maximum severity. Unknown or missing values never
 * exceed, so an unparseable cap does not block anyone.
 *
 * @example exceedsMaxSeverity("critical", "high"); // true
 */
export function exceedsMaxSeverity(rating: SeverityRating | null, max: string | null | undefined): boolean {
  if (!rating || !max) return false;
  const cap = SEVERITY_ORDER.indexOf(max.toLowerCase() as SeverityRating);
  return cap >= 0 && SEVERITY_ORDER.indexOf(rating) > cap;
}

/**
 * Validates a draft against the program it targets.
 *
 * @param draft - The composer's current content.
 * @param context - Scopes, weaknesses and exclusions of the selected program.
 * @param options - The severity choice from the form, see {@link SeverityChoice}.
 * @returns Problems in form order; empty when the draft can be submitted without prompts.
 * @example
 * canSubmit(validateDraft(draft, { scopes, weaknesses, exclusions }));
 */
export function validateDraft(
  draft: DraftContent,
  context: ComposerContext,
  options: ValidateOptions = {},
): ComposerProblem[] {
  const problems: ComposerProblem[] = [];
  const block = (field: ComposerField, message: string) => problems.push({ field, message, blocking: true });
  const attention = (field: ComposerField, message: string) =>
    problems.push({ field, message, blocking: false });

  const rules = context.rules ?? NO_PROGRAM_RULES;
  if (!draft.programHandle) block("programHandle", "Choose the program to report to.");
  else if (rules.identityVerificationNeeded)
    block("programHandle", "HackerOne needs to verify your identity before you can report to this program.");
  else if (rules.trialReportsExhausted)
    block("programHandle", "You have no trial reports left for this program.");

  const selected =
    draft.structuredScopeId === null
      ? undefined
      : context.scopes.find((scope) => scope.id === draft.structuredScopeId);
  if (draft.structuredScopeId === null) {
    if (context.scopes.length > 0 && rules.assetRequired)
      block("structuredScopeId", "Asset is required by this program.");
    else if (context.scopes.length > 0)
      attention("structuredScopeId", "You have not selected the asset for this report.");
  } else if (!selected) {
    block("structuredScopeId", "The selected asset is no longer in this program's scope.");
  } else if (!selected.eligibleForSubmission) {
    block("structuredScopeId", "This asset is not eligible for submission.");
  }

  if (draft.weaknessId === null && rules.weaknessRequired && context.weaknesses.length > 0) {
    block("weaknessId", "Weakness is required by this program.");
  } else if (
    draft.weaknessId !== null &&
    !context.weaknesses.some((weakness) => weakness.id === draft.weaknessId)
  ) {
    block(
      "weaknessId",
      "This program is no longer accepting reports for the selected weakness. Choose a different weakness.",
    );
  }

  const severity = options.severity ?? (draft.severityRating === null ? "without" : "with");
  if (severity === "with" && draft.severityRating === null) {
    attention(
      "severityRating",
      "You chose to submit with severity but have not rated it, so the report will be submitted without one.",
    );
  } else if (selected && exceedsMaxSeverity(draft.severityRating, selected.maxSeverity)) {
    attention(
      "severityRating",
      `${selected.assetIdentifier} has a maximum severity rating of ${selected.maxSeverity?.toLowerCase() ?? ""}. ` +
        "HackerOne limits reports for this asset to that rating or lower.",
    );
  }

  const title = draft.title.trim();
  if (!title) block("title", "Title is required.");
  else if (title.length > TITLE_LIMIT) block("title", `Title is limited to ${TITLE_LIMIT} characters.`);

  if (!draft.vulnerabilityInformation.trim()) block("vulnerabilityInformation", "Description is required.");
  if (!draft.impact.trim()) block("impact", "Impact is required.");

  const acknowledged = new Set(draft.acknowledgedExclusions);
  const outstanding = context.exclusions.filter((exclusion) => !acknowledged.has(exclusion.id));
  if (outstanding.length > 0) {
    block(
      "acknowledgedExclusions",
      outstanding.length === 1
        ? "Confirm the finding is not in the excluded category."
        : `Confirm the finding is not in any of the ${outstanding.length} excluded categories.`,
    );
  }

  return problems;
}

/** Whether no problem blocks submission. Attention prompts do not block. */
export function canSubmit(problems: readonly ComposerProblem[]): boolean {
  return problems.every((problem) => !problem.blocking);
}

/** The "Attention required" prompts the hacker must acknowledge before submitting. */
export function attentionRequired(problems: readonly ComposerProblem[]): string[] {
  return problems.filter((problem) => !problem.blocking).map((problem) => problem.message);
}

/**
 * Builds the Hacker API input from a draft, or `null` when no program is chosen. Only the title
 * is trimmed; markdown bodies are sent exactly as written.
 */
export function toNewReport(draft: DraftContent): NewReport | null {
  if (!draft.programHandle) return null;
  return {
    teamHandle: draft.programHandle,
    title: draft.title.trim(),
    vulnerabilityInformation: draft.vulnerabilityInformation,
    impact: draft.impact,
    severityRating: draft.severityRating,
    weaknessId: draft.weaknessId,
    structuredScopeId: draft.structuredScopeId,
  };
}

/** How a draft reaches HackerOne: `POST /reports`, or a report intent that carries files. */
export type SubmissionPath = "intent" | "direct";

/**
 * Chooses the submission path. `POST /reports` cannot carry files, so drafts with attachments go
 * through a report intent unless the program is known to reject intents.
 *
 * @example submissionPath({ attachmentCount: 2, intentSupport: "unknown" }); // "intent"
 */
export function submissionPath(input: {
  attachmentCount: number;
  intentSupport: "unknown" | "supported" | "unsupported";
}): SubmissionPath {
  return input.attachmentCount > 0 && input.intentSupport !== "unsupported" ? "intent" : "direct";
}
