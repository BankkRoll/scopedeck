import { useId, useRef, useState, type KeyboardEvent } from "react";
import type { SeverityRating } from "@/ipc/common";
import { cn } from "@/lib/cn";
import {
  CVSS_METRICS,
  CVSS_METRIC_ORDER,
  baseScore,
  formatVector,
  parseVector,
  severityFor,
  type CvssMetricValue,
  type CvssMetrics,
} from "@/domain/cvss";
import {
  CVSS4_METRICS,
  CVSS4_METRIC_ORDER,
  baseScore4,
  formatVector4,
  parseVector4,
  type Cvss4Metrics,
} from "@/domain/cvss4";
import { Input } from "@/components/ui/field";

/** A CVSS version the calculator can show. `3.0` writes `CVSS:3.0/` vectors with the v3 metrics. */
export type CvssCalculatorVersion = "3.0" | "3.1" | "4.0";

/** Props for {@link CvssCalculator}. */
export interface CvssCalculatorProps {
  /** Which version's base metrics to show. Defaults to 3.1. */
  version?: CvssCalculatorVersion;
  /** The current vector, or `null` when none has been chosen. Vectors of another version are treated as `null`. */
  value: string | null;
  /** Scores a complete vector of this version. Defaults to the version's base score. */
  score?: (vector: string) => number;
  /** Called with a complete vector whenever every base metric has a value. */
  onChange: (vector: string, score: number, severity: SeverityRating) => void;
  /** `stack` (default) suits a narrow sidebar; `grid` lays the metrics out in two columns. */
  layout?: "stack" | "grid";
}

type Selection = Partial<Record<string, string>>;

interface MetricDefinition {
  key: string;
  label: string;
  description: string;
  values: readonly CvssMetricValue[];
}

/** Everything the calculator needs to know about one CVSS version. */
interface CvssSystem {
  prefix: string;
  metrics: readonly MetricDefinition[];
  parse: (vector: string) => Selection | null;
  format: (complete: Record<string, string>) => string;
  score: (vector: string) => number;
  placeholder: string;
  invalid: string;
}

const v3Metrics: readonly MetricDefinition[] = CVSS_METRIC_ORDER.map((key) => CVSS_METRICS[key]);
const v4Metrics: readonly MetricDefinition[] = CVSS4_METRIC_ORDER.map((key) => CVSS4_METRICS[key]);

function v3System(version: "3.0" | "3.1"): CvssSystem {
  return {
    prefix: `CVSS:${version}`,
    metrics: v3Metrics,
    parse: (vector) => {
      const parsed = parseVector(vector);
      return parsed ? { ...parsed } : null;
    },
    // The selection holds only values taken from each metric's definition, so it is a valid set.
    format: (complete) => formatVector(complete as unknown as CvssMetrics, version),
    score: (vector) => {
      const parsed = parseVector(vector);
      return parsed ? baseScore(parsed) : 0;
    },
    placeholder: `CVSS:${version}/AV:N/AC:L/…`,
    invalid: "Not a valid CVSS 3.0 or 3.1 vector.",
  };
}

const SYSTEMS: Record<CvssCalculatorVersion, CvssSystem> = {
  "3.0": v3System("3.0"),
  "3.1": v3System("3.1"),
  "4.0": {
    prefix: "CVSS:4.0",
    metrics: v4Metrics,
    parse: (vector) => {
      const parsed = parseVector4(vector);
      return parsed ? { ...parsed } : null;
    },
    format: (complete) => formatVector4(complete as unknown as Cvss4Metrics),
    score: (vector) => {
      const parsed = parseVector4(vector);
      return parsed ? baseScore4(parsed) : 0;
    },
    placeholder: "CVSS:4.0/AV:N/AC:L/AT:N/…",
    invalid: "Not a valid CVSS 4.0 vector.",
  },
};

const SEVERITY_DOT: Record<SeverityRating, string> = {
  critical: "bg-sev-critical",
  high: "bg-sev-high",
  medium: "bg-sev-medium",
  low: "bg-sev-low",
  none: "bg-sev-none",
};

const SEVERITY_LABEL: Record<SeverityRating, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  none: "None",
};

function complete(system: CvssSystem, selection: Selection): Record<string, string> | null {
  const result: Record<string, string> = {};
  for (const metric of system.metrics) {
    const value = selection[metric.key];
    if (value === undefined) return null;
    result[metric.key] = value;
  }
  return result;
}

function partialVector(system: CvssSystem, selection: Selection): string {
  return [system.prefix, ...system.metrics.map(({ key }) => `${key}:${selection[key] ?? "_"}`)].join("/");
}

/**
 * A compact CVSS base score calculator for v3.0, v3.1 or v4.0. Each metric is a radio group of
 * segmented buttons with arrow-key navigation; the live vector, score and severity update as
 * metrics are chosen. A vector can also be pasted into the input at the bottom.
 *
 * @example
 * <CvssCalculator version="4.0" value={vector} onChange={(vector, score, severity) => save({ vector, severity })} />
 */
