import { History } from "lucide-react";
import { useState } from "react";
import { Markdown } from "@/components/markdown";
import { EmptyState, ErrorNotice } from "@/components/status";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/domain/format";
import { daysAgo, recentPolicyChangeDays } from "@/domain/policy-history";
import type { Program } from "@/ipc/programs";
import { PolicyHistory } from "./policy-history";
import { ProgramFacts } from "./program-facts";
import { usePolicyVersions } from "./use-program-extras";

/** The policy text with its change history, beside the program's facts. */
export function PolicyTab({ handle, program }: { handle: string; program: Program | null | undefined }) {
  const versions = usePolicyVersions(handle);
  const [showHistory, setShowHistory] = useState(false);
  const list = versions.data ?? [];
  const changedDays = recentPolicyChangeDays(list);
  const hasHistory = list.length > 1;

  return (
    <div className="flex flex-col gap-8 px-5 py-4 lg:flex-row">
      <div className="flex max-w-3xl min-w-0 flex-1 flex-col gap-3">
        <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-3">
            <h2 className="text-[13px] font-medium text-ink">{showHistory ? "Policy history" : "Policy"}</h2>
            {changedDays !== null ? (
              <span className="text-[13px] text-warning" title={formatDate(list[0]?.createdAt)}>
                Policy changed {daysAgo(changedDays)}
              </span>
            ) : null}
          </div>
          {hasHistory || showHistory ? (
            <Button
              size="sm"
              variant={showHistory ? "secondary" : "ghost"}
              aria-pressed={showHistory}
              onClick={() => {
                setShowHistory((current) => !current);
              }}
            >
              <History />
              History
              <span className="font-mono text-faint">{list.length}</span>
            </Button>
          ) : null}
        </div>
        {showHistory && versions.syncError ? <ErrorNotice error={versions.syncError} /> : null}
        {showHistory ? (
          <PolicyHistory versions={list} />
        ) : program?.policy ? (
          <Markdown source={program.policy} />
        ) : (
          <EmptyState title="No policy text">The API returned no policy for this program.</EmptyState>
        )}
      </div>
      {program && !showHistory ? <ProgramFacts program={program} /> : null}
    </div>
  );
}
