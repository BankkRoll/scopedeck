import { z } from "zod";
import { call } from "./invoke";
import { attachmentSchema, cached, voidSchema } from "./common";

/**
 * A severity method HackerOne lets a program allow. Kept as a plain string so a method added
 * later does not fail parsing; see `SEVERITY_METHODS` in the composer for the known ones.
 */
export const severityCalculationMethodSchema = z.string();

/** What a program asks of every submission (`submission_requirements`). */
export const submissionRequirementsSchema = z.object({
  /** Allowed methods in HackerOne's order, such as `cvss_4_0`, `cvss_3_1`, `cvss_3_0_hackerone`, `manual`. */
  severityCalculationMethods: z.array(severityCalculationMethodSchema).default([]),
  assetRequired: z.boolean().nullable().default(null),
  weaknessRequired: z.boolean().nullable().default(null),
  /** Minimum signal to report; can be negative. */
  signalRequirement: z.number().nullable().default(null),
});
export type SubmissionRequirements = z.infer<typeof submissionRequirementsSchema>;

/** Whether the signed-in hacker may report to the program now (`submission_eligibility`). */
export const submissionEligibilitySchema = z.object({
  identityVerificationNeeded: z.boolean().nullable().default(null),
  remainingTrialReports: z.number().nullable().default(null),
  subjectToSignalRequirement: z.boolean().nullable().default(null),
  trialReportsExhaustedReason: z.string().nullable().default(null),
});
export type SubmissionEligibility = z.infer<typeof submissionEligibilitySchema>;

/** A platform or exemplary standard the program opts out of, with its stated reason. */
export const standardsExclusionSchema = z.object({
  platformStandard: z.string().nullable().default(null),
  justification: z.string().nullable().default(null),
});
export type StandardsExclusion = z.infer<typeof standardsExclusionSchema>;

// NOTE: Fields from here on come from the program detail endpoint only. `null` means "not
// known yet" (never synced in detail, or cached by an older version), not "none".
const programDetailFields = {
  submissionRequirements: submissionRequirementsSchema.nullable().default(null),
  submissionEligibility: submissionEligibilitySchema.nullable().default(null),
  hasRequiredCustomFields: z.boolean().nullable().default(null),
  criticalSubmissionsEnabled: z.boolean().nullable().default(null),
  credentialsAvailable: z.boolean().nullable().default(null),
  credentialInstructions: z.string().nullable().default(null),
  introduction: z.string().nullable().default(null),
  disclosureDeclaration: z.string().nullable().default(null),
  contactEmail: z.string().nullable().default(null),
  aiSafeHarbor: z.boolean().nullable().default(null),
  gateway: z.boolean().nullable().default(null),
  platformStandardsExclusions: z.array(standardsExclusionSchema).nullable().default(null),
  exemplaryStandardsExclusions: z.array(standardsExclusionSchema).nullable().default(null),
  /** Files attached to the program's policy. */
  attachments: z.array(attachmentSchema).nullable().default(null),
};

export const programSchema = z.object({
  id: z.string(),
  handle: z.string(),
  name: z.string(),
  currency: z.string().nullable(),
  policy: z.string().nullable(),
  profilePicture: z.string().nullable(),
  submissionState: z.string().nullable(),
  state: z.string().nullable(),
  triageActive: z.boolean().nullable(),
  startedAcceptingAt: z.string().nullable(),
  numberOfReportsForUser: z.number().nullable(),
  numberOfValidReportsForUser: z.number().nullable(),
  bountyEarnedForUser: z.number().nullable(),
  lastInvitationAcceptedAtForUser: z.string().nullable(),
  bookmarked: z.boolean().nullable(),
  allowsBountySplitting: z.boolean().nullable(),
  offersBounties: z.boolean().nullable(),
  openScope: z.boolean().nullable(),
  fastPayments: z.boolean().nullable(),
  goldStandardSafeHarbor: z.boolean().nullable(),
  ...programDetailFields,
});
export type Program = z.infer<typeof programSchema>;

const programRowSchema = programSchema.extend({ pinned: z.boolean() });
export type ProgramRow = z.infer<typeof programRowSchema>;

export const structuredScopeSchema = z.object({
  id: z.string(),
  assetIdentifier: z.string(),
  assetType: z.string(),
  eligibleForBounty: z.boolean(),
  eligibleForSubmission: z.boolean(),
  instruction: z.string().nullable(),
  maxSeverity: z.string().nullable(),
  confidentialityRequirement: z.string().nullable(),
  integrityRequirement: z.string().nullable(),
  availabilityRequirement: z.string().nullable(),
  reference: z.string().nullable(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type StructuredScope = z.infer<typeof structuredScopeSchema>;

const scopeRowSchema = structuredScopeSchema.extend({ changedSinceLastSync: z.boolean() });
export type ScopeRow = z.infer<typeof scopeRowSchema>;

export const scopeExclusionSchema = z.object({
  id: z.string(),
  category: z.string().nullable(),
  details: z.string().nullable(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type ScopeExclusion = z.infer<typeof scopeExclusionSchema>;

export const weaknessSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  externalId: z.string().nullable(),
  createdAt: z.string().nullable(),
});
export type Weakness = z.infer<typeof weaknessSchema>;

const intentSupportSchema = z.enum(["unknown", "supported", "unsupported"]);
export type IntentSupport = z.infer<typeof intentSupportSchema>;

const programDetailSchema = z.object({
  program: programRowSchema.nullable(),
  scopes: z.array(scopeRowSchema),
  exclusions: z.array(scopeExclusionSchema),
  weaknesses: z.array(weaknessSchema),
  reportIntents: intentSupportSchema,
});
export type ProgramDetail = z.infer<typeof programDetailSchema>;

const searchKindSchema = z.enum(["program", "scope", "hacktivity"]);
export type SearchKind = z.infer<typeof searchKindSchema>;

const searchHitSchema = z.object({
  kind: searchKindSchema,
  reference: z.string(),
  program: z.string().nullable(),
  title: z.string(),
  detail: z.string(),
});
export type SearchHit = z.infer<typeof searchHitSchema>;

const programsSchema = cached(z.array(programRowSchema));
const detailSchema = cached(programDetailSchema);

export const programsCached = () => call("programs_cached", programsSchema);
export const programsSync = () => call("programs_sync", programsSchema);
export const programCached = (handle: string) => call("program_cached", detailSchema, { handle });
export const programSync = (handle: string) => call("program_sync", detailSchema, { handle });
export const programSetPinned = (handle: string, pinned: boolean) =>
  call("program_set_pinned", voidSchema, { handle, pinned });
export const localSearch = (query: string, kinds: SearchKind[], limit?: number) =>
  call("local_search", z.array(searchHitSchema), { query, kinds, limit: limit ?? null });