export function CvssCalculator({
  version = "3.1",
  value,
  score,
  onChange,
  layout = "stack",
}: CvssCalculatorProps) {
  const system = SYSTEMS[version];
  const scoreOf = score ?? system.score;
  const parseOwn = (vector: string | null): Selection | null =>
    vector?.trim().startsWith(`${system.prefix}/`) ? system.parse(vector) : null;
  const [selection, setSelection] = useState<Selection>(() => parseOwn(value) ?? {});
  const [syncedValue, setSyncedValue] = useState(value);
  const [pasted, setPasted] = useState("");
  const [pasteError, setPasteError] = useState(false);
  const pasteId = useId();
  const pasteErrorId = useId();

  // Adopt a new `value` from the parent during render (React's "adjusting state when a prop
  // changes" pattern), but not when it is just the echo of our own last change.
  if (value !== syncedValue) {
    setSyncedValue(value);
    const parsed = parseOwn(value);
    const parsedComplete = parsed ? complete(system, parsed) : null;
    const current = complete(system, selection);
    if (parsedComplete && (!current || system.format(current) !== system.format(parsedComplete)))
      setSelection(parsedComplete);
    else if (!parsed && value === null) setSelection({});
  }

  const apply = (next: Selection) => {
    setSelection(next);
    const metrics = complete(system, next);
    if (!metrics) return;
    const vector = system.format(metrics);
    const nextScore = scoreOf(vector);
    setSyncedValue(vector);
    onChange(vector, nextScore, severityFor(nextScore));
  };

  // A v3 vector of the other minor version is accepted and rewritten with this calculator's prefix.
  const commitPaste = (text: string): boolean => {
    const parsed = system.parse(text);
    if (!parsed) return false;
    setPasted("");
    setPasteError(false);
    apply(parsed);
    return true;
  };

  const metrics = complete(system, selection);
  const vector = metrics ? system.format(metrics) : partialVector(system, selection);
  const currentScore = metrics ? scoreOf(vector) : null;
  const severity = currentScore === null ? null : severityFor(currentScore);
  const remaining = system.metrics.filter(({ key }) => selection[key] === undefined).length;

  return (
    <div className="flex flex-col gap-3 text-[13px]">
      <div className="flex flex-col gap-1.5 rounded-md border border-line bg-surface p-2.5">
        <div className="flex items-baseline justify-between gap-2" aria-live="polite">
          {currentScore !== null && severity !== null ? (
            <>
              <span className="text-[20px] leading-none font-semibold text-ink tabular-nums">
                {currentScore.toFixed(1)}
              </span>
              <span className="inline-flex items-center gap-1.5 text-ink">
                <span className={cn("size-2 rounded-[2px]", SEVERITY_DOT[severity])} aria-hidden />
                {SEVERITY_LABEL[severity]}
              </span>
            </>
          ) : (
            <span className="text-faint">
              Choose {remaining} more {remaining === 1 ? "metric" : "metrics"} to score
            </span>
          )}
        </div>
        <output
          aria-label="CVSS vector"
          className={cn("font-mono text-[13px] break-all select-text", metrics ? "text-muted" : "text-faint")}
        >
          {vector}
        </output>
      </div>

      <div className={layout === "grid" ? "grid grid-cols-2 gap-x-4 gap-y-3" : "flex flex-col gap-3"}>
        {system.metrics.map((metric) => (
          <MetricGroup
            key={metric.key}
            definition={metric}
            selected={selection[metric.key]}
            onSelect={(next) => {
              apply({ ...selection, [metric.key]: next });
            }}
          />
        ))}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={pasteId} className="font-medium text-muted">
          Paste a vector
        </label>
        <Input
          id={pasteId}
          value={pasted}
          placeholder={system.placeholder}
          spellCheck={false}
          autoComplete="off"
          className="font-mono"
          aria-invalid={pasteError || undefined}
          aria-describedby={pasteError ? pasteErrorId : undefined}
          onChange={(event) => {
            const text = event.target.value;
            setPasted(text);
            setPasteError(false);
            commitPaste(text);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (pasted.trim() && !commitPaste(pasted)) setPasteError(true);
          }}
          onBlur={() => {
            if (pasted.trim() && !commitPaste(pasted)) setPasteError(true);
          }}
        />
        {pasteError ? (
          <p id={pasteErrorId} className="text-danger">
            {system.invalid}
          </p>
        ) : null}
      </div>
    </div>
  );
}

interface MetricGroupProps {
  definition: MetricDefinition;
  selected: string | undefined;
  onSelect: (value: string) => void;
}

function MetricGroup({ definition, selected, onSelect }: MetricGroupProps) {
  const labelId = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const options = definition.values;
  const selectedIndex = options.findIndex((option) => option.value === selected);
  // Roving tabindex: the checked radio is the tab stop, or the first one when none is checked.
  const tabStop = selectedIndex === -1 ? 0 : selectedIndex;

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    let next: number | null = null;
    if (step !== 0) next = (index + step + options.length) % options.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = options.length - 1;
    if (next === null) return;
    event.preventDefault();
    const option = options[next];
    if (!option) return;
    onSelect(option.value);
    buttons.current[next]?.focus();
  };

  return (
    <div className="flex flex-col gap-1.5">
      <span id={labelId} className="font-medium text-muted" title={definition.description}>
        {definition.label}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        className="flex rounded-md border border-line bg-raised p-0.5"
      >
        {options.map((option, index) => {
          const checked = option.value === selected;
          return (
            <button
              key={option.value}
              ref={(element) => {
                buttons.current[index] = element;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={index === tabStop ? 0 : -1}
              title={option.description}
              onClick={() => {
                onSelect(option.value);
              }}
              onKeyDown={(event) => {
                onKeyDown(event, index);
              }}
              className={cn(
                "h-7 min-w-0 flex-1 cursor-default truncate rounded-[5px] px-1.5 text-[13px] transition-colors duration-100 select-none focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus",
                checked ? "bg-accent text-accent-ink" : "text-muted hover:bg-hover hover:text-ink",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
