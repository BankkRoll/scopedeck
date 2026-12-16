/**
 * Comparing policy versions: which headline commitments changed between two versions, and how
 * recently the policy last changed.
 */
import type { PolicyVersion } from "@/ipc/program-extras";

/** A yes/no commitment that flipped between two versions. */
export interface FlagChange {
  label: string;
  /** `null` when the earlier version did not say. */
  before: boolean | null;
  after: boolean | null;
}

/** Everything besides the policy text that changed between two versions. */
export interface PolicyChanges {
  flags: FlagChange[];
  exclusionsAdded: string[];
  exclusionsRemoved: string[];
  standardsAdded: string[];
  standardsRemoved: string[];
}

const FLAGS: readonly [label: string, pick: (version: PolicyVersion) => boolean | null][] = [
  ["Gold standard safe harbor", (version) => version.protectedByGoldStandardSafeHarbor],
  ["AI safe harbor", (version) => version.protectedByAiSafeHarbor],
  ["Open scope", (version) => version.hasOpenScope],
  ["Pays within a month", (version) => version.paysWithinOneMonth],
];

function exclusionKey(exclusion: PolicyVersion["scopeExclusions"][number]): string {
  return [exclusion.category, exclusion.details]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(": ");
}

function setDifference(left: Iterable<string>, right: Iterable<string>): string[] {
  const exclude = new Set(right);
  return [...new Set(left)].filter((item) => item && !exclude.has(item));
}

function standards(version: PolicyVersion): string[] {
  return [...version.platformStandardsExclusions, ...version.exemplaryStandardsExclusions].map(
    (exclusion) => exclusion.standard,
  );
}

/**
 * What changed from `previous` to `current` besides the policy text. With no previous version
 * (the oldest one fetched), nothing is reported as changed.
 */
export function comparePolicyVersions(current: PolicyVersion, previous: PolicyVersion | null): PolicyChanges {
  if (!previous)
    return {
      flags: [],
      exclusionsAdded: [],
      exclusionsRemoved: [],
      standardsAdded: [],
      standardsRemoved: [],
    };
  const currentExclusions = current.scopeExclusions.map(exclusionKey);
  const previousExclusions = previous.scopeExclusions.map(exclusionKey);
  return {
    flags: FLAGS.flatMap(([label, pick]) => {
      const before = pick(previous);
      const after = pick(current);
      return before === after ? [] : [{ label, before, after }];
    }),
    exclusionsAdded: setDifference(currentExclusions, previousExclusions),
    exclusionsRemoved: setDifference(previousExclusions, currentExclusions),
    standardsAdded: setDifference(standards(current), standards(previous)),
    standardsRemoved: setDifference(standards(previous), standards(current)),
  };
}

/** True when nothing besides the policy text changed. */
export function isQuiet(changes: PolicyChanges): boolean {
  return (
    changes.flags.length === 0 &&
    changes.exclusionsAdded.length === 0 &&
    changes.exclusionsRemoved.length === 0 &&
    changes.standardsAdded.length === 0 &&
    changes.standardsRemoved.length === 0
  );
}

/**
 * Whole days since the newest version, when that is within `windowDays`; otherwise `null`, so
 * an old policy shows no "recently changed" notice.
 *
 * @example recentPolicyChangeDays(versions, new Date(), 30) // 4
 */
export function recentPolicyChangeDays(
  versions: readonly PolicyVersion[],
  now: Date = new Date(),
  windowDays = 30,
): number | null {
  const newest = versions[0]?.createdAt;
  if (!newest) return null;
  const changed = Date.parse(newest);
  if (Number.isNaN(changed)) return null;
  const days = Math.max(0, Math.floor((now.getTime() - changed) / 86_400_000));
  return days <= windowDays ? days : null;
}

/** "today", "yesterday" or "N days ago". */
export function daysAgo(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}
