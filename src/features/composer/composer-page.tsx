/**
 * The report composer, laid out like hackerone.com's "Submit Vulnerability Report" form.
 *
 * Responsibilities:
 * - Present the website's numbered steps in its order (asset, report template, weakness,
 *   severity, proof of concept, then review and submit), with its labels, helper text and
 *   required fields, preceded by the program choice the website gets from its URL.
 * - Keep one draft per editor session and autosave it.
 * - Hand the finished draft to the submit dialog, which shows the exact payload and the
 *   "Attention required" prompts before anything is sent.
 *
 * Website fields the Hacker API cannot carry are not imitated: a CVSS vector travels in the
 * description, attachments need the report intent path, and custom fields are left to the
 * website's own form.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Check, Circle, CircleAlert, Paperclip, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { describeError, toAppError } from "@/ipc/errors";
import { profileCached } from "@/ipc/profile";
import type { StructuredScope } from "@/ipc/programs";
import { draftAttachmentRemove, draftAttachmentsPick, draftDelete } from "@/ipc/workspace";
import { Markdown } from "@/components/markdown";
import { ExternalLink } from "@/components/external-link";
import { MarkdownEditor } from "@/components/markdown-editor";
import { ProgramAvatar } from "@/components/program-avatar";
import { ErrorNotice, PageHeader } from "@/components/status";
import { Kbd } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { controlClass } from "@/components/ui/field";
import {
  TITLE_LIMIT,
  attentionRequired,
  canSubmit,
  programNotices,
  programRules,
  submissionPath,
  toNewReport,
  validateDraft,
  type ComposerField,
  type ComposerProblem,
  type SeverityChoice,
} from "@/domain/composer-validation";
import type { AssetRequirements } from "@/domain/cvss";
import { extractCvssVector, removeCvssSection, upsertCvssSection } from "@/domain/cvss-section";
import type { AssistantProgramContext } from "@/domain/ai-prompts";
import { hackerOne } from "@/domain/deep-links";
import { draftQuality, hasPlaceholders, type DraftQuality } from "@/domain/draft-quality";
import { assetTypeLabel, formatBytes, formatRelative } from "@/domain/format";
import { intentDescription } from "@/domain/intent-description";
import { groupByAssetType, submittableScopes } from "@/domain/scope-eligibility";
import {
  allowedMethods,
  convertVector,
  initialMethod,
  scoreVector,
  vectorMethod,
  type SeverityMethod,
} from "@/domain/severity-method";
import { cn } from "@/lib/cn";
import { MOD_LABEL } from "@/features/shell/shortcuts";
import { usePrograms, useProgram } from "@/features/programs/use-programs";
import { BountyRange } from "@/features/programs/bounty-range";
import { queryKeys } from "@/query/keys";
import { AssistantSheet } from "./assistant-sheet";
import { DraftsDialog } from "./drafts-dialog";
import { Callout, FormStep } from "./form-step";
import { ImportDialog } from "./import-dialog";
import { ReviewFields } from "./review-step";
import { SeverityFields } from "./severity-step";
import { SubmitDialog, type SubmitPlan } from "./submit-dialog";
import { TemplatePicker } from "./template-step";
import { TemplatesDialog } from "./templates-dialog";
import { useDraft, type SaveState } from "./use-draft";

// -----------------------------------------------------------------------------
// Step list
// -----------------------------------------------------------------------------

type StepKey = "program" | "asset" | "template" | "weakness" | "severity" | "poc" | "review";

interface Step {
  key: StepKey;
  label: string;
  /** `null` for the closing review entry, which is not numbered. */
  number: number | null;
  optional: boolean;
  done: boolean;
  fields: readonly ComposerField[];
  /** Element id to scroll to and focus. */
  focus: string;
}

function SaveIndicator({ state }: { state: SaveState }) {
  if (state.kind === "saving") return <span>Saving</span>;
  if (state.kind === "saved") return <span>Saved {formatRelative(state.at)}</span>;
  if (state.kind === "failed") return <span className="text-danger">{describeError(state.error).title}</span>;
  return <span>Drafts save as you type</span>;
}

