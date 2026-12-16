/**
 * The hero's film: Scopedeck Wrapped played from sample data with the app's own engine.
 *
 * - Ambient mode: muted, no controls, cycles through the scenes behind the hero and reports each
 *   scene's palette so the header can follow it. It only animates while on screen.
 * - Interactive mode: the fullscreen player, with a start card, the procedural soundtrack,
 *   progress bars, captions, the recap figures and keyboard controls, driven by the engine's
 *   timeline.
 * - Rendering: the WebGL renderer (and Three.js) is imported only when motion is allowed and a
 *   context can be created. Under reduced motion, or without WebGL, a Canvas 2D renderer draws
 *   the same formations; in ambient mode it draws one still frame.
 *
 * The page only talks to {@link mountHeroFilm}, so engine changes stay inside this file.
 */
import { buildWrapped, type Wrapped, type WrappedScene } from "@/domain/wrapped";
import { buildFormation, type Formation } from "@/features/wrapped/engine/formations";
import { createTextRasterizer, loadFilmFonts } from "@/features/wrapped/engine/text-raster";
import {
  createTimeline,
  isLastScene,
  isPaused,
  isStarted,
  MORPH_SECONDS,
  next,
  pause,
  play,
  previous,
  resume,
  jump,
  sceneElapsed,
  SCENE_SECONDS,
  segmentProgress,
  tick,
  type TimelineState,
} from "@/features/wrapped/engine/timeline";
import type { FilmAudio } from "@/features/wrapped/engine/audio";

type FilmAudioClass = typeof FilmAudio;
import { CanvasFilm } from "./film/canvas-film";
import { sampleWrappedInput } from "./sample-data";

/** Options for {@link mountHeroFilm}. */
export interface HeroFilmOptions {
  /** Shows the player (start card, sound, captions, controls) instead of the muted background loop. */
  interactive: boolean;
  /** Called whenever the visible scene's colours change, so surrounding UI can follow them. */
  onPalette?: (palette: WrappedScene["palette"]) => void;
  /** Called when the viewer asks to leave the interactive player. */
  onClose?: () => void;
}

/** A mounted film. */
export interface HeroFilm {
  dispose(): void;
}

const WIPE_MS = 900;

