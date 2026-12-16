import { KeyRound, Paperclip } from "lucide-react";
import type { ReactNode } from "react";
import { Markdown } from "@/components/markdown";
import { formatBytes } from "@/domain/format";
import { humanizeEnum, severityMethodLabel } from "@/domain/program-facts";
import type { Program, StandardsExclusion } from "@/ipc/programs";
import { useCustomFields } from "./use-program-extras";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-1.5 border-b border-line pb-4 last:border-b-0">
      <h3 className="text-[12px] font-medium tracking-wide text-faint uppercase">{title}</h3>
      {children}
    </section>
  );
}

function StandardsList({ items }: { items: readonly StandardsExclusion[] }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((item, index) => (
        <li key={`${item.platformStandard ?? ""}-${index}`}>
          <p className="text-ink">
            {item.platformStandard ? humanizeEnum(item.platformStandard) : "Unnamed standard"}
          </p>
          {item.justification ? <p className="text-[12px] text-muted">{item.justification}</p> : null}
        </li>
      ))}
    </ul>
  );
}

function signalText(signal: number): string {
  return `Signal of at least ${Number.isInteger(signal) ? signal : signal.toFixed(1)}`;
}

/** Plain lines describing what every submission must include. */
function requirementLines(program: Program): string[] {
  const requirements = program.submissionRequirements;
  if (!requirements) return [];
  const lines: string[] = [];
  if (requirements.assetRequired) lines.push("An asset from scope");
  if (requirements.weaknessRequired) lines.push("A weakness");
  if (requirements.signalRequirement !== null) lines.push(signalText(requirements.signalRequirement));
  if (requirements.severityCalculationMethods.length > 0) {
    lines.push(`Severity by ${requirements.severityCalculationMethods.map(severityMethodLabel).join(", ")}`);
  }
  return lines;
}

/** Plain lines describing whether the signed-in hacker can report right now. */
function eligibilityLines(program: Program): string[] {
  const eligibility = program.submissionEligibility;
  if (!eligibility) return [];
  const lines: string[] = [];
  if (eligibility.identityVerificationNeeded)
    lines.push("Verify your identity on HackerOne before reporting");
  if (eligibility.remainingTrialReports !== null) {
    const count = eligibility.remainingTrialReports;
    lines.push(`${count} trial ${count === 1 ? "report" : "reports"} remaining`);
  }
  if (eligibility.trialReportsExhaustedReason) lines.push(eligibility.trialReportsExhaustedReason);
  if (eligibility.subjectToSignalRequirement)
    lines.push("Your signal is checked against the program's requirement");
  return lines;
}

/**
 * The program's practical facts beside its policy: test credentials, submission requirements,
 * your eligibility, disclosure terms, opted-out standards, attachments and contact. Each part
 * renders only when the API returned it.
 */
export function ProgramFacts({ program }: { program: Program }) {
  const customFields = useCustomFields(program.handle, program.hasRequiredCustomFields === true);
  const requirements = requirementLines(program);
  const eligibility = eligibilityLines(program);
  const fields = customFields.data ?? [];
  const platform = program.platformStandardsExclusions ?? [];
  const exemplary = program.exemplaryStandardsExclusions ?? [];
  const attachments = program.attachments ?? [];
  const contact = program.contactEmail?.trim();

  const sections: ReactNode[] = [];
  if (program.introduction?.trim()) {
    sections.push(
      <Section key="intro" title="Introduction">
        <Markdown source={program.introduction} className="text-[13px]" />
      </Section>,
    );
  }
  if (program.gateway) {
    sections.push(
      <Section key="gateway" title="Gateway required">
        <p className="text-[13px] text-muted">
          Test only through HackerOne Gateway, a VPN the program requires for testing so it can tell your
          traffic apart.
        </p>
      </Section>,
    );
  }
  if (program.credentialsAvailable || program.credentialInstructions?.trim()) {
    sections.push(
      <Section key="credentials" title="Test credentials">
        {program.credentialsAvailable ? (
          <p className="flex items-center gap-1.5 text-ink">
            <KeyRound className="size-3.5 text-faint" aria-hidden />
            The program provides test accounts
          </p>
        ) : null}
        {program.credentialInstructions?.trim() ? (
          <div>
            <p className="text-[12px] text-faint">How to get them</p>
            <Markdown source={program.credentialInstructions} className="text-[13px]" />
          </div>
        ) : null}
      </Section>,
    );
  }
  if (requirements.length > 0 || fields.length > 0) {
    sections.push(
      <Section key="requirements" title="Every report needs">
        <ul className="flex list-disc flex-col gap-0.5 pl-4 text-ink marker:text-faint">
          {requirements.map((line) => (
            <li key={line}>{line}</li>
          ))}
          {fields.map((field) => (
            <li key={field.id}>
              {field.label}
              {field.required ? null : <span className="text-faint"> (optional)</span>}
              {field.helperText ? (
                <span className="block text-[12px] text-muted">{field.helperText}</span>
              ) : null}
            </li>
          ))}
        </ul>
        {program.hasRequiredCustomFields && fields.length === 0 && !customFields.syncing ? (
          <p className="text-[12px] text-muted">
            The program also asks for custom fields on the report form.
          </p>
        ) : null}
      </Section>,
    );
  }
  if (eligibility.length > 0) {
    sections.push(
      <Section key="eligibility" title="Your eligibility">
        <ul className="flex flex-col gap-0.5 text-ink">
          {eligibility.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Section>,
    );
  }
  if (program.disclosureDeclaration?.trim()) {
    sections.push(
      <Section key="disclosure" title="Disclosure declaration">
        <Markdown source={program.disclosureDeclaration} className="text-[13px]" />
      </Section>,
    );
  }
  if (platform.length > 0) {
    sections.push(
      <Section key="platform" title="Platform standards opted out of">
        <StandardsList items={platform} />
      </Section>,
    );
  }
  if (exemplary.length > 0) {
    sections.push(
      <Section key="exemplary" title="Exemplary standards opted out of">
        <StandardsList items={exemplary} />
      </Section>,
    );
  }
  if (attachments.length > 0) {
    sections.push(
      <Section key="attachments" title="Attachments">
        <ul className="flex flex-col gap-1">
          {attachments.map((attachment) => (
            <li key={attachment.id} className="flex items-center gap-2 text-[13px]">
              <Paperclip className="size-3.5 shrink-0 text-faint" aria-hidden />
              <span className="truncate text-ink">{attachment.fileName}</span>
              {attachment.fileSize !== null ? (
                <span className="shrink-0 font-mono text-faint">{formatBytes(attachment.fileSize)}</span>
              ) : null}
            </li>
          ))}
        </ul>
      </Section>,
    );
  }
  if (contact) {
    sections.push(
      <Section key="contact" title="Contact">
        <p className="selectable font-mono text-[13px] text-ink">{contact}</p>
      </Section>,
    );
  }

  if (sections.length === 0) return null;
  return (
    <aside aria-label="Program facts" className="flex w-full shrink-0 flex-col gap-4 lg:w-80">
      {sections}
    </aside>
  );
}
