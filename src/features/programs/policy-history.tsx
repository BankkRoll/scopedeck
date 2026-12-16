import { useMemo, useState } from "react";
import { formatDate, formatDateTime } from "@/domain/format";
import { diffLines, diffStats, foldUnchanged } from "@/domain/line-diff";
import { comparePolicyVersions, isQuiet, type FlagChange } from "@/domain/policy-history";
import { humanizeEnum } from "@/domain/program-facts";
import type { PolicyVersion } from "@/ipc/program-extras";
import { cn } from "@/lib/cn";

function flagText(value: boolean | null): string {
  if (value === null) return "not stated";
  return value ? "yes" : "no";
}

function FlagRow({ change }: { change: FlagChange }) {
  return (
    <li>
      <span className="text-ink">{change.label}</span>{" "}
      <span className="text-faint">
        {flagText(change.before)} →{" "}
        <span className={change.after ? "text-success" : "text-warning"}>{flagText(change.after)}</span>
      </span>
    </li>
  );
}

function ChangeList({ title, items, tone }: { title: string; items: string[]; tone: "added" | "removed" }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-[12px] text-faint">{title}</p>
      <ul className="mt-1 flex flex-col gap-0.5">
        {items.map((item) => (
          <li key={item} className={tone === "added" ? "text-success" : "text-danger"}>
            {tone === "added" ? "+ " : "− "}
            <span className="text-ink">{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function VersionDiff({ current, previous }: { current: PolicyVersion; previous: PolicyVersion | null }) {
  const lines = useMemo(() => diffLines(previous?.policy ?? "", current.policy ?? ""), [current, previous]);
  const folded = useMemo(() => foldUnchanged(lines), [lines]);
  const stats = diffStats(lines);
  const changes = comparePolicyVersions(current, previous);

  return (
    <section aria-label="Changes in this version" className="flex min-w-0 flex-1 flex-col gap-4">
      <header className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="font-medium text-ink">{formatDateTime(current.createdAt) || "Undated version"}</h3>
        <span className="text-[13px] text-faint">
          {previous
            ? `compared with ${formatDate(previous.createdAt) || "the previous version"}`
            : "oldest version fetched"}
        </span>
        {previous ? (
          <span className="font-mono text-[12px]">
            <span className="text-success">+{stats.added}</span>{" "}
            <span className="text-danger">−{stats.removed}</span>
          </span>
        ) : null}
      </header>
      {previous && !isQuiet(changes) ? (
        <div className="flex flex-col gap-3 rounded-md border border-line bg-surface px-3 py-2.5 text-[13px]">
          {changes.flags.length ? (
            <ul className="flex flex-col gap-0.5">
              {changes.flags.map((change) => (
                <FlagRow key={change.label} change={change} />
              ))}
            </ul>
          ) : null}
          <ChangeList title="Scope exclusions added" items={changes.exclusionsAdded} tone="added" />
          <ChangeList title="Scope exclusions removed" items={changes.exclusionsRemoved} tone="removed" />
          <ChangeList
            title="Standards opted out of"
            items={changes.standardsAdded.map(humanizeEnum)}
            tone="added"
          />
          <ChangeList
            title="Standards no longer opted out of"
            items={changes.standardsRemoved.map(humanizeEnum)}
            tone="removed"
          />
        </div>
      ) : null}
      {previous && stats.added === 0 && stats.removed === 0 ? (
        <p className="text-muted">The policy text did not change in this version.</p>
      ) : (
        <pre
          aria-label="Policy diff"
          className="selectable overflow-x-auto rounded-md border border-line bg-surface py-2 font-mono text-[12px] leading-5"
        >
          {folded.map((line, index) =>
            line.kind === "gap" ? (
              <div key={index} className="px-3 text-faint select-none">
                ⋯ {line.count} unchanged {line.count === 1 ? "line" : "lines"}
              </div>
            ) : (
              <div
                key={index}
                data-diff={line.kind}
                className={cn(
                  "px-3 whitespace-pre-wrap",
                  line.kind === "added" && "bg-success/10 text-ink",
                  line.kind === "removed" && "bg-danger/10 text-muted line-through decoration-danger/40",
                  line.kind === "same" && "text-muted",
                )}
              >
                <span className="mr-2 inline-block w-3 text-faint select-none" aria-hidden>
                  {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " "}
                </span>
                {line.text || " "}
              </div>
            ),
          )}
        </pre>
      )}
    </section>
  );
}

/** Policy versions by date; picking one shows its text diff and changed commitments. */
export function PolicyHistory({ versions }: { versions: readonly PolicyVersion[] }) {
  const [selectedId, setSelectedId] = useState(versions[0]?.id ?? null);
  const index = Math.max(
    0,
    versions.findIndex((version) => version.id === selectedId),
  );
  const current = versions[index];
  if (!current) return <p className="text-muted">No policy versions were returned for this program.</p>;
  const previous = versions[index + 1] ?? null;

  return (
    <div className="flex flex-col gap-4 md:flex-row">
      <nav aria-label="Policy versions" className="shrink-0 md:w-48">
        <ul className="flex flex-col gap-0.5">
          {versions.map((version, position) => (
            <li key={version.id}>
              <button
                type="button"
                aria-current={version.id === current.id ? "true" : undefined}
                onClick={() => {
                  setSelectedId(version.id);
                }}
                className={cn(
                  "flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-[13px] text-muted transition-colors hover:bg-hover hover:text-ink",
                  version.id === current.id && "bg-hover text-ink",
                )}
              >
                <span>{formatDate(version.createdAt) || "Undated"}</span>
                {position === 0 ? <span className="text-[12px] text-faint">Current</span> : null}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <VersionDiff current={current} previous={previous} />
    </div>
  );
}