function StepRail({
  steps,
  problems,
  onSelect,
}: {
  steps: readonly Step[];
  problems: readonly ComposerProblem[];
  onSelect: (step: Step) => void;
}) {
  return (
    <nav aria-label="Report steps" className="flex flex-col gap-0.5 p-4">
      {steps.map((step) => {
        const failing = problems.some((problem) => problem.blocking && step.fields.includes(problem.field));
        const Icon = failing ? CircleAlert : step.done ? Check : Circle;
        return (
          <button
            key={step.key}
            type="button"
            onClick={() => {
              onSelect(step);
            }}
            className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-muted transition-colors hover:bg-raised hover:text-ink"
          >
            <Icon
              aria-hidden
              className={cn(
                "size-3.5 shrink-0",
                failing ? "text-danger" : step.done ? "text-accent" : "text-faint",
              )}
            />
            <span className={cn("min-w-0 flex-1 truncate", step.done && "text-ink")}>
              {step.number === null ? step.label : `${step.number}. ${step.label}`}
            </span>
            {step.optional ? <span className="text-[11px] text-faint">Optional</span> : null}
            <span className="sr-only">{failing ? "needs attention" : step.done ? "done" : "to do"}</span>
          </button>
        );
      })}
    </nav>
  );
}

function QualityPanel({ quality }: { quality: DraftQuality }) {
  const failing = quality.checks.filter((check) => !check.passed);
  return (
    <section aria-label="Draft quality" className="mt-auto flex flex-col gap-2.5 border-t border-line p-4">
      <div className="flex items-baseline justify-between">
        <h3 className="text-[13px] font-medium text-muted">Draft quality</h3>
        <span className="font-mono text-[13px] text-ink tabular-nums">{quality.score}/100</span>
      </div>
      <div
        role="meter"
        aria-label="Draft quality"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={quality.score}
        className="h-1 overflow-hidden rounded-full bg-raised"
      >
        <div
          className="h-full rounded-full bg-accent transition-[width]"
          style={{ width: `${quality.score}%` }}
        />
      </div>
      {failing.length === 0 ? (
        <p className="text-[13px] text-faint">Every check passes.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {failing.map((check) => (
            <li key={check.id} className="text-[12px] leading-snug">
              <span className="text-ink">{check.label}</span>
              <span className="block text-faint">{check.hint}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A labelled control inside the proof of concept step, with hackerone.com's required marker. */
function PocField({
  label,
  htmlFor,
  helperId,
  helper,
  error,
  required = false,
  aside,
  children,
}: {
  label: string;
  htmlFor?: string;
  helperId: string;
  helper: ReactNode;
  error: string | undefined;
  required?: boolean;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const Label = htmlFor ? "label" : "h3";
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <Label {...(htmlFor ? { htmlFor } : {})} className="text-[13px] font-medium text-ink">
            {label}
            {required ? (
              <span className="text-danger" aria-hidden>
                {" "}
                *
              </span>
            ) : null}
          </Label>
          <div id={helperId} className="text-[13px] text-faint">
            {helper}
          </div>
        </div>
        {aside}
      </div>
      {children}
      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
    </div>
  );
}

function websiteFormUrl(handle: string): string {
  return `${hackerOne.program(handle)}/reports/new?type=team&report_type=vulnerability`;
}

function assetRequirements(scope: StructuredScope | undefined): AssetRequirements | null {
  return scope
    ? {
        confidentiality: scope.confidentialityRequirement,
        integrity: scope.integrityRequirement,
        availability: scope.availabilityRequirement,
      }
    : null;
}

// -----------------------------------------------------------------------------
// Page
// -----------------------------------------------------------------------------

interface EditorSession {
  key: number;
  draftId: string | undefined;
  program: string | undefined;
}

/**
 * Each draft gets a fresh editor instance. When the editor saves a brand new draft, the URL is
 * updated to point at it without remounting, so typing is never interrupted.
 */
export function ComposerPage() {
  const search = useSearch({ from: "/compose" });
  const navigate = useNavigate();
  const [session, setSession] = useState<EditorSession>({
    key: 0,
    draftId: search.draft,
    program: search.program,
  });
  const [seenDraft, setSeenDraft] = useState<string | undefined>(search.draft);
  const [createdId, setCreatedId] = useState<string | undefined>(undefined);
  // NOTE: Navigating only after `createdId` has committed means the new `draft` param is already
  // recognised as ours when it arrives, so the editor is not remounted mid-typing.
  useEffect(() => {
    if (createdId && search.draft !== createdId) {
      void navigate({ to: "/compose", search: { draft: createdId }, replace: true });
    }
  }, [createdId, search.draft, navigate]);
  if (search.draft !== seenDraft) {
    setSeenDraft(search.draft);
    if (search.draft === undefined || search.draft !== createdId) {
      setSession((current) => ({ key: current.key + 1, draftId: search.draft, program: search.program }));
    }
  }
  return (
    <Composer
      key={session.key}
      draftId={session.draftId}
      initialProgram={session.program}
      onCreated={setCreatedId}
    />
  );
}

interface ComposerProps {
  draftId: string | undefined;
  initialProgram: string | undefined;
  onCreated: (id: string) => void;
}

function Composer({ draftId, initialProgram, onCreated }: ComposerProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const draft = useDraft(draftId, initialProgram);
  const { content, update } = draft;
  const programs = usePrograms();
  const program = useProgram(content.programHandle);
  const [attempted, setAttempted] = useState(false);
  const [dialog, setDialog] = useState<"import" | "templates" | "drafts" | "submit" | null>(null);
  const [plan, setPlan] = useState<SubmitPlan | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  // hackerone.com defaults to "Submit report with severity"; the choice itself is not part of the
  // draft, so choosing "without" is what clears the stored rating.
  const [severityChoice, setSeverityChoice] = useState<SeverityChoice>("with");
  const [severityMethod, setSeverityMethod] = useState<SeverityMethod | null>(null);
  const ids = {
    program: useId(),
    asset: useId(),
    template: useId(),
    weakness: useId(),
    severity: useId(),
    title: useId(),
    titleHelp: useId(),
    description: useId(),
    descriptionHelp: useId(),
    impact: useId(),
    impactHelp: useId(),
    filesHelp: useId(),
    files: useId(),
    exclusions: useId(),
    submit: useId(),
  };
  const headings = {
    program: useId(),
    asset: useId(),
    template: useId(),
    weakness: useId(),
    severity: useId(),
    poc: useId(),
    review: useId(),
  };

  const announced = useRef(false);
  useEffect(() => {
    if (!announced.current && draft.id && draft.id !== draftId) {
      announced.current = true;
      onCreated(draft.id);
    }
  }, [draft.id, draftId, onCreated]);

  const detail = program.data;
  // Only the cached profile is read: the signal notice is a hint, not worth a sync of its own.
  const profile = useQuery({
    queryKey: queryKeys.profile.cached,
    queryFn: profileCached,
    staleTime: Infinity,
  });
  const context = useMemo(
    () =>
      detail
        ? {
            scopes: detail.scopes,
            weaknesses: detail.weaknesses,
            exclusions: detail.exclusions,
            rules: programRules(detail.program),
          }
        : { scopes: [], weaknesses: [], exclusions: [] },
    [detail],
  );
  const notices = useMemo(
    () => programNotices(detail?.program, profile.data?.data?.signal ?? null),
    [detail?.program, profile.data],
  );
  const problems = useMemo(
    () => validateDraft(content, context, { severity: severityChoice }),
    [content, context, severityChoice],
  );
  const problemFor = (field: ComposerField) =>
    attempted ? problems.find((problem) => problem.field === field && problem.blocking)?.message : undefined;

  const programOptions = useMemo<ComboboxOption[]>(
    () =>
      (programs.data ?? [])
        .filter((row) => row.submissionState === "open" || row.handle === content.programHandle)
        .toSorted((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name))
        .map((row) => ({
          value: row.handle,
          label: row.name,
          detail: row.handle,
          group: row.pinned ? "Pinned" : "Programs",
          icon: <ProgramAvatar name={row.name} src={row.profilePicture} size="xs" />,
        })),
    [programs.data, content.programHandle],
  );
  const assetOptions = useMemo<ComboboxOption[]>(
    () =>
      groupByAssetType(submittableScopes(detail?.scopes ?? [])).flatMap((group) =>
        group.scopes.map((scope) => ({
          value: scope.id,
          label: scope.assetIdentifier,
          group: assetTypeLabel(group.assetType),
          detail: scope.eligibleForBounty ? undefined : "No bounty",
        })),
      ),
    [detail],
  );
  const weaknessOptions = useMemo<ComboboxOption[]>(
    () =>
      (detail?.weaknesses ?? [])
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .map((weakness) => ({
          value: weakness.id,
          label: weakness.name,
          detail: weakness.externalId?.toUpperCase(),
        })),
    [detail],
  );

  const selectedScope = detail?.scopes.find((scope) => scope.id === content.structuredScopeId);
  const weakness = detail?.weaknesses.find((candidate) => candidate.id === content.weaknessId) ?? null;
  const offersBounties = detail?.program?.offersBounties ?? false;
  const quality = useMemo(
    () => draftQuality(content, { weaknessName: weakness?.name }),
    [content, weakness?.name],
  );
  const cvssVector = useMemo(
    () => extractCvssVector(content.vulnerabilityInformation),
    [content.vulnerabilityInformation],
  );
  const methods = useMemo(() => allowedMethods(detail?.program?.submissionRequirements), [detail?.program]);
  const cvss = useMemo(
    () => (cvssVector ? scoreVector(cvssVector, assetRequirements(selectedScope)) : null),
    [cvssVector, selectedScope],
  );
  const method: SeverityMethod =
    severityMethod && methods.includes(severityMethod)
      ? severityMethod
      : initialMethod({ vector: cvssVector, rated: content.severityRating !== null, allowed: methods });

  /**
   * Switching method keeps the rating unless the vector carries over: CVSS 3.0 and 3.1 share
   * their base metrics, so the vector is rewritten and rescored; otherwise the old section goes.
   */
  const changeMethod = (next: SeverityMethod) => {
    setSeverityMethod(next);
    if (!cvssVector || vectorMethod(cvssVector) === next) return;
    const converted = next === "manual" ? null : convertVector(cvssVector, next);
    const scored = converted ? scoreVector(converted, assetRequirements(selectedScope)) : null;
    update(
      converted && scored
        ? {
            severityRating: scored.rating,
            vulnerabilityInformation: upsertCvssSection(content.vulnerabilityInformation, converted),
          }
        : { vulnerabilityInformation: removeCvssSection(content.vulnerabilityInformation) },
    );
  };
  const path = detail
    ? submissionPath({ attachmentCount: draft.attachments.length, intentSupport: detail.reportIntents })
    : "direct";

  const review = useCallback(async () => {
    setAttempted(true);
    const savedId = await draft.flush();
    const report = toNewReport(content);
    if (!report || !canSubmit(problems) || !detail) {
      toast.error("Fix the highlighted fields before submitting");
      return;
    }
    const attention = attentionRequired(problems);
    if (path === "intent" && savedId) {
      setPlan({
        path: "intent",
        draftId: savedId,
        teamHandle: report.teamHandle,
        description: intentDescription(content, selectedScope, weakness ?? undefined),
        attachments: draft.attachments,
        intentId: draft.intentId,
        attention,
      });
    } else {
      setPlan({ path: "direct", report, attention });
    }
    setDialog("submit");
  }, [content, detail, draft, path, problems, selectedScope, weakness]);

  const onSubmitted = async (reportId: string | null) => {
    setDialog(null);
    if (draft.id) await draftDelete(draft.id).catch(() => undefined);
    void queryClient.invalidateQueries({ queryKey: queryKeys.drafts });
    toast.success(reportId ? `Report #${reportId} submitted` : "Report submitted");
    if (reportId) void navigate({ to: "/reports/$id", params: { id: reportId } });
    else void navigate({ to: "/reports" });
  };

  const pickAttachments = async () => {
    setAttachmentError(null);
    const id = await draft.flush();
    if (!id) {
      setAttachmentError("Write something first so the draft can be saved.");
      return;
    }
    try {
      const updated = await draftAttachmentsPick(id);
      queryClient.setQueryData(queryKeys.draft(id), updated);
    } catch (error) {
      setAttachmentError(describeError(toAppError(error)).title);
    }
  };

  const removeAttachment = async (attachmentId: string) => {
    if (!draft.id) return;
    const updated = await draftAttachmentRemove(draft.id, attachmentId);
    queryClient.setQueryData(queryKeys.draft(draft.id), updated);
  };

  const submitShortcut = useCallback(() => void review(), [review]);

  // hackerone.com skips the asset step for programs without structured scope, and numbers the
  // remaining steps consecutively.
  const hasScope = !detail || detail.scopes.length > 0;
  const stepDefs: Omit<Step, "number">[] = [
    {
      key: "program",
      label: "Program",
      optional: false,
      done: Boolean(content.programHandle),
      fields: ["programHandle"],
      focus: ids.program,
    },
    ...(hasScope
      ? [
          {
            key: "asset",
            label: "Asset",
            optional: false,
            done: content.structuredScopeId !== null,
            fields: ["structuredScopeId"],
            focus: ids.asset,
          } satisfies Omit<Step, "number">,
        ]
      : []),
    {
      key: "template",
      label: "Report template",
      optional: true,
      done: false,
      fields: [],
      focus: ids.template,
    },
    {
      key: "weakness",
      label: "Weakness",
      optional: false,
      done: content.weaknessId !== null,
      fields: ["weaknessId"],
      focus: ids.weakness,
    },
    {
      key: "severity",
      label: "Severity",
      optional: true,
      done: severityChoice === "without" || content.severityRating !== null,
      fields: ["severityRating"],
      focus: ids.severity,
    },
    {
      key: "poc",
      label: "Proof of concept",
      optional: false,
      done: Boolean(content.title.trim() && content.vulnerabilityInformation.trim() && content.impact.trim()),
      fields: ["title", "vulnerabilityInformation", "impact"],
      focus: ids.title,
    },
    {
      key: "review",
      label: "Review and submit",
      optional: false,
      done: false,
      fields: ["acknowledgedExclusions"],
      focus: ids.submit,
    },
  ];
  const steps: Step[] = stepDefs.map((step, index) => ({
    ...step,
    number: step.key === "review" ? null : index + 1,
  }));
  const numberOf = (key: StepKey) => steps.find((step) => step.key === key)?.number ?? null;

  const assistantProgram = useMemo<AssistantProgramContext | null>(() => {
    const row = detail?.program;
    if (!detail || !row) return null;
    return {
      name: row.name,
      handle: row.handle,
      policy: row.policy,
      asset: selectedScope?.assetIdentifier ?? null,
      weakness: weakness?.name ?? null,
      exclusions: detail.exclusions,
    };
  }, [detail, selectedScope?.assetIdentifier, weakness?.name]);

  const goTo = (step: Step) => {
    const target = document.getElementById(step.focus);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    target?.focus({ preventScroll: true });
  };

  const hasWriting = Boolean(
    content.title.trim() || content.vulnerabilityInformation.trim() || content.impact.trim(),
  );
  const blocking = problems.filter((problem) => problem.blocking);

  return (
    <>
      <PageHeader
        title="Submit vulnerability report"
        meta={<SaveIndicator state={draft.saveState} />}
        actions={
          <>
            <Button
              onClick={() => {
                setAssistantOpen(true);
              }}
            >
              <Sparkles />
              Assistant
            </Button>
            <Button
              onClick={() => {
                setDialog("drafts");
              }}
            >
              Drafts
            </Button>
            <Button
              onClick={() => {
                setDialog("import");
              }}
            >
              Import JSON
            </Button>
            <Button variant="primary" onClick={() => void review()} title={`${MOD_LABEL}+Enter`}>
              Submit report
              <Kbd className="border-transparent bg-black/20 text-accent-ink">{MOD_LABEL}↵</Kbd>
            </Button>
          </>
        }
      />
      {draft.loadError ? <ErrorNotice error={draft.loadError} className="mx-5 mt-3" /> : null}
      <div className="grid min-h-0 flex-1 grid-cols-[232px_minmax(0,1fr)]">
        <aside className="flex min-h-0 flex-col overflow-y-auto border-r border-line" aria-label="Progress">
          <StepRail steps={steps} problems={attempted ? problems : []} onSelect={goTo} />
          <QualityPanel quality={quality} />
        </aside>

        <div className="min-h-0 overflow-y-auto">
          <div className="mx-auto flex max-w-[860px] flex-col px-6 pt-6 pb-10">
            <FormStep
              step={numberOf("program")}
              headingId={headings.program}
              heading="Program"
              helper="Select the program this report goes to."
            >
              <Combobox
                id={ids.program}
                aria-label="Program"
                value={content.programHandle}
                invalid={Boolean(problemFor("programHandle"))}
                placeholder="Choose a program"
                searchPlaceholder="Search programs"
                emptyText="No open programs match"
                options={programOptions}
                className="max-w-md"
                onChange={(programHandle) => {
                  update({
                    programHandle,
                    structuredScopeId: null,
                    weaknessId: null,
                    acknowledgedExclusions: [],
                  });
                }}
              />
              {problemFor("programHandle") ? (
                <p className="text-[13px] text-danger">{problemFor("programHandle")}</p>
              ) : null}
              {notices.map((notice) => (
                <Callout key={notice.id} tone={notice.tone} title={notice.title}>
                  {notice.body}
                  {notice.id === "custom-fields" && content.programHandle ? (
                    <>
                      {" "}
                      <ExternalLink href={websiteFormUrl(content.programHandle)}>
                        Open the program's report form
                      </ExternalLink>
                    </>
                  ) : null}
                </Callout>
              ))}
            </FormStep>

            {hasScope ? (
              <FormStep
                step={numberOf("asset")}
                headingId={headings.asset}
                heading="Asset"
                helper="Select the attack surface of this issue."
              >
                <Combobox
                  id={ids.asset}
                  aria-label="Asset"
                  value={content.structuredScopeId}
                  disabled={!detail}
                  invalid={Boolean(problemFor("structuredScopeId"))}
                  placeholder={program.syncing && !detail ? "Loading scope" : "Choose a program first"}
                  noneLabel={detail ? "No asset selected" : undefined}
                  searchPlaceholder="Search assets"
                  emptyText="No assets accept submissions"
                  options={assetOptions}
                  className="max-w-md"
                  onChange={(structuredScopeId) => {
                    const scope = detail?.scopes.find((candidate) => candidate.id === structuredScopeId);
                    // HackerOne's CVSS 3.0 score depends on the asset, so the rating follows it.
                    const rescored =
                      cvssVector && vectorMethod(cvssVector) === "cvss_3_0_hackerone"
                        ? scoreVector(cvssVector, assetRequirements(scope))
                        : null;
                    update({ structuredScopeId, ...(rescored ? { severityRating: rescored.rating } : {}) });
                  }}
                />
                {problemFor("structuredScopeId") ? (
                  <p className="text-[13px] text-danger">{problemFor("structuredScopeId")}</p>
                ) : null}
                {selectedScope ? (
                  <div className="flex flex-col gap-2 rounded-md border border-line bg-surface px-4 py-3">
                    {!selectedScope.eligibleForBounty && offersBounties ? (
                      <Callout tone="warning" title="This asset is not eligible for bounty awards." />
                    ) : null}
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="truncate font-mono text-[13px] text-ink">
                        {selectedScope.assetIdentifier}
                      </h3>
                      <span className="shrink-0 text-[12px] text-faint">
                        {assetTypeLabel(selectedScope.assetType)}
                        {selectedScope.maxSeverity
                          ? ` · Max severity ${selectedScope.maxSeverity.toLowerCase()}`
                          : ""}
                      </span>
                    </div>
                    {selectedScope.instruction ? (
                      <Markdown source={selectedScope.instruction} className="text-[13px]" />
                    ) : null}
                  </div>
                ) : null}
              </FormStep>
            ) : null}

            <FormStep
              step={numberOf("template")}
              headingId={headings.template}
              heading="Report template"
              optional
              helper={
                <>
                  Select a report template. You can manage your templates{" "}
                  <button
                    type="button"
                    className="text-link underline-offset-2 hover:underline"
                    onClick={() => {
                      setDialog("templates");
                    }}
                  >
                    here
                  </button>
                  .
                </>
              }
            >
              <div className="max-w-md">
                <TemplatePicker
                  id={ids.template}
                  current={{
                    title: content.title,
                    vulnerabilityInformation: content.vulnerabilityInformation,
                    impact: content.impact,
                  }}
                  weakness={weakness}
                  onApply={(fields) => {
                    update({
                      ...(fields.title.trim() ? { title: fields.title } : {}),
                      vulnerabilityInformation: fields.vulnerabilityInformation,
                      impact: fields.impact,
                    });
                    toast("Template applied");
                  }}
                />
              </div>
            </FormStep>

            <FormStep
              step={numberOf("weakness")}
              headingId={headings.weakness}
              heading="Weakness"
              helper="Select the type of the potential issue you have discovered. Can't pick just one? Select the best match or submit a separate report for each distinct weakness."
            >
              <Combobox
                id={ids.weakness}
                aria-label="Weakness"
                value={content.weaknessId}
                disabled={!detail}
                invalid={Boolean(problemFor("weaknessId"))}
                placeholder="Choose a program first"
                noneLabel={detail ? "No weakness selected" : undefined}
                searchPlaceholder="Search by name or CWE"
                options={weaknessOptions}
                className="max-w-md"
                onChange={(weaknessId) => {
                  update({ weaknessId });
                }}
              />
              {problemFor("weaknessId") ? (
                <p className="text-[13px] text-danger">{problemFor("weaknessId")}</p>
              ) : null}
              {weakness ? (
                <div className="flex flex-col gap-1 rounded-md border border-line bg-surface px-4 py-3">
                  <h3 className="text-[13px] font-medium text-ink">
                    {weakness.name}
                    {weakness.externalId ? (
                      <span className="ml-2 font-mono text-[12px] font-normal text-faint">
                        {weakness.externalId.toUpperCase()}
                      </span>
                    ) : null}
                  </h3>
                  {weakness.description ? (
                    <p className="text-[13px] text-muted">{weakness.description}</p>
                  ) : null}
                </div>
              ) : null}
            </FormStep>

            <FormStep
              step={numberOf("severity")}
              headingId={headings.severity}
              heading="Severity"
              optional
              helper="Estimate the severity of this issue."
            >
              <SeverityFields
                choice={severityChoice}
                method={method}
                methods={methods}
                rating={content.severityRating}
                cvssVector={cvssVector}
                scope={selectedScope}
                focusId={ids.severity}
                onChoiceChange={(choice) => {
                  setSeverityChoice(choice);
                  if (choice === "without") {
                    update({
                      severityRating: null,
                      vulnerabilityInformation: removeCvssSection(content.vulnerabilityInformation),
                    });
                  }
                }}
                onMethodChange={changeMethod}
                onRatingChange={(severityRating) => {
                  update({
                    severityRating,
                    vulnerabilityInformation: removeCvssSection(content.vulnerabilityInformation),
                  });
                }}
                onCvssChange={(vector, severityRating) => {
                  update({
                    severityRating,
                    vulnerabilityInformation: upsertCvssSection(content.vulnerabilityInformation, vector),
                  });
                }}
              />
              {content.programHandle && offersBounties && selectedScope?.eligibleForBounty !== false ? (
                <BountyRange
                  handle={content.programHandle}
                  scopeId={content.structuredScopeId}
                  rating={content.severityRating}
                  className="mt-3 block"
                />
              ) : null}
            </FormStep>

            <FormStep
              step={numberOf("poc")}
              headingId={headings.poc}
              heading="Proof of concept"
              helper="The proof of concept is the most important part of your report submission. Clear, reproducible steps will help us validate this issue as quickly as possible."
            >
              <div className="flex flex-col gap-5">
                <PocField
                  label="Title"
                  htmlFor={ids.title}
                  helperId={ids.titleHelp}
                  helper="A clear and concise title includes the type of vulnerability and the impacted asset."
                  error={problemFor("title")}
                  required
                  aside={
                    <span
                      className={cn(
                        "font-mono text-[12px] text-faint tabular-nums",
                        content.title.length > TITLE_LIMIT && "text-danger",
                      )}
                    >
                      {content.title.length}/{TITLE_LIMIT}
                    </span>
                  }
                >
                  <input
                    id={ids.title}
                    value={content.title}
                    maxLength={TITLE_LIMIT}
                    required
                    aria-describedby={ids.titleHelp}
                    aria-invalid={Boolean(problemFor("title"))}
                    onChange={(event) => {
                      update({ title: event.target.value });
                    }}
                    className={cn(controlClass, "h-9 bg-surface px-3 text-[14px]")}
                  />
                </PocField>

                <PocField
                  label="Description"
                  helperId={ids.descriptionHelp}
                  helper={
                    <>
                      What is the vulnerability? In clear steps, how do you reproduce it?
                      {hasPlaceholders(content.vulnerabilityInformation) ? (
                        <span className="mt-1 block">
                          Please replace all the [square] sections with the pertinent details. The more detail
                          you provide, the easier it is to triage and respond quickly.
                        </span>
                      ) : null}
                    </>
                  }
                  error={problemFor("vulnerabilityInformation")}
                  required
                >
                  <MarkdownEditor
                    layout="tabs"
                    id={ids.description}
                    label="Description"
                    describedBy={ids.descriptionHelp}
                    invalid={Boolean(problemFor("vulnerabilityInformation"))}
                    minHeight="260px"
                    value={content.vulnerabilityInformation}
                    onChange={(value) => {
                      update({ vulnerabilityInformation: value });
                    }}
                    placeholder="Summary, steps to reproduce and supporting material, in Markdown"
                    onSubmitShortcut={submitShortcut}
                  />
                </PocField>

                <PocField
                  label="Impact"
                  helperId={ids.impactHelp}
                  helper="What security impact can an attacker achieve?"
                  error={problemFor("impact")}
                  required
                >
                  <MarkdownEditor
                    layout="tabs"
                    id={ids.impact}
                    label="Impact"
                    describedBy={ids.impactHelp}
                    invalid={Boolean(problemFor("impact"))}
                    minHeight="120px"
                    value={content.impact}
                    onChange={(value) => {
                      update({ impact: value });
                    }}
                    placeholder="What an attacker gains, and who is affected"
                    onSubmitShortcut={submitShortcut}
                  />
                </PocField>

                <PocField
                  label="Attachments"
                  helperId={ids.filesHelp}
                  helper={
                    draft.attachments.length > 0 && path === "direct"
                      ? "This program does not accept report intents, so add these files on HackerOne after submitting."
                      : "Screenshots, videos and logs. Reports with attachments are sent through a report intent."
                  }
                  error={attachmentError ?? undefined}
                  aside={
                    <Button id={ids.files} size="sm" onClick={() => void pickAttachments()}>
                      <Paperclip />
                      Add files
                    </Button>
                  }
                >
                  {draft.attachments.length > 0 ? (
                    <ul
                      aria-describedby={ids.filesHelp}
                      className="divide-y divide-line rounded-md border border-line bg-surface"
                    >
                      {draft.attachments.map((attachment) => (
                        <li key={attachment.id} className="flex items-center gap-2 px-3 py-1.5 text-[13px]">
                          <span className="min-w-0 flex-1 truncate">{attachment.fileName}</span>
                          <span className="font-mono text-faint">{formatBytes(attachment.size)}</span>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Remove ${attachment.fileName}`}
                            onClick={() => void removeAttachment(attachment.id)}
                          >
                            <X />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </PocField>
              </div>
            </FormStep>

            <FormStep
              step={null}
              headingId={headings.review}
              heading={hasWriting ? "Review and submit your report" : "Submit your report"}
              helper={
                hasWriting
                  ? "Please review your report details before submitting, as editing after submission is not possible."
                  : "Fill in the steps above, then review the report here."
              }
            >
              <ReviewFields
                content={content}
                programName={detail?.program?.name ?? content.programHandle}
                assetLabel={selectedScope?.assetIdentifier ?? null}
                weaknessLabel={
                  weakness
                    ? `${weakness.name}${weakness.externalId ? ` (${weakness.externalId.toUpperCase()})` : ""}`
                    : null
                }
                cvss={cvss}
                severityChoice={severityChoice}
                exclusions={detail?.exclusions ?? []}
                exclusionsId={ids.exclusions}
                exclusionsError={problemFor("acknowledgedExclusions")}
                onExclusionsChange={(acknowledgedExclusions) => {
                  update({ acknowledgedExclusions });
                }}
                path={path}
                websiteFormUrl={content.programHandle ? websiteFormUrl(content.programHandle) : null}
              >
                <div className="flex items-center justify-end gap-3">
                  {attempted && blocking.length > 0 ? (
                    <p className="mr-auto text-[13px] text-danger" role="status">
                      {blocking.length === 1
                        ? "1 field needs attention"
                        : `${blocking.length} fields need attention`}
                    </p>
                  ) : null}
                  <Button id={ids.submit} variant="primary" onClick={() => void review()}>
                    Submit report
                  </Button>
                </div>
              </ReviewFields>
            </FormStep>
          </div>
        </div>
      </div>

      <AssistantSheet
        open={assistantOpen}
        onOpenChange={setAssistantOpen}
        content={content}
        program={assistantProgram}
        onApply={(patch) => {
          update(patch);
          toast("Applied from the assistant");
        }}
      />
      <ImportDialog
        open={dialog === "import"}
        onOpenChange={(open) => {
          setDialog(open ? "import" : null);
        }}
        context={detail ? context : null}
        onApply={(result) => {
          update(result.content);
          if (result.issues.length > 0) toast(`${result.issues.length} imported fields need attention`);
        }}
      />
      <TemplatesDialog
        open={dialog === "templates"}
        onOpenChange={(open) => {
          setDialog(open ? "templates" : null);
        }}
        current={{
          title: content.title,
          vulnerabilityInformation: content.vulnerabilityInformation,
          impact: content.impact,
        }}
        onApply={(template) => {
          update({
            title: template.title,
            vulnerabilityInformation: template.vulnerabilityInformation,
            impact: template.impact,
          });
        }}
      />
      <DraftsDialog
        open={dialog === "drafts"}
        onOpenChange={(open) => {
          setDialog(open ? "drafts" : null);
        }}
        currentId={draft.id}
        onOpen={(id) => void navigate({ to: "/compose", search: { draft: id } })}
        onDeletedCurrent={() => void navigate({ to: "/compose", search: {} })}
      />
      <SubmitDialog
        open={dialog === "submit"}
        onOpenChange={(open) => {
          setDialog(open ? "submit" : null);
        }}
        plan={plan}
        onSubmitted={(reportId) => void onSubmitted(reportId)}
      />
    </>
  );
}
