/**
 * Runs the Wrapped film: owns the renderer, the score, the timeline and an optional export, and
 * drives them from one animation frame loop.
 *
 * React only re-renders on cuts, pauses and toggles; per-frame work (particles, progress fills,
 * export compositing) happens imperatively in the loop. The scene list is snapshotted when the
 * film starts, so a background sync that changes the data cannot reshuffle a film mid-play.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefCallback } from "react";
import type { Wrapped, WrappedScene } from "@/domain/wrapped";
import { FilmAudio } from "./engine/audio";
import { buildFormation, type Formation, type TextRasterizer } from "./engine/formations";
import { EXPORT_SIZE, FilmRecorder, type ExportFormat } from "./engine/recorder";
import { FilmRenderer, WebGLUnavailableError } from "./engine/renderer";
import { createTextRasterizer, loadFilmFonts } from "./engine/text-raster";
import * as timeline from "./engine/timeline";
import { useReducedMotion } from "./use-reduced-motion";

/** Where a cut was triggered from, in viewport pixels; the colour wipe grows from there. */
export interface CutOrigin {
  x: number;
  y: number;
}

/** The film state React renders from. */
export interface FilmView {
  started: boolean;
  /** Current scene, or -1 before the film starts. */
  scene: number;
  /** Increments on every cut, so a replay of the same scene still re-animates. */
  cut: number;
  origin: CutOrigin | null;
  paused: boolean;
  /** Paused by press-and-hold; the chrome hides while held. */
  held: boolean;
  muted: boolean;
  recording: boolean;
}

/** Options for {@link FilmController.startExport}. */
export interface ExportRequest {
  format: ExportFormat;
  captions: boolean;
  /** Program handles for the end card; pass `[]` unless the viewer opted in. */
  programs: readonly string[];
  /** Called every frame with 0..1. */
  onProgress: (progress: number) => void;
}

/** A running export. */
export interface ExportHandle {
  /** Live composited preview. */
  canvas: HTMLCanvasElement;
  /** The video, or `null` when cancelled. */
  result: Promise<Blob | null>;
}

/** What {@link useFilm} returns. */
export interface FilmController {
  view: FilmView;
  /** The scenes on screen: the snapshot once playing, the live data before. */
  scenes: WrappedScene[];
  /** Why particles cannot render, or `null`. The film still plays without them. */
  webglError: string | null;
  /** True between pressing Play and the first cut, while fonts and formations load. */
  starting: boolean;
  /** Mount point for the WebGL canvas. */
  stageRef: RefCallback<HTMLDivElement>;
  /** Ref callback for scene `index`'s progress fill, which the loop scales every frame. */
  bindFill: (index: number) => (element: HTMLElement | null) => void;
  play: (options: { muted: boolean; scene: number }) => Promise<void>;
  next: (origin?: CutOrigin) => void;
  previous: (origin?: CutOrigin) => void;
  jump: (scene: number, origin?: CutOrigin) => void;
  togglePause: () => void;
  holdStart: () => void;
  holdEnd: () => void;
  toggleMute: () => void;
  setPointer: (x: number, y: number) => void;
  startExport: (request: ExportRequest) => ExportHandle;
  cancelExport: () => void;
}

interface ActiveExport {
  recorder: FilmRecorder;
  onProgress: (progress: number) => void;
  resolve: (blob: Blob | null) => void;
  reject: (error: unknown) => void;
}

const DENSE_PARTICLES = 42_000;
const LIGHT_PARTICLES = 22_000;

function particleBudget(): { count: number; pixelRatioCap: number } {
  const coarse = matchMedia("(pointer: coarse)").matches;
  const small = Math.min(window.innerWidth, window.innerHeight) < 700;
  return { count: coarse || small ? LIGHT_PARTICLES : DENSE_PARTICLES, pixelRatioCap: coarse ? 1.75 : 2 };
}

let fonts: Promise<void> | null = null;
const filmFonts = () => (fonts ??= loadFilmFonts());

