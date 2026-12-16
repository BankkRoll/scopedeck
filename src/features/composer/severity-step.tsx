import type { SeverityRating } from "@/ipc/common";
import type { StructuredScope } from "@/ipc/programs";
import { CvssCalculator } from "@/components/cvss-calculator";
import { Select } from "@/components/ui/select";
import { SEVERITY_ORDER, exceedsMaxSeverity, type SeverityChoice } from "@/domain/composer-validation";
import { humanize } from "@/domain/format";
import {
  METHOD_VERSION,
  SEVERITY_METHODS,
  convertVector,
  scoreVector,
  type SeverityMethod,
} from "@/domain/severity-method";
import { cn } from "@/lib/cn";
import { Callout } from "./form-step";

const SEVERITY_DOT: Record<SeverityRating, string> = {
  none: "bg-sev-none",
  low: "bg-sev-low",
  medium: "bg-sev-medium",
  high: "bg-sev-high",
  critical: "bg-sev-critical",
};

/** Props for {@link SeverityFields}. */
export interface SeverityFieldsProps {
  choice: SeverityChoice;
  method: SeverityMethod;
  /** The methods the program allows, in HackerOne's order. */
  methods: readonly SeverityMethod[];
  rating: SeverityRating | null;
  /** The vector recorded in the report body, of any CVSS version. */
  cvssVector: string | null;
  /** The selected asset, whose maximum severity is surfaced. */
  scope: StructuredScope | undefined;
  /** `id` given to the first radio, so the step list can focus the section. */
  focusId: string;
  onChoiceChange: (choice: SeverityChoice) => void;
  onMethodChange: (method: SeverityMethod) => void;
  onRatingChange: (rating: SeverityRating) => void;
  onCvssChange: (vector: string, rating: SeverityRating) => void;
}

function ChoiceCard({
  id,
  checked,
  label,
  onSelect,
}: {
  id?: string;
  checked: boolean;
  label: string;
  onSelect: () => void;
}) {
  return (
    <button
      id={id}
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      className={cn(
        "flex w-full cursor-default items-center gap-2.5 rounded-md border bg-surface px-3 py-2.5 text-left text-[13px] text-ink transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
        checked ? "border-line-strong" : "border-line hover:border-line-strong",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "grid size-3.5 shrink-0 place-items-center rounded-full border",
          checked ? "border-accent" : "border-line-strong",
        )}
      >
        {checked ? <span className="size-1.5 rounded-full bg-accent" /> : null}
      </span>
      {label}
    </button>
  );
}

/**
 * The severity step's fields, as on hackerone.com: an explicit "without severity" or "with
 * severity" choice, then a calculation method. Manual ratings map straight to `severity_rating`;
 * a CVSS score sets the rating and records the vector in the report body, because the Hacker API
 * takes no vector.
 */
export function SeverityFields({
  choice,
  method,
  methods,
  rating,
  cvssVector,
  scope,
  focusId,
  onChoiceChange,
  onMethodChange,
  onRatingChange,
  onCvssChange,
}: SeverityFieldsProps) {
  const max = scope?.maxSeverity?.toLowerCase() ?? null;
  const capped = max !== null && max !== "critical";
  const exceeded = exceedsMaxSeverity(rating, max);
  const methodOptions = SEVERITY_METHODS.filter((option) => methods.includes(option.value));
  const requirements = scope
    ? {
        confidentiality: scope.confidentialityRequirement,
        integrity: scope.integrityRequirement,
        availability: scope.availabilityRequirement,
      }
    : null;

  return (
    <div className="flex flex-col gap-3">
      {scope && capped && !exceeded ? (
        <Callout tone="info" title="Maximum severity rating">
          {scope.assetIdentifier} has a maximum severity rating of {max}. When adding or updating the severity
          of reports for this asset, the severity will be limited to {max} or lower.
        </Callout>
      ) : null}
      {scope && exceeded ? (
        <Callout tone="warning" title="Above the maximum severity rating">
          {scope.assetIdentifier} has a maximum severity rating of {max}. HackerOne limits reports for this
          asset to {max} or lower.
        </Callout>
      ) : null}
      <div role="radiogroup" aria-label="Severity" className="flex flex-col gap-2">
        <ChoiceCard
          id={focusId}
          checked={choice === "without"}
          label="Submit report without severity"
          onSelect={() => {
            onChoiceChange("without");
          }}
        />
        <ChoiceCard
          checked={choice === "with"}
          label="Submit report with severity"
          onSelect={() => {
            onChoiceChange("with");
          }}
        />
      </div>
      {choice === "with" ? (
        <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-3">
          <div className="flex items-center gap-3">
            <label className="text-[13px] font-medium text-muted" htmlFor={`${focusId}-method`}>
              Calculation method
            </label>
            <Select
              id={`${focusId}-method`}
              value={method}
              options={methodOptions}
              onValueChange={onMethodChange}
              className="w-48"
            />
          </div>
          {method === "manual" ? (
            <div role="radiogroup" aria-label="Rating" className="grid grid-cols-5 gap-1">
              {SEVERITY_ORDER.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={rating === option}
                  onClick={() => {
                    onRatingChange(option);
                  }}
                  className="inline-flex h-8 cursor-default items-center justify-center gap-1.5 rounded-md border border-line px-1 text-[13px] text-muted transition-colors hover:border-line-strong hover:text-ink aria-checked:border-line-strong aria-checked:bg-raised aria-checked:text-ink"
                >
                  <span className={cn("size-1.5 shrink-0 rounded-full", SEVERITY_DOT[option])} aria-hidden />
                  {humanize(option)}
                </button>
              ))}
            </div>
          ) : (
            <>
              {method === "cvss_4_0" ? (
                <p className="text-[13px] text-faint">
                  Base metrics. Threat, environmental and supplemental metrics are left unset.
                </p>
              ) : null}
              {method === "cvss_3_0_hackerone" ? <HackerOne30Note scope={scope} /> : null}
              <CvssCalculator
                key={method}
                layout="grid"
                version={METHOD_VERSION[method]}
                value={cvssVector ? convertVector(cvssVector, method) : null}
                score={
                  method === "cvss_3_0_hackerone"
                    ? (vector) => scoreVector(vector, requirements)?.score ?? 0
                    : undefined
                }
                onChange={(vector, _score, severity) => {
                  onCvssChange(vector, severity);
                }}
              />
              <p className="text-[13px] text-faint">
                The Hacker API accepts a rating only, so the vector is added to the description under a CVSS
                heading.
              </p>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

const REQUIREMENT_LABEL: Record<string, string> = {
  none: "None",
  low: "Low",
  medium: "Medium",
  high: "High",
};

function requirementLabel(value: string | null): string {
  return REQUIREMENT_LABEL[value?.trim().toLowerCase() ?? ""] ?? "Not defined";
}

/** Explains which asset requirements HackerOne's CVSS 3.0 folds into the score. */
function HackerOne30Note({ scope }: { scope: StructuredScope | undefined }) {
  if (!scope) {
    return (
      <p className="text-[13px] text-faint">
        HackerOne's CVSS 3.0 applies the asset's confidentiality, integrity and availability requirements.
        With no asset selected, this is the base score.
      </p>
    );
  }
  return (
    <p className="text-[13px] text-faint">
      HackerOne's CVSS 3.0 applies {scope.assetIdentifier}'s requirements: confidentiality{" "}
      {requirementLabel(scope.confidentialityRequirement)}, integrity{" "}
      {requirementLabel(scope.integrityRequirement)}, availability{" "}
      {requirementLabel(scope.availabilityRequirement)}.
    </p>
  );
}
