import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { Wrapped } from "@/domain/wrapped";
import { describeError, toAppError } from "@/ipc/errors";
import { saveVideoFile } from "@/ipc/system";
import { extensionFor, type ExportFormat } from "./engine/recorder";
import type { ExportHandle, ExportRequest } from "./use-film";

type Step =
  | { kind: "pick"; error: string | null }
  | { kind: "working"; canvas: HTMLCanvasElement }
  | { kind: "done"; blob: Blob; url: string };

/** How many program handles the end card shows when the viewer opts in. */
const END_CARD_PROGRAMS = 3;

/** Props for {@link ExportSheet}. */
export interface ExportSheetProps {
  wrapped: Wrapped;
  /** Session-only opt-in, shared with Copy recap; never persisted. */
  includePrograms: boolean;
  onIncludeProgramsChange: (include: boolean) => void;
  startExport: (request: ExportRequest) => ExportHandle;
  cancelExport: () => void;
  onClose: () => void;
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])';

/** Keeps Tab and Shift+Tab inside the sheet so focus can't wander to the film controls behind it. */
function trapTab(event: KeyboardEvent, container: HTMLElement | null) {
  if (!container) return;
  const items = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === container)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function Mount({ node }: { node: HTMLElement }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    host.replaceChildren(node);
    return () => {
      host.replaceChildren();
    };
  }, [node]);
  return <div ref={ref} className="wf-preview" />;
}

/**
 * Choose a format, render the film in real time with a live preview, then review and save it.
 * The render restarts the film from the first scene with the chrome hidden.
 */
export function ExportSheet({
  wrapped,
  includePrograms,
  onIncludeProgramsChange,
  startExport,
  cancelExport,
  onClose,
}: ExportSheetProps) {
  const titleId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const meterRef = useRef<HTMLElement>(null);
  const percentRef = useRef<HTMLSpanElement>(null);
  const [format, setFormat] = useState<ExportFormat>("vertical");
  const [captions, setCaptions] = useState(true);
  const [step, setStep] = useState<Step>({ kind: "pick", error: null });
  const [saveState, setSaveState] = useState<
    { status: "idle" | "saving" | "saved" } | { status: "error"; message: string }
  >({
    status: "idle",
  });

  useEffect(() => {
    cardRef.current?.focus();
  }, [step.kind]);

  useEffect(() => {
    const opener = document.activeElement;
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    if (step.kind !== "done") return;
    const { url } = step;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [step]);

  const render = () => {
    let handle: ExportHandle;
    try {
      handle = startExport({
        format,
        captions,
        programs: includePrograms ? wrapped.topPrograms.slice(0, END_CARD_PROGRAMS).map((p) => p.handle) : [],
        onProgress: (progress) => {
          if (meterRef.current) meterRef.current.style.transform = `scaleX(${progress})`;
          if (percentRef.current) percentRef.current.textContent = `${Math.round(progress * 100)}%`;
        },
      });
    } catch (error) {
      setStep({
        kind: "pick",
        error: error instanceof Error ? error.message : "Recording failed to start on this system.",
      });
      return;
    }
    setStep({ kind: "working", canvas: handle.canvas });
    handle.result.then(
      (blob) => {
        if (blob) setStep({ kind: "done", blob, url: URL.createObjectURL(blob) });
      },
      () => {
        setStep({ kind: "pick", error: "Recording failed. Try again, or try the other format." });
      },
    );
  };

  const stop = () => {
    cancelExport();
    onClose();
  };

  const save = async () => {
    if (step.kind !== "done") return;
    setSaveState({ status: "saving" });
    try {
      const bytes = new Uint8Array(await step.blob.arrayBuffer());
      const saved = await saveVideoFile(
        bytes,
        extensionFor(step.blob.type),
        `scopedeck-wrapped-${wrapped.year}`,
      );
      setSaveState({ status: saved ? "saved" : "idle" });
    } catch (error) {
      setSaveState({ status: "error", message: describeError(toAppError(error)).title });
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Tab") {
      trapTab(event, cardRef.current);
      return;
    }
    if (event.key !== "Escape") return;
    event.stopPropagation();
    if (step.kind === "working") stop();
    else onClose();
  };

  return (
    <div className="wf-sheet" data-film-ignore="" onKeyDown={onKeyDown}>
      <div
        ref={cardRef}
        className="wf-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        {step.kind === "pick" ? (
          <>
            <h2 id={titleId}>Save your film</h2>
            <p>
              Renders the full minute in real time with the soundtrack, clean, without the buttons or progress
              bar.
            </p>
            <fieldset className="wf-opts">
              <legend className="sr-only">Format</legend>
              <label>
                <input
                  type="radio"
                  name="wf-format"
                  value="vertical"
                  checked={format === "vertical"}
                  onChange={() => {
                    setFormat("vertical");
                  }}
                />
                <strong>Vertical 9:16</strong>
                <span>Stories, TikTok, Reels</span>
              </label>
              <label>
                <input
                  type="radio"
                  name="wf-format"
                  value="wide"
                  checked={format === "wide"}
                  onChange={() => {
                    setFormat("wide");
                  }}
                />
                <strong>Wide 16:9</strong>
                <span>X, YouTube, decks</span>
              </label>
            </fieldset>
            <label className="wf-chk">
              <input
                type="checkbox"
                checked={captions}
                onChange={(event) => {
                  setCaptions(event.target.checked);
                }}
              />
              Burn in the captions
            </label>
            {wrapped.topPrograms.length ? (
              <div>
                <label className="wf-chk">
                  <input
                    type="checkbox"
                    checked={includePrograms}
                    onChange={(event) => {
                      onIncludeProgramsChange(event.target.checked);
                    }}
                  />
                  Include program names
                </label>
                {includePrograms ? (
                  <p className="wf-warning">
                    Adds your most reported programs to the end card and the copied recap. Some programs are
                    private, and disclosure rules may forbid naming them. Check before you share.
                  </p>
                ) : null}
              </div>
            ) : null}
            {step.error ? <p role="alert">{step.error}</p> : null}
            <div className="wf-row">
              <button type="button" className="wf-btn wf-btn-solid" onClick={render}>
                Render video
              </button>
              <button type="button" className="wf-btn" onClick={onClose}>
                Cancel
              </button>
            </div>
          </>
        ) : null}

        {step.kind === "working" ? (
          <>
            <h2 id={titleId}>Rendering</h2>
            <Mount node={step.canvas} />
            <div className="wf-meter" role="presentation">
              <b ref={meterRef} />
            </div>
            <p>
              <span ref={percentRef}>0%</span> · Keep this window open.
            </p>
            <div className="wf-row">
              <button type="button" className="wf-btn" onClick={stop}>
                Stop
              </button>
            </div>
          </>
        ) : null}

        {step.kind === "done" ? (
          <>
            <h2 id={titleId}>Your film is ready</h2>
            <div className="wf-preview">
              <video src={step.url} autoPlay muted loop playsInline controls aria-label="Rendered film" />
            </div>
            <p>
              {(step.blob.size / 1_048_576).toFixed(1)} MB · {extensionFor(step.blob.type).toUpperCase()}
              {saveState.status === "error" ? ` · ${saveState.message}` : null}
            </p>
            <div className="wf-row">
              <button
                type="button"
                className="wf-btn wf-btn-solid"
                disabled={saveState.status === "saving"}
                onClick={() => void save()}
              >
                {saveState.status === "saved" ? "Saved" : saveState.status === "saving" ? "Saving" : "Save"}
              </button>
              <button type="button" className="wf-btn" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