const wallSeconds = () => performance.now() / 1000;

/**
 * Controller for the Wrapped film. Mount `stageRef` on a full-size element.
 *
 * @param wrapped - The live year; snapshotted when {@link FilmController.play} is called.
 */
export function useFilm(wrapped: Wrapped): FilmController {
  const stageElementRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<FilmRenderer | null>(null);
  const audioRef = useRef<FilmAudio | null>(null);
  const exportRef = useRef<ActiveExport | null>(null);
  const timelineRef = useRef(timeline.createTimeline(wrapped.scenes.length));
  const scenesRef = useRef<WrappedScene[]>(wrapped.scenes);
  const formationsRef = useRef<(Formation | undefined)[]>([]);
  const cacheRef = useRef(new Map<string, Formation>());
  const rasterRef = useRef<TextRasterizer | null>(null);
  const fillsRef = useRef<(HTMLElement | null)[]>([]);
  const pendingOriginRef = useRef<CutOrigin | null>(null);
  const reducedRef = useRef(false);
  const mutedRef = useRef(false);
  const wrappedRef = useRef(wrapped);

  const reduced = useReducedMotion();
  const [webglError, setWebglError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [snapshot, setSnapshot] = useState<WrappedScene[] | null>(null);
  const [view, setView] = useState<FilmView>({
    started: false,
    scene: -1,
    cut: 0,
    origin: null,
    paused: false,
    held: false,
    muted: false,
    recording: false,
  });

  useEffect(() => {
    reducedRef.current = reduced;
    wrappedRef.current = wrapped;
  });

  const clock = useCallback(() => audioRef.current?.now() ?? wallSeconds(), []);

  const formationFor = useCallback((scene: WrappedScene): Formation | undefined => {
    const renderer = rendererRef.current;
    if (!renderer) return undefined;
    const key = JSON.stringify(scene.formation);
    let formation = cacheRef.current.get(key);
    if (!formation) {
      rasterRef.current ??= createTextRasterizer();
      formation = buildFormation(scene.formation, renderer.count, rasterRef.current);
      cacheRef.current.set(key, formation);
    }
    return formation;
  }, []);

  const paintFills = useCallback(
    (state: timeline.TimelineState) => {
      fillsRef.current.forEach((fill, index) => {
        if (fill) fill.style.transform = `scaleX(${timeline.segmentProgress(state, index, clock())})`;
      });
    },
    [clock],
  );

  const commit = useCallback(
    (next: timeline.TimelineState, origin?: CutOrigin) => {
      const previous = timelineRef.current;
      if (next === previous) return;
      timelineRef.current = next;
      const audio = audioRef.current;
      const didCut = next.cut !== previous.cut;
      if (didCut) {
        const scene = scenesRef.current[next.scene];
        const formation = formationsRef.current[next.scene];
        if (scene && formation) rendererRef.current?.setScene(scene, formation);
        audio?.setScene(next.scene, timeline.isLastScene(next));
        audio?.whoosh();
        if (scene) exportRef.current?.recorder.cut(scene.palette.background, wallSeconds());
        paintFills(next);
      }
      const paused = timeline.isPaused(next);
      if (audio && paused !== timeline.isPaused(previous)) {
        if (paused) audio.suspend();
        else if (!document.hidden) audio.resume();
      }
      const cutOrigin = didCut ? (origin ?? pendingOriginRef.current) : null;
      if (didCut) pendingOriginRef.current = null;
      setView((current) => ({
        ...current,
        started: timeline.isStarted(next),
        scene: next.scene,
        cut: next.cut,
        origin: didCut ? cutOrigin : current.origin,
        paused,
        held: next.pause === "hold",
      }));
    },
    [paintFills],
  );

  const restoreSize = useCallback(() => {
    const stage = stageElementRef.current;
    if (stage) rendererRef.current?.resize(stage.clientWidth, stage.clientHeight);
  }, []);

  const endExport = useCallback(
    (blob: Promise<Blob> | null) => {
      const active = exportRef.current;
      if (!active) return;
      exportRef.current = null;
      if (blob) blob.then(active.resolve, active.reject);
      else active.resolve(null);
      restoreSize();
      setView((current) => ({ ...current, recording: false }));
    },
    [restoreSize],
  );

  // Renderer lifetime follows the stage element. A fresh canvas per mount keeps StrictMode's
  // remount from inheriting a lost WebGL context.
  const stageRef = useCallback((stage: HTMLDivElement | null) => {
    if (!stage) return;
    stageElementRef.current = stage;
    let renderer: FilmRenderer;
    try {
      renderer = new FilmRenderer(particleBudget());
    } catch (error) {
      setWebglError(
        error instanceof WebGLUnavailableError ? error.message : "The film could not start its renderer.",
      );
      return;
    }
    renderer.canvas.className = "absolute inset-0 block size-full";
    stage.append(renderer.canvas);
    rendererRef.current = renderer;
    cacheRef.current = new Map();
    renderer.resize(stage.clientWidth, stage.clientHeight);
    const observer = new ResizeObserver(() => {
      if (!exportRef.current) renderer.resize(stage.clientWidth, stage.clientHeight);
    });
    observer.observe(stage);
    return () => {
      observer.disconnect();
      renderer.dispose();
      rendererRef.current = null;
      stageElementRef.current = null;
    };
  }, []);

  // PERF: Text formations need the fonts and a canvas readback; build them while the start card
  // is up, one per task, so pressing Play does not stall.
  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    void filmFonts().then(() => {
      wrapped.scenes.forEach((scene, index) => {
        timers.push(
          window.setTimeout(() => {
            if (!cancelled) formationFor(scene);
          }, index * 16),
        );
      });
    });
    return () => {
      cancelled = true;
      timers.forEach((timer) => {
        window.clearTimeout(timer);
      });
    };
  }, [wrapped, formationFor]);

  // The frame loop runs for the page's lifetime, so the idle formation drifts behind the start card.
  useEffect(() => {
    let frame = 0;
    const loop = (ms: number) => {
      frame = requestAnimationFrame(loop);
      const audio = audioRef.current;
      audio?.schedule();
      const now = clock();
      commit(timeline.tick(timelineRef.current, now));
      const state = timelineRef.current;
      const started = timeline.isStarted(state);
      const paused = timeline.isPaused(state);
      if (started) {
        const fill = fillsRef.current[state.scene];
        if (fill) fill.style.transform = `scaleX(${timeline.sceneProgress(state, now)})`;
      }
      const elapsed = timeline.sceneElapsed(state, now);
      const active = exportRef.current;
      const audible = audio && (!audio.muted || active);
      rendererRef.current?.render({
        time: ms / 1000,
        morph: started ? elapsed / timeline.MORPH_SECONDS : 1,
        beat: audible && !paused && !reducedRef.current ? audio.pulse(now) : 0,
        paused,
      });
      if (active) {
        const scene = scenesRef.current[state.scene];
        if (scene) {
          active.recorder.drawFrame({
            scene,
            isLast: timeline.isLastScene(state),
            sceneElapsed: elapsed,
            wallTime: wallSeconds(),
          });
        }
        active.onProgress(timeline.exportProgress(state, now));
        if (timeline.exportFinished(state, now)) endExport(active.recorder.stop());
      }
    };
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [clock, commit, endExport]);

  // A hidden window freezes the score, and with it the film clock.
  useEffect(() => {
    const onVisibility = () => {
      const audio = audioRef.current;
      if (!audio) return;
      if (document.hidden) audio.suspend();
      else if (!timeline.isPaused(timelineRef.current)) audio.resume();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(
    () => () => {
      exportRef.current?.recorder.cancel();
      exportRef.current?.resolve(null);
      exportRef.current = null;
      audioRef.current?.dispose();
      audioRef.current = null;
    },
    [],
  );

  const play = useCallback(
    async ({ muted, scene }: { muted: boolean; scene: number }) => {
      if (timeline.isStarted(timelineRef.current) || audioRef.current) return;
      // Created before any await so it starts inside the click's user activation.
      const audio = FilmAudio.create(muted);
      audioRef.current = audio;
      audio?.resume();
      mutedRef.current = muted;
      setStarting(true);
      setView((current) => ({ ...current, muted }));
      await filmFonts();
      const scenes = wrappedRef.current.scenes;
      scenesRef.current = scenes;
      formationsRef.current = scenes.map((item) => formationFor(item));
      setSnapshot(scenes);
      setStarting(false);
      const fresh = timeline.createTimeline(scenes.length);
      timelineRef.current = fresh;
      commit(timeline.play(fresh, clock(), timeline.clampScene(fresh, scene)));
    },
    [clock, commit, formationFor],
  );

  const navigate = useCallback(
    (
      move: (state: timeline.TimelineState, now: number, at?: number) => timeline.TimelineState,
      origin?: CutOrigin,
    ) => {
      if (exportRef.current) return;
      const now = clock();
      const audio = audioRef.current;
      const at = audio && !audio.muted && !reducedRef.current ? audio.nextBeatAt(now) : undefined;
      pendingOriginRef.current = origin ?? null;
      commit(move(timelineRef.current, now, at), origin);
    },
    [clock, commit],
  );

  const controls = useMemo(
    () => ({
      next: (origin?: CutOrigin) => {
        navigate(timeline.next, origin);
      },
      previous: (origin?: CutOrigin) => {
        navigate(timeline.previous, origin);
      },
      jump: (scene: number, origin?: CutOrigin) => {
        navigate((state, now, at) => timeline.jump(state, scene, now, at), origin);
      },
      togglePause: () => {
        if (!exportRef.current) commit(timeline.togglePause(timelineRef.current, clock()));
      },
      holdStart: () => {
        if (!exportRef.current) commit(timeline.pause(timelineRef.current, clock(), "hold"));
      },
      holdEnd: () => {
        commit(timeline.resume(timelineRef.current, clock(), "hold"));
      },
      toggleMute: () => {
        const muted = !mutedRef.current;
        mutedRef.current = muted;
        audioRef.current?.setMuted(muted);
        setView((current) => ({ ...current, muted }));
      },
      setPointer: (x: number, y: number) => {
        rendererRef.current?.setPointer(x, y);
      },
    }),
    [clock, commit, navigate],
  );

  const startExport = useCallback(
    ({ format, captions, programs, onProgress }: ExportRequest): ExportHandle => {
      const renderer = rendererRef.current;
      const { width, height } = EXPORT_SIZE[format];
      renderer?.resize(width, height, { pixelRatio: 1, recording: true });
      let recorder: FilmRecorder;
      try {
        const current = wrappedRef.current;
        recorder = new FilmRecorder({
          format,
          captions,
          source: renderer?.canvas ?? null,
          audio: audioRef.current?.stream ?? null,
          year: current.year,
          handle: current.handle,
          stats: current.stats,
          programs,
        });
      } catch (error) {
        restoreSize();
        throw error;
      }
      const result = new Promise<Blob | null>((resolve, reject) => {
        exportRef.current = { recorder, onProgress, resolve, reject };
      });
      audioRef.current?.resume();
      recorder.start();
      commit(timeline.play(timelineRef.current, clock(), 0));
      setView((current) => ({ ...current, recording: true }));
      return { canvas: recorder.canvas, result };
    },
    [clock, commit, restoreSize],
  );

  const cancelExport = useCallback(() => {
    const active = exportRef.current;
    if (!active) return;
    active.recorder.cancel();
    endExport(null);
  }, [endExport]);

  const bindFill = useCallback(
    (index: number) => (element: HTMLElement | null) => {
      fillsRef.current[index] = element;
    },
    [],
  );

  return {
    view,
    scenes: snapshot ?? wrapped.scenes,
    webglError,
    starting,
    stageRef,
    bindFill,
    play,
    ...controls,
    startExport,
    cancelExport,
  };
}
