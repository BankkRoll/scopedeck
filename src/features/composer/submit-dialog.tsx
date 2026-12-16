import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import { toAppError } from "@/ipc/errors";
import { intentCreate } from "@/ipc/intents";
import { reportPreview, reportSubmit, type NewReport } from "@/ipc/reports";
import type { DraftAttachment } from "@/ipc/workspace";
import { ErrorNotice } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { formatBytes } from "@/domain/format";
import { IntentTracker } from "@/features/intents/intent-tracker";
import { queryKeys } from "@/query/keys";

/**
 * What the review dialog will send. `attention` holds the "Attention required" prompts that must
 * be acknowledged before the final button unlocks.
 */
type SubmitPlan =
  | { path: "direct"; report: NewReport; attention: string[] }
  | {
      path: "intent";
      draftId: string;
      teamHandle: string;
      description: string;
      attachments: DraftAttachment[];
      intentId: string | null;
      attention: string[];
    };

interface SubmitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: SubmitPlan | null;
  onSubmitted: (reportId: string | null) => void;
}

/**
 * The confirmations in front of the final button. hackerone.com asks for the reputation
 * acknowledgement only when its "Attention required" prompts fire; the review confirmation is
 * always required because nothing can be edited after submitting.
 */
function useConfirmations(attention: readonly string[]) {
  const [reviewed, setReviewed] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const confirmed = reviewed && (attention.length === 0 || understood);
  const view = (
    <div className="mr-auto flex flex-col gap-2 text-[13px] text-muted">
      {attention.length > 0 ? (
        <label className="flex items-center gap-2">
          <Checkbox checked={understood} onCheckedChange={setUnderstood} />I understand that submitting this
          report could impact my reputation points.
        </label>
      ) : null}
      <label className="flex items-center gap-2">
        <Checkbox checked={reviewed} onCheckedChange={setReviewed} />I reviewed exactly what will be sent.
        Submitting cannot be undone.
      </label>
    </div>
  );
  return { confirmed, view };
}

function AttentionRequired({ items }: { items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <section
      aria-label="Attention required"
      className="flex items-start gap-2.5 rounded-md border border-line-strong bg-raised px-3 py-2.5 text-[13px]"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <div className="min-w-0">
        <p className="font-medium text-ink">Attention required</p>
        <ul className="mt-1 list-disc pl-4 text-muted">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function DirectSubmit({
  report,
  attention,
  onSubmitted,
  onCancel,
}: {
  report: NewReport;
  attention: readonly string[];
  onSubmitted: (id: string) => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const { confirmed, view: confirmations } = useConfirmations(attention);
  const preview = useQuery({
    queryKey: ["report-preview", report],
    queryFn: () => reportPreview(report),
    staleTime: 0,
  });
  const submit = useMutation({
    mutationFn: () => reportSubmit(report),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.reports.cached });
      onSubmitted(created.id);
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <AttentionRequired items={attention} />
      <p className="text-muted">
        This JSON body goes to <span className="font-mono text-ink">POST /v1/hackers/reports</span>.
        Attachments cannot be added through this endpoint; add them on HackerOne after submitting.
      </p>
      {preview.isError ? <ErrorNotice error={toAppError(preview.error)} /> : null}
      {preview.data ? (
        <pre className="selectable max-h-[46vh] overflow-auto rounded-md border border-line bg-raised p-3 font-mono text-[13px] leading-5 whitespace-pre-wrap">
          {JSON.stringify(preview.data, null, 2)}
        </pre>
      ) : null}
      {submit.isError ? <ErrorNotice error={toAppError(submit.error)} /> : null}
      <div className="flex items-end justify-end gap-2 border-t border-line pt-4">
        {confirmations}
        <Button onClick={onCancel}>Back to editing</Button>
        <Button
          variant="primary"
          disabled={!confirmed || !preview.data || submit.isPending}
          onClick={() => {
            submit.mutate();
          }}
        >
          {submit.isPending ? "Submitting" : "Submit report"}
        </Button>
      </div>
    </div>
  );
}

function IntentSubmit({
  plan,
  onSubmitted,
  onCancel,
}: {
  plan: Extract<SubmitPlan, { path: "intent" }>;
  onSubmitted: (reportId: string | null) => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [intentId, setIntentId] = useState<string | null>(plan.intentId);
  const { confirmed, view: confirmations } = useConfirmations(plan.attention);
  const create = useMutation({
    mutationFn: () => intentCreate(plan.draftId, plan.teamHandle, plan.description),
    onSuccess: (intent) => {
      queryClient.setQueryData(queryKeys.intent(intent.id), intent);
      void queryClient.invalidateQueries({ queryKey: queryKeys.draft(plan.draftId) });
      setIntentId(intent.id);
    },
  });

  if (intentId) {
    return (
      <IntentTracker
        intentId={intentId}
        onSubmitted={onSubmitted}
        onDeleted={() => {
          void queryClient.invalidateQueries({ queryKey: queryKeys.draft(plan.draftId) });
          setIntentId(null);
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <AttentionRequired items={plan.attention} />
      <p className="text-muted">
        Drafts with attachments go through a report intent: the description and files are sent to HackerOne's
        Report Assistant, which analyzes them before you submit. Creating the intent does not submit a report
        yet.
      </p>
      <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-y-2 text-[13px]">
        <dt className="text-faint">Program</dt>
        <dd className="font-mono">{plan.teamHandle}</dd>
        <dt className="text-faint">Attachments</dt>
        <dd>
          {plan.attachments.map((attachment) => (
            <p key={attachment.id}>
              {attachment.fileName} <span className="text-faint">{formatBytes(attachment.size)}</span>
            </p>
          ))}
        </dd>
      </dl>
      <pre className="selectable max-h-[40vh] overflow-auto rounded-md border border-line bg-raised p-3 font-mono text-[13px] leading-5 whitespace-pre-wrap">
        {plan.description}
      </pre>
      {create.isError ? <ErrorNotice error={toAppError(create.error)} /> : null}
      <div className="flex items-end justify-end gap-2 border-t border-line pt-4">
        {confirmations}
        <Button onClick={onCancel}>Back to editing</Button>
        <Button
          variant="primary"
          disabled={!confirmed || create.isPending}
          onClick={() => {
            create.mutate();
          }}
        >
          {create.isPending ? "Uploading" : "Create intent and upload"}
        </Button>
      </div>
    </div>
  );
}

/**
 * The last stop before anything reaches HackerOne: the exact request body for a direct submit,
 * or the intent description and files, behind explicit confirmations.
 */
export function SubmitDialog({ open, onOpenChange, plan, onSubmitted }: SubmitDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={plan?.path === "intent" ? "Submit through a report intent" : "Review and submit"}
      className="w-[min(760px,calc(100vw-32px))]"
    >
      {plan?.path === "direct" ? (
        <DirectSubmit
          report={plan.report}
          attention={plan.attention}
          onSubmitted={onSubmitted}
          onCancel={() => {
            onOpenChange(false);
          }}
        />
      ) : null}
      {plan?.path === "intent" ? (
        <IntentSubmit
          plan={plan}
          onSubmitted={onSubmitted}
          onCancel={() => {
            onOpenChange(false);
          }}
        />
      ) : null}
    </Dialog>
  );
}

export type { SubmitPlan };
