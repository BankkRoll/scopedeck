/**
 * Commands for the program page's on-demand resources: bounty table, program updates, policy
 * versions and custom report fields. Each has a `*Cached` read of the local database and a
 * `*Sync` that makes one API request for that program.
 */
import { z } from "zod";
import { call } from "./invoke";
import { cached } from "./common";

const amount = z.number().nullable();

/** One asset's rewards in a bounty table. A `null` amount means that severity pays nothing. */
export const bountyTableRowSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  description: z.string().nullable(),
  default: z.boolean(),
  /** When true, each severity pays from its `*Minimum` (or nothing) up to its amount. */
  useRange: z.boolean(),
  low: amount,
  medium: amount,
  high: amount,
  critical: amount,
  lowMinimum: amount,
  mediumMinimum: amount,
  highMinimum: amount,
  criticalMinimum: amount,
  structuredScopeId: z.string().nullable(),
  assetIdentifier: z.string().nullable(),
  assetType: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type BountyTableRow = z.infer<typeof bountyTableRowSchema>;

/** A program's bounty table: per-asset rewards by severity, with optional custom labels. */
export const bountyTableSchema = z.object({
  id: z.string(),
  /** Markdown written by the program. */
  description: z.string().nullable(),
  lowLabel: z.string().nullable(),
  mediumLabel: z.string().nullable(),
  highLabel: z.string().nullable(),
  criticalLabel: z.string().nullable(),
  rewardGroups: z.boolean(),
  updatedAt: z.string().nullable(),
  rows: z.array(bountyTableRowSchema),
});
export type BountyTable = z.infer<typeof bountyTableSchema>;

/** An announcement a program posted, such as a scope change or a bonus campaign. */
export const programUpdateSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  /** Markdown. */
  message: z.string().nullable(),
  createdAt: z.string().nullable(),
});
export type ProgramUpdate = z.infer<typeof programUpdateSchema>;

/** A platform or exemplary standard a policy version opts out of. */
export const standardExclusionSchema = z.object({
  standard: z.string(),
  justification: z.string().nullable(),
});
export type StandardExclusion = z.infer<typeof standardExclusionSchema>;

/** A snapshot of the program's policy and its headline commitments at one point in time. */
export const policyVersionSchema = z.object({
  id: z.string(),
  createdAt: z.string().nullable(),
  /** Markdown. */
  policy: z.string().nullable(),
  introduction: z.string().nullable(),
  disclosureDeclaration: z.string().nullable(),
  hasOpenScope: z.boolean().nullable(),
  paysWithinOneMonth: z.boolean().nullable(),
  protectedByGoldStandardSafeHarbor: z.boolean().nullable(),
  protectedByAiSafeHarbor: z.boolean().nullable(),
  scopeExclusions: z.array(z.object({ category: z.string().nullable(), details: z.string().nullable() })),
  platformStandardsExclusions: z.array(standardExclusionSchema),
  exemplaryStandardsExclusions: z.array(standardExclusionSchema),
});
export type PolicyVersion = z.infer<typeof policyVersionSchema>;

/** An extra field the program asks for on new reports. */
export const customFieldSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** `Text`, `List`, `Checkbox` or `Datetime` today. */
  fieldType: z.string().nullable(),
  required: z.boolean(),
  helperText: z.string().nullable(),
  errorMessage: z.string().nullable(),
  /** Choices for list fields. */
  items: z.array(z.string()),
  checkboxText: z.string().nullable(),
});
export type CustomField = z.infer<typeof customFieldSchema>;

const bountyTableResult = cached(bountyTableSchema.nullable());
const updatesResult = cached(z.array(programUpdateSchema));
const policyVersionsResult = cached(z.array(policyVersionSchema));
const customFieldsResult = cached(z.array(customFieldSchema));

/** The stored bounty table; `data` is `null` when the program has none or it was never fetched. */
export const programBountyTableCached = (handle: string) =>
  call("program_bounty_table_cached", bountyTableResult, { handle });
/** Fetches the bounty table (one request) and stores it. */
export const programBountyTableSync = (handle: string) =>
  call("program_bounty_table_sync", bountyTableResult, { handle });
/** The stored program updates, newest first. */
export const programUpdatesCached = (handle: string) =>
  call("program_updates_cached", updatesResult, { handle });
/** Fetches the first page of program updates (one request) and stores it. */
export const programUpdatesSync = (handle: string) => call("program_updates_sync", updatesResult, { handle });
/** The stored policy versions, newest first. */
export const programPolicyVersionsCached = (handle: string) =>
  call("program_policy_versions_cached", policyVersionsResult, { handle });
/** Fetches the latest 100 policy versions (one request) and stores them. */
export const programPolicyVersionsSync = (handle: string) =>
  call("program_policy_versions_sync", policyVersionsResult, { handle });
/** The stored custom report fields. */
export const programCustomFieldsCached = (handle: string) =>
  call("program_custom_fields_cached", customFieldsResult, { handle });
/** Fetches the custom report fields (one request) and stores them. */
export const programCustomFieldsSync = (handle: string) =>
  call("program_custom_fields_sync", customFieldsResult, { handle });