// NOTE: Light ink on the orange "reports" field is under 4.5:1 for the hero's body copy, so the
// background loop skips that scene; the fullscreen player keeps it, where only display type sits on it.
const AMBIENT_SKIP = new Set<WrappedScene["kind"]>(["reports"]);

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function particleCount(webgl: boolean): number {
  const area = window.innerWidth * window.innerHeight;
  if (webgl) return area > 1_400_000 ? 32_000 : area > 600_000 ? 22_000 : 12_000;
  return area > 1_400_000 ? 6000 : area > 600_000 ? 4500 : 2800;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// -----------------------------------------------------------------------------
// Renderers
// -----------------------------------------------------------------------------

/** What the film needs from a renderer, so WebGL and Canvas 2D are interchangeable. */
interface FilmDriver {
  readonly canvas: HTMLCanvasElement;
  readonly count: number;
  show(scene: WrappedScene, formation: Formation, animate: boolean): void;
  frame(seconds: number, morph: number, beat: number, paused: boolean): void;
  pointer(x: number, y: number): void;
  dispose(): void;
}

async function webglDriver(container: HTMLElement): Promise<FilmDriver | null> {
  const { FilmRenderer, WebGLUnavailableError } = await import("@/features/wrapped/engine/renderer");
  let renderer: InstanceType<typeof FilmRenderer>;
  try {
    renderer = new FilmRenderer({ count: particleCount(true) });
  } catch (error) {
    if (error instanceof WebGLUnavailableError) return null;
    throw error;
  }
  const resize = () => {
    renderer.resize(container.clientWidth, container.clientHeight);
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();
  return {
    canvas: renderer.canvas,
    count: renderer.count,
    show(scene, formation) {
      renderer.setScene(scene, formation);
    },
    frame(seconds, morph, beat, paused) {
      renderer.render({ time: seconds, morph, beat, paused });
    },
    pointer(x, y) {
      renderer.setPointer(x, y);
    },
    dispose() {
      observer.disconnect();
      renderer.dispose();
    },
  };
}

function canvasDriver(): FilmDriver {
  const canvas = el("canvas", "film-canvas");
  canvas.setAttribute("aria-hidden", "true");
  const count = particleCount(false);
  const film = new CanvasFilm(canvas, { count });
  return {
    canvas,
    count,
    show(scene, formation, animate) {
      film.show({ formation, palette: scene.palette, tilt: scene.tilt, spin: scene.spin }, !animate);
    },
    frame() {
      film.draw();
    },
    pointer() {
      // The 2D fallback has no camera to move.
    },
    dispose() {
      film.dispose();
      canvas.remove();
    },
  };
}

async function createDriver(container: HTMLElement, reduced: boolean): Promise<FilmDriver> {
  if (!reduced) {
    try {
      const driver = await webglDriver(container);
      if (driver) return driver;
    } catch {
      // A failed chunk load or shader compile falls through to the 2D renderer.
    }
  }
  return canvasDriver();
}

// -----------------------------------------------------------------------------
// Mounting
// -----------------------------------------------------------------------------

/**
 * Mounts the Wrapped film into `container`, which should be an empty, positioned element.
 *
 * @param container Receives the colour field, the canvas and, in interactive mode, the player UI.
 * @param opts See {@link HeroFilmOptions}.
 * @returns A handle whose `dispose` removes everything the film added.
 * @example
 * const film = mountHeroFilm(document.querySelector("#film")!, { interactive: false });
 * film.dispose();
 */
export function mountHeroFilm(container: HTMLElement, opts: HeroFilmOptions): HeroFilm {
  const reduced = prefersReducedMotion();
  const wrapped = buildWrapped(sampleWrappedInput());
  const scenes = opts.interactive
    ? wrapped.scenes
    : wrapped.scenes.filter((scene) => !AMBIENT_SKIP.has(scene.kind));

  const ground = el("div", "film-ground");
  const wipe = el("div", "film-wipe");
  const grain = el("div", "film-grain");
  for (const node of [ground, wipe, grain]) node.setAttribute("aria-hidden", "true");
  container.append(ground, wipe, grain);
  container.dataset.film = opts.interactive ? "player" : "ambient";

  const added: Element[] = [ground, wipe, grain];
  const cleanups: (() => void)[] = [];
  // An object rather than a boolean: TypeScript would narrow a local to `false` across awaits.
  const life = { disposed: false };
  let driver: FilmDriver | null = null;
  let wipeAnimation: Animation | null = null;

  const paint = (scene: WrappedScene, animate: boolean) => {
    const { background, ink } = scene.palette;
    container.style.setProperty("--film-ink", ink);
    container.style.setProperty("--film-bg", background);
    opts.onPalette?.(scene.palette);
    wipeAnimation?.cancel();
    if (!animate) {
      ground.style.background = background;
      return;
    }
    wipe.style.background = background;
    wipeAnimation = wipe.animate(
      [{ clipPath: "circle(0% at 67% 44%)" }, { clipPath: "circle(150% at 67% 44%)" }],
      { duration: WIPE_MS, easing: "cubic-bezier(0.7, 0, 0.2, 1)" },
    );
    wipeAnimation.onfinish = () => {
      ground.style.background = background;
    };
  };
  const firstScene = scenes[0];
  if (firstScene) paint(firstScene, false);

  const onPointer = (event: PointerEvent) => {
    const rect = container.getBoundingClientRect();
    driver?.pointer(
      (event.clientX - rect.left) / rect.width - 0.5,
      (event.clientY - rect.top) / rect.height - 0.5,
    );
  };
  container.addEventListener("pointermove", onPointer);
  cleanups.push(() => {
    container.removeEventListener("pointermove", onPointer);
  });

  const player = opts.interactive ? mountPlayer(container, wrapped, scenes, opts.onClose) : null;
  if (player) {
    added.push(...player.nodes);
    cleanups.push(() => {
      player.dispose();
    });
  }

  void (async () => {
    const [created, , audioModule] = await Promise.all([
      // PERF: Phones get the 2D renderer behind the hero and skip downloading Three.js; the
      // fullscreen player still uses WebGL.
      createDriver(container, reduced || (!player && window.innerWidth < 768)),
      loadFilmFonts(),
      // Loaded up front so the Play click can create the AudioContext synchronously, inside the gesture.
      player ? import("@/features/wrapped/engine/audio") : null,
    ]);
    if (life.disposed) {
      created.dispose();
      return;
    }
    driver = created;
    container.insertBefore(created.canvas, grain);
    created.canvas.classList.add("film-canvas");
    const rasterize = createTextRasterizer();
    const formations = scenes.map((scene) => buildFormation(scene.formation, created.count, rasterize));
    const show = (index: number, animate: boolean) => {
      const scene = scenes[index];
      const formation = formations[index];
      if (!scene || !formation) return;
      paint(scene, animate);
      created.show(scene, formation, animate);
    };
    if (player) {
      player.start(created, show, reduced, audioModule?.FilmAudio ?? null);
    } else {
      cleanups.push(runAmbient(container, created, show, formations.length, reduced));
    }
  })();

  return {
    dispose() {
      life.disposed = true;
      wipeAnimation?.cancel();
      for (const cleanup of cleanups) cleanup();
      driver?.dispose();
      for (const node of added) node.remove();
      delete container.dataset.film;
      container.style.removeProperty("--film-ink");
      container.style.removeProperty("--film-bg");
    },
  };
}

/** Cycles the scenes on a wall clock while the hero is visible. Returns a cleanup. */
function runAmbient(
  container: HTMLElement,
  driver: FilmDriver,
  show: (index: number, animate: boolean) => void,
  count: number,
  reduced: boolean,
): () => void {
  show(0, false);
  driver.frame(performance.now() / 1000, 1, 0, true);
  if (reduced || count === 0) return () => undefined;

  let index = 0;
  let sceneStart = performance.now() / 1000;
  let raf = 0;
  let visible = true;
  const loop = (ms: number) => {
    const seconds = ms / 1000;
    if (seconds - sceneStart > SCENE_SECONDS) {
      index = (index + 1) % count;
      sceneStart = seconds;
      show(index, true);
    }
    driver.frame(seconds, Math.min(1, (seconds - sceneStart) / MORPH_SECONDS), 0, false);
    raf = requestAnimationFrame(loop);
  };
  const resumeLoop = () => {
    if (raf || !visible || document.hidden) return;
    // Restart the scene's clock so a tab left in the background does not cut straight away.
    sceneStart = performance.now() / 1000;
    raf = requestAnimationFrame(loop);
  };
  const pauseLoop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };
  // PERF: The loop only runs while the hero is on screen and the tab is visible.
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? true;
    if (visible) resumeLoop();
    else pauseLoop();
  });
  observer.observe(container);
  const onVisibility = () => {
    if (document.hidden) pauseLoop();
    else resumeLoop();
  };
  document.addEventListener("visibilitychange", onVisibility);
  resumeLoop();
  return () => {
    pauseLoop();
    observer.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

// -----------------------------------------------------------------------------
// Interactive player
// -----------------------------------------------------------------------------

interface Player {
  nodes: Element[];
  start(
    driver: FilmDriver,
    show: (index: number, animate: boolean) => void,
    reduced: boolean,
    Audio: FilmAudioClass | null,
  ): void;
  dispose(): void;
}

const svg = (body: string, filled = false) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" ${filled ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2"'} aria-hidden="true">${body}</svg>`;
const ICON_PAUSE = svg(
  '<rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/>',
  true,
);
const ICON_PLAY = svg('<path d="M7 5v14l12-7z"/>', true);
const ICON_PREV = svg('<path d="M15 18l-6-6 6-6"/>');
const ICON_CLOSE = svg('<path d="M6 6l12 12M18 6L6 18"/>');
const ICON_SOUND = svg(
  '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
);
const ICON_MUTED = svg('<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/>');

function iconButton(label: string, icon: string): HTMLButtonElement {
  const button = el("button", "film-btn film-btn--icon");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;
  return button;
}

function textButton(label: string, solid = false): HTMLButtonElement {
  const button = el("button", solid ? "film-btn film-btn--solid" : "film-btn", label);
  button.type = "button";
  return button;
}

function mountPlayer(
  container: HTMLElement,
  wrapped: Wrapped,
  scenes: readonly WrappedScene[],
  onClose: (() => void) | undefined,
): Player {
  const close = () => onClose?.();
  const ui = el("div", "film-ui");

  const top = el("div", "film-top");
  const bars = el("div", "film-bars");
  bars.setAttribute("role", "group");
  bars.setAttribute("aria-label", "Scenes");
  const fills: HTMLElement[] = [];
  const barButtons = scenes.map((scene, index) => {
    const button = el("button", "film-bar");
    button.type = "button";
    button.setAttribute("aria-label", `Scene ${index + 1}: ${scene.name}`);
    const track = el("i");
    const fill = el("b");
    track.append(fill);
    button.append(track);
    fills.push(fill);
    bars.append(button);
    return button;
  });
  const meta = el("div", "film-meta");
  const sceneName = el("span");
  const sceneCount = el("span");
  meta.append(sceneName, sceneCount);
  top.append(bars, meta);

  const copy = el("div", "film-copy");
  copy.setAttribute("aria-live", "polite");
  const kicker = el("p", "film-kicker");
  const headline = el("h2", "film-headline");
  const stats = el("dl", "film-stats");
  for (const stat of wrapped.stats) {
    const item = el("div");
    item.append(el("dt", undefined, stat.label), el("dd", undefined, stat.value));
    stats.append(item);
  }
  copy.append(kicker, headline, stats);

  const note = el("p", "film-note", "Sample data");

  const controls = el("div", "film-controls");
  const soundButton = iconButton("Mute sound", ICON_SOUND);
  const pauseButton = iconButton("Pause", ICON_PAUSE);
  const prevButton = iconButton("Previous scene", ICON_PREV);
  const nextButton = textButton("Next", true);
  const closeButton = iconButton("Close the film", ICON_CLOSE);
  controls.append(soundButton, pauseButton, prevButton, nextButton, closeButton);

  const startCard = el("section", "film-start");
  startCard.setAttribute("aria-label", "Scopedeck Wrapped");
  const startTitle = el("h2");
  startTitle.append("Your ", el("em", undefined, String(wrapped.year)), " on HackerOne.");
  const startLead = el(
    "p",
    undefined,
    "Scopedeck Wrapped turns a year of reports and payouts into one minute of moving image. This one plays a made-up year. Best with sound on.",
  );
  const startRow = el("div", "film-start-row");
  const playSound = textButton("Play with sound", true);
  const playMuted = textButton("Play muted");
  const startClose = textButton("Close");
  for (const button of [playSound, playMuted]) button.disabled = true;
  startRow.append(playSound, playMuted, startClose);
  const startHint = el("small", undefined, "Arrow keys move between scenes. Space pauses.");
  startCard.append(startTitle, startLead, startRow, startHint);

  ui.append(top, copy, note, controls);
  container.append(ui, startCard);
  startClose.addEventListener("click", close);
  closeButton.addEventListener("click", close);

  let raf = 0;
  let audio: FilmAudio | null = null;
  let state: TimelineState = createTimeline(scenes.length);
  let shownCut = -1;
  const keyHandlers: ((event: KeyboardEvent) => void)[] = [];

  return {
    nodes: [ui, startCard],
    start(driver, show, reduced, Audio) {
      show(0, false);
      driver.frame(performance.now() / 1000, 1, 0, true);
      for (const button of [playSound, playMuted]) button.disabled = false;
      playSound.focus({ preventScroll: true });

      const clock = () => audio?.now() ?? performance.now() / 1000;
      const cutAt = (now: number) => (audio && !reduced ? audio.nextBeatAt(now) : undefined);

      const render = () => {
        const now = clock();
        const scene = state.scene;
        if (state.cut !== shownCut && scene >= 0) {
          const animate = shownCut !== -1 && !reduced;
          shownCut = state.cut;
          show(scene, animate);
          audio?.setScene(scene, isLastScene(state));
          if (animate) audio?.whoosh();
          const current = scenes[scene];
          sceneName.textContent = current?.name ?? "";
          sceneCount.textContent = `${scene + 1} / ${scenes.length}`;
          kicker.textContent = current?.kicker ?? "";
          headline.textContent = current?.headline ?? "";
          ui.classList.toggle("is-last", isLastScene(state));
          nextButton.textContent = isLastScene(state) ? "Watch again" : "Next";
          copy.classList.remove("is-shown");
          // Re-adding the class on the next frame restarts the caption's entrance transition.
          requestAnimationFrame(() => {
            copy.classList.add("is-shown");
          });
          barButtons.forEach((button, i) => {
            if (i === scene) button.setAttribute("aria-current", "step");
            else button.removeAttribute("aria-current");
          });
        }
        fills.forEach((fill, i) => {
          fill.style.transform = `scaleX(${segmentProgress(state, i, now)})`;
        });
        const paused = isPaused(state);
        pauseButton.setAttribute("aria-label", paused ? "Play" : "Pause");
        if (pauseButton.dataset.paused !== String(paused)) {
          pauseButton.dataset.paused = String(paused);
          pauseButton.innerHTML = paused ? ICON_PLAY : ICON_PAUSE;
        }
      };

      const loop = () => {
        audio?.schedule();
        const now = clock();
        state = tick(state, now);
        render();
        const morph = reduced ? 1 : Math.min(1, sceneElapsed(state, now) / MORPH_SECONDS);
        driver.frame(performance.now() / 1000, morph, audio?.pulse(now) ?? 0, isPaused(state));
        raf = requestAnimationFrame(loop);
      };

      const begin = (muted: boolean) => {
        audio = Audio?.create(muted) ?? null;
        soundButton.hidden = audio === null;
        soundButton.setAttribute("aria-label", muted ? "Turn sound on" : "Mute sound");
        soundButton.innerHTML = muted ? ICON_MUTED : ICON_SOUND;
        state = play(state, clock());
        // NOTE: Under reduced motion nothing advances by itself; the viewer steps through.
        if (reduced) state = pause(state, clock(), "manual");
        container.classList.add("is-playing");
        render();
        nextButton.focus({ preventScroll: true });
      };

      const togglePlayback = () => {
        const now = clock();
        if (isPaused(state)) {
          audio?.resume();
          state = resume(state, clock(), "manual");
        } else {
          state = pause(state, now, "manual");
          audio?.suspend();
        }
        render();
      };
      const step = (forward: boolean) => {
        audio?.resume();
        const now = clock();
        state = forward ? next(state, now, cutAt(now)) : previous(state, now, cutAt(now));
        if (reduced) state = pause(state, clock(), "manual");
        render();
      };

      playSound.addEventListener("click", () => {
        begin(false);
      });
      playMuted.addEventListener("click", () => {
        begin(true);
      });
      pauseButton.addEventListener("click", togglePlayback);
      prevButton.addEventListener("click", () => {
        step(false);
      });
      nextButton.addEventListener("click", () => {
        step(true);
      });
      soundButton.addEventListener("click", () => {
        if (!audio) return;
        const muted = !audio.muted;
        audio.setMuted(muted);
        soundButton.setAttribute("aria-label", muted ? "Turn sound on" : "Mute sound");
        soundButton.innerHTML = muted ? ICON_MUTED : ICON_SOUND;
      });
      barButtons.forEach((button, i) => {
        button.addEventListener("click", () => {
          const now = clock();
          state = jump(state, i, now);
          if (reduced) state = pause(state, clock(), "manual");
          render();
        });
      });
      const onKey = (event: KeyboardEvent) => {
        if (!isStarted(state)) return;
        if (event.key === "ArrowRight") step(true);
        else if (event.key === "ArrowLeft") step(false);
        else if (event.key === " " || event.key === "k") togglePlayback();
        else if (event.key === "m") soundButton.click();
        else return;
        event.preventDefault();
      };
      container.addEventListener("keydown", onKey);
      keyHandlers.push(onKey);
      // The film runs behind the start card too, so the formation settles into its layout.
      raf = requestAnimationFrame(loop);
    },
    dispose() {
      cancelAnimationFrame(raf);
      audio?.dispose();
      for (const handler of keyHandlers) container.removeEventListener("keydown", handler);
      container.classList.remove("is-playing");
    },
  };
}
