import { AlertTriangle, CircleAlert, Info } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** Props for {@link FormStep}. */
export interface FormStepProps {
  /**
   * Position in the form; numbers are assigned in render order so hidden steps leave no gap.
   * `null` marks the closing review entry, which hackerone.com leaves unnumbered.
   */
  step: number | null;
  /** `id` of the heading, for `aria-labelledby` and the step list. */
  headingId: string;
  heading: string;
  helper: ReactNode;
  /** Adds hackerone.com's "(optional)" suffix to the heading. */
  optional?: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * One numbered section of the report form, laid out like hackerone.com's wizard: a step marker
 * on a vertical rule, then a bold heading with helper text above the section's fields.
 */
export function FormStep({
  step,
  headingId,
  heading,
  helper,
  optional = false,
  children,
  className,
}: FormStepProps) {
  return (
    <section aria-labelledby={headingId} className={cn("group/step relative flex gap-4", className)}>
      <div className="flex flex-col items-center" aria-hidden>
        <span
          className={cn(
            "grid size-6 shrink-0 place-items-center rounded-full border text-[12px] font-medium tabular-nums",
            step === null ? "border-accent bg-accent text-accent-ink" : "border-line-strong text-muted",
          )}
        >
          {step ?? <span className="size-1.5 rounded-full bg-accent-ink" />}
        </span>
        <span className="mt-1 w-px flex-1 bg-line group-last/step:hidden" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 pb-8">
        <div className="flex flex-col gap-0.5 pt-0.5">
          <h2 id={headingId} className="text-[14px] font-semibold text-ink">
            {heading}
            {optional ? <span className="font-normal text-faint"> (optional)</span> : null}
          </h2>
          <div className="text-[13px] text-faint">{helper}</div>
        </div>
        {children}
      </div>
    </section>
  );
}

const CALLOUT_ICON = { info: Info, warning: AlertTriangle, danger: CircleAlert } as const;
const CALLOUT_TONE = { info: "text-link", warning: "text-warning", danger: "text-danger" } as const;

/** Props for {@link Callout}. */
export interface CalloutProps {
  tone: keyof typeof CALLOUT_ICON;
  title: string;
  children?: ReactNode;
  className?: string;
}

/** An inline notice inside a step, in the style of the app's error notices. */
export function Callout({ tone, title, children, className }: CalloutProps) {
  const Icon = CALLOUT_ICON[tone];
  return (
    <div
      className={cn(
        "flex items-start gap-2.5 rounded-md border border-line bg-raised px-3 py-2.5 text-[13px]",
        className,
      )}
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", CALLOUT_TONE[tone])} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-ink">{title}</p>
        {children ? <div className="mt-0.5 text-muted">{children}</div> : null}
      </div>
    </div>
  );
}
