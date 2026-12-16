import type { ReactNode } from "react";
import type { ScopeExclusion } from "@/ipc/programs";
import type { DraftContent } from "@/ipc/workspace";
import { ExternalLink } from "@/components/external-link";
import { Markdown } from "@/components/markdown";
import { SeverityLabel } from "@/components/status";
import { Checkbox } from "@/components/ui/checkbox";
import type { SeverityChoice, SubmissionPath } from "@/domain/composer-validation";

/** Props for {@link ReviewFields}. */
export interface ReviewFieldsProps {
  content: DraftContent;
  programName: string | null;
  assetLabel: string | null;
  weaknessLabel: string | null;
  cvss: { vector: string; score: number } | null;
  /** The severity step's with/without choice, to tell an unrated report from one sent without. */
  severityChoice: SeverityChoice;
  exclusions: readonly ScopeExclusion[];
  exclusionsId: string;
  exclusionsError: string | undefined;
  onExclusionsChange: (ids: string[]) => void;
  path: SubmissionPath;
  /** hackerone.com's own submission form for the program, for fields the API cannot send. */
  websiteFormUrl: string | null;
  children: ReactNode;
}

function Preview({ label, markdown }: { label: string; markdown: string }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-[13px] font-medium text-muted">{label}</h3>
      <div className="rounded-md border border-line bg-surface px-4 py-3">
        <Markdown source={markdown} />
      </div>
    </div>
  );
}

/**
 * The closing "Review and submit your report" entry: a read-only rendering of what will be sent,
 * the program's exclusions to confirm, and the submit action passed as `children`.
 */
export function ReviewFields({
  content,
  programName,
  assetLabel,
  weaknessLabel,
  cvss,
  severityChoice,
  exclusions,
  exclusionsId,
  exclusionsError,
  onExclusionsChange,
  path,
  websiteFormUrl,
  children,
}: ReviewFieldsProps) {
  const title = content.title.trim();
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-md border border-line bg-surface px-4 py-3 text-[13px]">
        <dt className="text-faint">Program</dt>
        <dd className="text-ink">{programName ?? "Not chosen"}</dd>
        <dt className="text-faint">Asset</dt>
        <dd className="truncate text-ink">{assetLabel ?? "None"}</dd>
        <dt className="text-faint">Weakness</dt>
        <dd className="text-ink">{weaknessLabel ?? "None"}</dd>
        <dt className="text-faint">Severity</dt>
        <dd className="flex min-w-0 flex-wrap items-center gap-x-2 text-ink">
          {content.severityRating ? (
            <SeverityLabel rating={content.severityRating} />
          ) : severityChoice === "with" ? (
            "Not rated yet, so sent without severity"
          ) : (
            "Without severity"
          )}
          {cvss ? (
            <span className="font-mono text-[12px] break-all text-faint">
              {cvss.score.toFixed(1)} · {cvss.vector}
            </span>
          ) : null}
        </dd>
      </dl>

      {title ? <Preview label="Title:" markdown={title} /> : null}
      {content.vulnerabilityInformation.trim() ? (
        <Preview label="Description:" markdown={content.vulnerabilityInformation} />
      ) : null}
      {content.impact.trim() ? <Preview label="Impact:" markdown={content.impact} /> : null}

      {exclusions.length > 0 ? (
        <fieldset id={exclusionsId} className="flex flex-col gap-2.5">
          <legend className="mb-1.5 text-[13px] font-medium text-muted">
            Confirm the finding is not in an excluded category
          </legend>
          {exclusions.map((exclusion) => {
            const checked = content.acknowledgedExclusions.includes(exclusion.id);
            return (
              <label key={exclusion.id} className="flex items-start gap-2.5 text-[13px]">
                <Checkbox
                  checked={checked}
                  onCheckedChange={(next) => {
                    onExclusionsChange(
                      next
                        ? [...content.acknowledgedExclusions, exclusion.id]
                        : content.acknowledgedExclusions.filter((id) => id !== exclusion.id),
                    );
                  }}
                  className="mt-0.5"
                />
                <span>
                  <span className="text-ink">{exclusion.category ?? "Uncategorised"}</span>
                  {exclusion.details ? <span className="block text-faint">{exclusion.details}</span> : null}
                </span>
              </label>
            );
          })}
          {exclusionsError ? <p className="text-[13px] text-danger">{exclusionsError}</p> : null}
        </fieldset>
      ) : null}

      <div className="flex flex-col gap-1.5 text-[13px] text-faint">
        <p>
          {path === "intent"
            ? "This report goes through a report intent so its attachments upload with it. You review the intent before HackerOne creates the report."
            : "This report is sent with POST /v1/hackers/reports. You review the exact request body before it is sent."}
        </p>
        <p>
          Submitting means you agree to HackerOne's Terms and Conditions and have read its Code of Conduct,
          Privacy Policy and Disclosure Guidelines.
        </p>
        {websiteFormUrl ? (
          <p>
            Some programs ask extra questions that the Hacker API cannot submit. If this one does, finish the
            report on <ExternalLink href={websiteFormUrl}>hackerone.com</ExternalLink>.
          </p>
        ) : null}
      </div>
      {children}
    </div>
  );
}
