import { ChevronLeft, Maximize2, Minimize2, Pause, Play, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { recapText, type Wrapped } from "@/domain/wrapped";
import { ColorField } from "./color-field";
import { canRecord } from "./engine/recorder";
import { ExportSheet } from "./export-sheet";
import { SceneCopy } from "./scene-copy";
import { useFilm, type CutOrigin } from "./use-film";
import { useReducedMotion } from "./use-reduced-motion";

const IDLE_PALETTE = { background: "#14110F", ink: "#F4EFE6", accent: "#E5401F" };
const HOLD_MS = 260;
const SWIPE_PX = 50;
const TAP_SLOP_PX = 12;
/** Taps left of this share of the width go back; the rest go forward. */
const BACK_ZONE = 0.3;
const GESTURE_IGNORE = "button, a, input, label, video, [data-film-ignore]";

/** Props for {@link Film}. */
export interface FilmProps {
  wrapped: Wrapped;
  /** Years with data, newest first; the picker shows when there is more than one. */
  years: number[];
  /** Scene Play starts at, from `?scene=`. */
  initialScene: number;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  onSelectYear: (year: number) => void;
  onClose: () => void;
}

/** Click origin for the colour wipe; keyboard-activated clicks have no meaningful position. */
const originOf = (event: MouseEvent): CutOrigin | undefined =>
  event.detail > 0 ? { x: event.clientX, y: event.clientY } : undefined;

function WindowButtons({
  fullscreen,
  onToggleFullscreen,
  onClose,
}: Pick<FilmProps, "fullscreen" | "onToggleFullscreen" | "onClose">) {
  return (
    <>
      <button
        type="button"
        className="wf-btn wf-btn-icon"
        aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}
        onClick={onToggleFullscreen}
      >
        {fullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
      </button>
      <button type="button" className="wf-btn wf-btn-icon" aria-label="Close Wrapped" onClick={onClose}>
        <X aria-hidden="true" />
      </button>
    </>
  );
}

/**
 * The Wrapped film: start card, particle stage, copy, progress, controls and the export sheet.
 * Tap right to skip, left to go back, swipe either way, hold to pause; arrows, Space, M, F and
 * Esc from the keyboard.
 */
export function Film({
  wrapped,
  years,
  initialScene,
  fullscreen,
  onToggleFullscreen,
  onSelectYear,
  onClose,
}: FilmProps) {
  const {
    view,
    scenes,
    webglError,
    starting,
    stageRef,
    bindFill,
    play,
    next,
    previous,
    jump,
    togglePause,
    holdStart,
    holdEnd,
    toggleMute,
    setPointer,
    startExport,
    cancelExport,
  } = useFilm(wrapped);
  const reducedMotion = useReducedMotion();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [includePrograms, setIncludePrograms] = useState(false);
  const [copied, setCopied] = useState<"idle" | "copied" | "blocked">("idle");
  const [recordable] = useState(canRecord);
  const gesture = useRef<{ x: number; y: number; held: boolean; timer: number } | null>(null);
  const copiedTimer = useRef(0);
  const playButton = useRef<HTMLButtonElement>(null);

  const scene = view.started ? scenes[view.scene] : undefined;
  const last = view.started && view.scene === scenes.length - 1;
  const palette = scene?.palette ?? IDLE_PALETTE;

  useEffect(() => {
    playButton.current?.focus();
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (sheetOpen || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key;
      if (key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (key === "f" || key === "F") {
        event.preventDefault();
        onToggleFullscreen();
        return;
      }
      if (!view.started || view.recording) return;
      if (key === "ArrowRight") {
        event.preventDefault();
        next();
      } else if (key === "ArrowLeft") {
        event.preventDefault();
        previous();
      } else if (key === " ") {
        if (event.target instanceof Element && event.target.closest("button")) return;
        event.preventDefault();
        togglePause();
      } else if (key === "m" || key === "M") {
        event.preventDefault();
        toggleMute();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    sheetOpen,
    view.started,
    view.recording,
    next,
    previous,
    togglePause,
    toggleMute,
    onClose,
    onToggleFullscreen,
  ]);

  const releaseHold = () => {
    const current = gesture.current;
    if (!current) return;
    window.clearTimeout(current.timer);
    if (current.held) holdEnd();
    gesture.current = null;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!view.started || view.recording || sheetOpen || event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest(GESTURE_IGNORE)) return;
    releaseHold();
    const started = { x: event.clientX, y: event.clientY, held: false, timer: 0 };
    started.timer = window.setTimeout(() => {
      started.held = true;
      holdStart();
    }, HOLD_MS);
    gesture.current = started;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    if (!current) return;
    if (current.held) {
      releaseHold();
      return;
    }
    window.clearTimeout(current.timer);
    gesture.current = null;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    const origin = { x: event.clientX, y: event.clientY };
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) next(origin);
      else previous(origin);
    } else if (Math.hypot(dx, dy) < TAP_SLOP_PX && !last) {
      const width = event.currentTarget.clientWidth;
      if (event.clientX < width * BACK_ZONE) previous(origin);
      else next(origin);
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse") return;
    const { clientWidth, clientHeight } = event.currentTarget;
    setPointer(event.clientX / clientWidth - 0.5, event.clientY / clientHeight - 0.5);
  };

  const copyRecap = async () => {
    window.clearTimeout(copiedTimer.current);
    try {
      await navigator.clipboard.writeText(recapText(wrapped, { includePrograms }));
      setCopied("copied");
    } catch {
      setCopied("blocked");
    }
    copiedTimer.current = window.setTimeout(() => {
      setCopied("idle");
    }, 1800);
  };

  const quiet = scene?.kind === "quiet";
  const footer = quiet ? (
    <div className="wf-acts" data-film-ignore="">
      <button type="button" className="wf-btn wf-btn-solid" onClick={onClose}>
        Close
      </button>
    </div>
  ) : (
    <>
      {wrapped.stats.length ? (
        <dl className="wf-stats" data-film-ignore="">
          {wrapped.stats.map((stat) => (
            <div key={stat.label}>
              <dt>{stat.label}</dt>
              <dd>{stat.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="wf-acts" data-film-ignore="">
        {recordable ? (
          <button
            type="button"
            className="wf-btn wf-btn-solid"
            onClick={() => {
              setSheetOpen(true);
            }}
          >
            Save video
          </button>
        ) : null}
        <button
          type="button"
          className={recordable ? "wf-btn" : "wf-btn wf-btn-solid"}
          onClick={() => void copyRecap()}
        >
          {copied === "copied" ? "Copied" : copied === "blocked" ? "Copy blocked" : "Copy recap"}
        </button>
      </div>
    </>
  );

  const style = { "--wf-bg": palette.background, "--wf-ink": palette.ink } as CSSProperties;

  return (
    <div
      className="wf"
      style={style}
      role="region"
      aria-label={`Scopedeck Wrapped ${wrapped.year}`}
      data-on={view.started ? "" : undefined}
      data-held={view.held ? "" : undefined}
      data-rec={view.recording ? "" : undefined}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={releaseHold}
      onPointerMove={onPointerMove}
    >
      <ColorField
        color={palette.background}
        cut={view.cut}
        origin={view.origin}
        reducedMotion={reducedMotion}
      />
      <div ref={stageRef} className="wf-stage" />
      <div className="wf-grain" aria-hidden="true" />
      <div className="wf-vignette" aria-hidden="true" />

      {view.started && scene ? (
        <>
          <div className="wf-top wf-enter">
            <div className="wf-bars" role="tablist" aria-label="Scenes">
              {scenes.map((item, index) => (
                <button
                  key={index}
                  type="button"
                  role="tab"
                  aria-label={item.name}
                  aria-selected={index === view.scene}
                  aria-current={index === view.scene ? "step" : undefined}
                  onClick={(event) => {
                    const origin = originOf(event);
                    jump(index, origin && { x: origin.x, y: origin.y + 40 });
                  }}
                >
                  <i>
                    <b ref={bindFill(index)} />
                  </i>
                </button>
              ))}
            </div>
            <div className="wf-meta">
              <span>{scene.name}</span>
              <span>
                {view.scene + 1} of {scenes.length}
              </span>
            </div>
          </div>

          <SceneCopy scene={scene} cut={view.cut} last={last} footer={footer} />

          <div className="wf-aux wf-enter">
            <WindowButtons
              fullscreen={fullscreen}
              onToggleFullscreen={onToggleFullscreen}
              onClose={onClose}
            />
          </div>
          <div className="wf-ctl wf-enter">
            <button
              type="button"
              className="wf-btn wf-btn-icon"
              aria-label={view.muted ? "Turn sound on" : "Mute sound"}
              onClick={toggleMute}
            >
              {view.muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="wf-btn wf-btn-icon"
              aria-label={view.paused ? "Play" : "Pause"}
              onClick={togglePause}
            >
              {view.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="wf-btn wf-btn-icon wf-prev"
              aria-label="Previous scene"
              onClick={(event) => {
                previous(originOf(event));
              }}
            >
              <ChevronLeft aria-hidden="true" />
            </button>
            <button
              type="button"
              className="wf-btn wf-btn-solid"
              onClick={(event) => {
                next(originOf(event));
              }}
            >
              {last ? "Replay" : "Next"}
            </button>
          </div>
        </>
      ) : null}

      <section
        className="wf-start"
        aria-labelledby="wf-start-title"
        data-gone={view.started ? "" : undefined}
        inert={view.started}
      >
        <div className="wf-corner">
          <WindowButtons fullscreen={fullscreen} onToggleFullscreen={onToggleFullscreen} onClose={onClose} />
        </div>
        {years.length > 1 ? (
          <div className="wf-years" role="group" aria-label="Year">
            {years.map((year) => (
              <button
                key={year}
                type="button"
                aria-pressed={year === wrapped.year}
                onClick={() => {
                  onSelectYear(year);
                }}
              >
                {year}
              </button>
            ))}
          </div>
        ) : null}
        <h1 id="wf-start-title">
          Your <em>{wrapped.year}</em> on HackerOne.
        </h1>
        <p>
          {webglError ??
            "Every report, payout and late-night submit, rebuilt as one minute of moving image. Best with sound on."}
        </p>
        <div className="wf-row">
          <button
            ref={playButton}
            type="button"
            className="wf-btn wf-btn-solid"
            disabled={starting}
            onClick={() => void play({ muted: false, scene: initialScene })}
          >
            Play with sound
          </button>
          <button
            type="button"
            className="wf-btn"
            disabled={starting}
            onClick={() => void play({ muted: true, scene: initialScene })}
          >
            Play muted
          </button>
        </div>
        <div>
          <small>Rendered on this device from your local cache. Nothing is uploaded.</small>
          <small>Tap the right side to skip, the left to go back, hold anywhere to pause.</small>
        </div>
      </section>

      {sheetOpen ? (
        <ExportSheet
          wrapped={wrapped}
          includePrograms={includePrograms}
          onIncludeProgramsChange={setIncludePrograms}
          startExport={startExport}
          cancelExport={cancelExport}
          onClose={() => {
            setSheetOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
