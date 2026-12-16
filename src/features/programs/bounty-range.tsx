import { bountyFor, formatBountyRange } from "@/domain/bounty-table";
import { cn } from "@/lib/cn";
import { useProgramLookup } from "./use-programs";
import { useBountyTable } from "./use-program-extras";

/** Props for {@link BountyRange}. */
export interface BountyRangeProps {
  /** Program handle. */
  handle: string;
  /** Structured scope id of the asset, or `null` to use the table's default row. */
  scopeId: string | null;
  /** Severity rating such as `high`; `none` or an unknown rating renders nothing. */
  rating: string | null | undefined;
  className?: string;
}

/**
 * "Expected reward $X–$Y" for a finding on an asset at a severity, from the program's bounty
 * table. Renders nothing when the table does not pay for that combination. Loads the bounty
 * table for this one program (cached for hours), never for others.
 *
 * @example
 * <BountyRange handle="acme" scopeId={draft.structuredScopeId} rating={draft.severityRating} />
 */
export function BountyRange({ handle, scopeId, rating, className }: BountyRangeProps) {
  const table = useBountyTable(handle);
  const currency = useProgramLookup().get(handle)?.currency ?? "USD";
  const range = bountyFor(table.data, scopeId, rating);
  if (!range) return null;
  return (
    <span className={cn("text-[13px] text-muted", className)}>
      Expected reward{" "}
      <span className="font-mono text-ink tabular-nums">{formatBountyRange(range, currency)}</span>
    </span>
  );
}
