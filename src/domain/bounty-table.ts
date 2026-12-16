/**
 * Reward lookups over a program's bounty table: which row applies to an asset, and what a
 * severity pays on that row. Pure, so the program page and the composer agree on the numbers.
 */
import type { BountyTable, BountyTableRow } from "@/ipc/program-extras";
import { formatMoney } from "./format";

/** A severity that can carry a reward. */
export type RewardRating = "low" | "medium" | "high" | "critical";

/** The severities of a bounty table, lowest first. */
export const REWARD_RATINGS: readonly RewardRating[] = ["low", "medium", "high", "critical"];

/** What one severity pays. `min` is `null` for "up to `max`"; equal values are a fixed amount. */
export interface BountyRange {
  min: number | null;
  max: number;
}

const MINIMUM_KEY = {
  low: "lowMinimum",
  medium: "mediumMinimum",
  high: "highMinimum",
  critical: "criticalMinimum",
} as const satisfies Record<RewardRating, keyof BountyTableRow>;

function isRewardRating(rating: string): rating is RewardRating {
  return (REWARD_RATINGS as readonly string[]).includes(rating);
}

/**
 * What a row pays at a severity, or `null` when that severity earns nothing on this row.
 *
 * @example
 * rowRange({ ...row, useRange: true, lowMinimum: 100, low: 200 }, "low") // { min: 100, max: 200 }
 */
export function rowRange(row: BountyTableRow, rating: RewardRating): BountyRange | null {
  const max = row[rating];
  if (max === null) return null;
  if (!row.useRange) return { min: max, max };
  const min = row[MINIMUM_KEY[rating]];
  return { min: min !== null && min <= max ? min : null, max };
}

/**
 * The row that prices an asset: the row tied to that structured scope, else the table's
 * default row (the one marked `default`, or failing that the only row without an asset).
 */
export function rowFor(
  table: BountyTable | null | undefined,
  structuredScopeId: string | null,
): BountyTableRow | null {
  if (!table) return null;
  if (structuredScopeId !== null) {
    const exact = table.rows.find((row) => row.structuredScopeId === structuredScopeId);
    if (exact) return exact;
  }
  const marked = table.rows.find((row) => row.default);
  if (marked) return marked;
  const unscoped = table.rows.filter((row) => row.structuredScopeId === null);
  return unscoped.length === 1 ? (unscoped[0] ?? null) : null;
}

/**
 * The expected reward for a finding on an asset at a severity, or `null` when the table does
 * not pay for it (no table, no matching row, or no amount at that severity).
 *
 * @param table - The program's bounty table, if it has one.
 * @param structuredScopeId - The asset's structured scope id, or `null` for "any asset".
 * @param rating - The severity rating; `none` and unknown ratings never pay.
 * @example
 * const range = bountyFor(table, "55", "high");
 * if (range) console.log(formatBountyRange(range, "USD")); // "$2,500–$5,000"
 */
export function bountyFor(
  table: BountyTable | null | undefined,
  structuredScopeId: string | null,
  rating: string | null | undefined,
): BountyRange | null {
  if (!rating || !isRewardRating(rating)) return null;
  const row = rowFor(table, structuredScopeId);
  return row ? rowRange(row, rating) : null;
}

/**
 * A reward range as text: "$500", "Up to $500" or "$100–$500".
 *
 * @example formatBountyRange({ min: null, max: 500 }) // "Up to $500"
 */
export function formatBountyRange(range: BountyRange, currency = "USD"): string {
  const max = formatMoney(range.max, currency);
  if (range.min === null) return `Up to ${max}`;
  if (range.min === range.max) return max;
  return `${formatMoney(range.min, currency)}–${max}`;
}

/** The column heading the program chose for a severity, falling back to the plain name. */
export function ratingLabel(table: BountyTable, rating: RewardRating): string {
  const custom = {
    low: table.lowLabel,
    medium: table.mediumLabel,
    high: table.highLabel,
    critical: table.criticalLabel,
  }[rating];
  if (custom?.trim()) return custom.trim();
  return rating.charAt(0).toUpperCase() + rating.slice(1);
}
