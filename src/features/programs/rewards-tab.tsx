import { Markdown } from "@/components/markdown";
import { EmptyState, ErrorNotice } from "@/components/status";
import { REWARD_RATINGS, formatBountyRange, ratingLabel, rowRange } from "@/domain/bounty-table";
import { assetTypeLabel, formatDate } from "@/domain/format";
import type { BountyTableRow } from "@/ipc/program-extras";
import { cn } from "@/lib/cn";
import { useBountyTable } from "./use-program-extras";

const RATING_DOT = {
  low: "bg-sev-low",
  medium: "bg-sev-medium",
  high: "bg-sev-high",
  critical: "bg-sev-critical",
} as const;

function rowTitle(row: BountyTableRow): string {
  return row.assetIdentifier ?? row.name ?? (row.default ? "All other assets" : "Unnamed reward group");
}

/** The program's bounty table: rewards per asset and severity, with the program's notes. */
export function RewardsTab({ handle, currency }: { handle: string; currency: string }) {
  const table = useBountyTable(handle);

  if (table.data === undefined && table.loadingCache) return <EmptyState title="Loading rewards" />;
  const data = table.data;
  if (!data) {
    if (table.syncError) return <ErrorNotice error={table.syncError} className="mx-5 mt-4" />;
    return (
      <EmptyState title={table.syncing ? "Loading rewards" : "No bounty table"}>
        {table.syncing ? null : "This program has not published reward amounts per asset."}
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-4 px-5 py-4">
      {table.syncError ? <ErrorNotice error={table.syncError} /> : null}
      {data.description ? <Markdown source={data.description} className="max-w-3xl" /> : null}
      {data.rows.length === 0 ? (
        <EmptyState title="No reward rows">The bounty table lists no amounts.</EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full border-collapse text-[13px]" aria-label="Bounty table">
            <thead>
              <tr className="border-b border-line bg-surface text-left text-faint">
                <th scope="col" className="px-3 py-2 font-medium">
                  Asset
                </th>
                {REWARD_RATINGS.map((rating) => (
                  <th key={rating} scope="col" className="px-3 py-2 text-right font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <span className={cn("size-2 rounded-[2px]", RATING_DOT[rating])} aria-hidden />
                      {ratingLabel(data, rating)}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.id} className="border-b border-line last:border-b-0">
                  <th scope="row" className="max-w-md px-3 py-2 text-left font-normal">
                    <span className="block truncate font-mono text-ink" title={rowTitle(row)}>
                      {rowTitle(row)}
                    </span>
                    {row.assetType || row.description ? (
                      <span className="mt-0.5 block text-[12px] text-faint">
                        {[row.assetType ? assetTypeLabel(row.assetType) : null, row.description]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    ) : null}
                  </th>
                  {REWARD_RATINGS.map((rating) => {
                    const range = rowRange(row, rating);
                    return (
                      <td
                        key={rating}
                        className="px-3 py-2 text-right font-mono whitespace-nowrap tabular-nums"
                      >
                        {range ? (
                          <span className="text-ink">{formatBountyRange(range, currency)}</span>
                        ) : (
                          <span className="text-faint" aria-label="No reward">
                            —
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.updatedAt ? <p className="text-[12px] text-faint">Updated {formatDate(data.updatedAt)}</p> : null}
    </div>
  );
}
