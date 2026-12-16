/**
 * A Canvas 2D stand-in for the Wrapped film renderer: draws the engine's particle formations
 * with a slow turntable and morphs between them. It has no WebGL dependency, so it doubles as
 * the fallback where WebGL is unavailable.
 */
import type { Formation } from "@/features/wrapped/engine/formations";
import type { WrappedScene } from "@/domain/wrapped";

/** One formation plus how it is lit and turned. */
export interface FilmShot {
  formation: Formation;
  palette: WrappedScene["palette"];
  tilt: number;
  spin: WrappedScene["spin"];
}

interface CanvasFilmOptions {
  /** Particle count; every formation passed to {@link CanvasFilm.show} must be built with it. */
  count: number;
}

const MORPH_MS = 1600;
const MAX_DELAY = 0.35;
const CAMERA = 7;

/**
 * Mirrors the WebGL renderer's "film" layout: the right side when wide, the top half when
 * portrait, so the copy sits in the same free area whichever renderer draws.
 */
function filmFit(width: number, height: number) {
  if (width / height >= 1.05) {
    return { cx: width * 0.67, cy: height * 0.44, width: width * 0.5, height: height * 0.68 };
  }
  return { cx: width / 2, cy: height * 0.3, width: width * 0.9, height: height * 0.46 };
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Particle film on a 2D canvas. Call {@link CanvasFilm.draw} every frame to animate, or once for a still. */
export class CanvasFilm {
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly from: Float32Array;
  private readonly current: Float32Array;
  private readonly delays: Float32Array;
  private to: Float32Array;
  private shot: FilmShot | null = null;
  private fromScale = 1;
  private morphStart = -Infinity;
  private readonly resize: ResizeObserver;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private readonly epoch = performance.now();

  private readonly canvas: HTMLCanvasElement;
  private readonly options: CanvasFilmOptions;

  constructor(canvas: HTMLCanvasElement, options: CanvasFilmOptions) {
    this.canvas = canvas;
    this.options = options;
    this.ctx = canvas.getContext("2d");
    const size = options.count * 4;
    this.from = new Float32Array(size);
    this.current = new Float32Array(size);
    this.to = new Float32Array(size);
    this.delays = new Float32Array(options.count);
    for (let i = 0; i < options.count; i++) this.delays[i] = (((i * 2654435761) % 1000) / 1000) * MAX_DELAY;
    this.resize = new ResizeObserver(() => {
      this.measure();
      this.draw();
    });
    this.resize.observe(canvas);
    this.measure();
  }

  /** Moves to `shot`, morphing from the current positions unless `instant` is set. */
  show(shot: FilmShot, instant = false): void {
    const previous = this.shot;
    this.from.set(previous ? this.current : shot.formation.positions);
    this.fromScale = previous ? this.scaleFor(previous.formation) : this.scaleFor(shot.formation);
    this.to = shot.formation.positions;
    this.shot = shot;
    this.morphStart = instant || !previous ? -Infinity : performance.now();
    this.draw();
  }

  /** Releases the resize observer; the canvas is left to the caller. */
  dispose(): void {
    this.resize.disconnect();
  }

  /** Draws one frame for the current time. */
  draw(now = performance.now()): void {
    const { ctx, shot } = this;
    if (!ctx || !shot || !this.width) return;
    const { count } = this.options;
    const progress = Math.min(1, Math.max(0, (now - this.morphStart) / MORPH_MS));
    const toScale = this.scaleFor(shot.formation);
    const scale = this.fromScale + (toScale - this.fromScale) * easeInOut(progress);
    const fit = filmFit(this.width, this.height);
    const cx = fit.cx * this.dpr;
    const cy = fit.cy * this.dpr;
    const seconds = (now - this.epoch) / 1000;
    const yaw = shot.spin === "sway" ? Math.sin(seconds * 0.4) * 0.35 : shot.spin * seconds;
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const sinX = Math.sin(shot.tilt);
    const cosX = Math.cos(shot.tilt);
    const px = scale * this.dpr;
    const dot = Math.max(1, 1.5 * this.dpr);

    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (let pass = 0; pass < 2; pass++) {
      ctx.fillStyle = pass === 0 ? shot.palette.ink : shot.palette.accent;
      ctx.globalAlpha = pass === 0 ? 0.78 : 1;
      for (let i = 0; i < count; i++) {
        const o = i * 4;
        const local = Math.min(1, Math.max(0, (progress - (this.delays[i] ?? 0)) / (1 - MAX_DELAY)));
        const k = easeInOut(local);
        const fx = this.from[o] ?? 0;
        const fy = this.from[o + 1] ?? 0;
        const fz = this.from[o + 2] ?? 0;
        const x = fx + ((this.to[o] ?? 0) - fx) * k;
        const y = fy + ((this.to[o + 1] ?? 0) - fy) * k;
        const z = fz + ((this.to[o + 2] ?? 0) - fz) * k;
        const accent = (this.to[o + 3] ?? 0) > 0.5;
        if (pass === 0) {
          this.current[o] = x;
          this.current[o + 1] = y;
          this.current[o + 2] = z;
        }
        if (accent !== (pass === 1)) continue;
        const rx = x * cosY + z * sinY;
        const rz = -x * sinY + z * cosY;
        const ry = y * cosX - rz * sinX;
        const depth = y * sinX + rz * cosX;
        const perspective = CAMERA / (CAMERA - depth);
        if (perspective <= 0) continue;
        const size = dot * Math.min(1.8, perspective);
        ctx.fillRect(
          cx + rx * px * perspective - size / 2,
          cy - ry * px * perspective - size / 2,
          size,
          size,
        );
      }
    }
    ctx.globalAlpha = 1;
  }

  private measure(): void {
    const rect = this.canvas.getBoundingClientRect();
    // PERF: Capping the backing store at 2x keeps a 4K display from filling 33M pixels a frame.
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = rect.width;
    this.height = rect.height;
    this.canvas.width = Math.round(rect.width * this.dpr);
    this.canvas.height = Math.round(rect.height * this.dpr);
  }

  private scaleFor(formation: Formation): number {
    const fit = filmFit(this.width, this.height);
    return Math.min(fit.width / (2 * formation.halfW), fit.height / (2 * formation.halfH));
  }
}
