/**
 * Exports the film to a video file in real time.
 *
 * An offscreen 2D canvas composites each frame: the scene colour with the circular wipe, the
 * WebGL particles, optional burned-in captions and a small credit mark. That canvas is captured
 * with the soundtrack and encoded by MediaRecorder, preferring MP4 where the platform can encode
 * it. Captions only use scene copy and stats, which the domain keeps aggregate-only; program
 * names appear only when the caller passes them after an explicit opt-in.
 */
import type { WrappedScene, WrappedStat } from "@/domain/wrapped";

/** Output shape: 1080×1920 for stories, 1920×1080 for everything else. */
export type ExportFormat = "vertical" | "wide";

/** Pixel size of each export format. */
export const EXPORT_SIZE: Record<ExportFormat, { width: number; height: number }> = {
  vertical: { width: 1080, height: 1920 },
  wide: { width: 1920, height: 1080 },
};

const MIME_TYPES = [
  "video/mp4;codecs=avc1.640028,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm",
];

const FRAME_RATE = 30;
const BITRATE = 14_000_000;
const WIPE_SECONDS = 1.05;
const IDLE_BACKGROUND = "#14110F";

/** Thrown when this browser cannot record; WebKitGTK on Linux often lacks MediaRecorder. */
export class RecordingUnavailableError extends Error {
  constructor(message = "This system cannot record video.", cause?: unknown) {
    super(message, { cause });
    this.name = "RecordingUnavailableError";
  }
}

/** Whether this browser can export the film at all. The UI hides "Save video" when it cannot. */
export function canRecord(): boolean {
  return (
    typeof MediaRecorder !== "undefined" &&
    typeof HTMLCanvasElement !== "undefined" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function"
  );
}

/** The best container this browser can encode, or `""` to let MediaRecorder choose. */
export function pickMimeType(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  return MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
}

/** File extension for a recorded blob's type. */
export const extensionFor = (mimeType: string): "mp4" | "webm" => (mimeType.includes("mp4") ? "mp4" : "webm");

/** Options for {@link FilmRecorder}. */
export interface RecorderOptions {
  format: ExportFormat;
  /** Burn the kicker, headline and closing stats into the video. */
  captions: boolean;
  /** The WebGL canvas, already resized to the export size; `null` exports colour and copy only. */
  source: HTMLCanvasElement | null;
  /** The soundtrack; `null` records silent video. */
  audio: MediaStream | null;
  year: number;
  handle: string | null;
  stats: readonly WrappedStat[];
  /** Program handles for the end card; empty unless the viewer opted in for this export. */
  programs: readonly string[];
}

/** What the compositor needs to draw one frame. */
export interface RecorderFrame {
  scene: WrappedScene;
  isLast: boolean;
  /** Film-clock seconds since the scene started; drives the caption entrance. */
  sceneElapsed: number;
  /** Wall-clock seconds; drives the colour wipe. */
  wallTime: number;
}

const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);

function wrapLines(context: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const candidate = line ? `${line} ${word}` : word;
    if (context.measureText(candidate).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Records the film. Call {@link FilmRecorder.cut} on every scene change and
 * {@link FilmRecorder.drawFrame} right after each WebGL render, in the same task, so the
 * drawing buffer is still intact.
 *
 * @example
 * const recorder = new FilmRecorder({ format: "vertical", captions: true, source, audio, ... });
 * recorder.start();
 * // each frame: renderer.render(...); recorder.drawFrame({ scene, isLast, sceneElapsed, wallTime });
 * const blob = await recorder.stop();
 */
export class FilmRecorder {
  /** The composited output; show it as a live preview. */
  readonly canvas: HTMLCanvasElement;
  readonly width: number;
  readonly height: number;
  readonly mimeType: string;

  private readonly context: CanvasRenderingContext2D;
  private readonly recorder: MediaRecorder;
  private readonly tracks: MediaStreamTrack[];
  private readonly chunks: Blob[] = [];
  private readonly options: RecorderOptions;
  private readonly done: Promise<Blob>;
  private settle: (blob: Blob) => void = () => undefined;
  private wipeFrom = IDLE_BACKGROUND;
  private wipeTo = IDLE_BACKGROUND;
  private wipeAt = 0;
  private stopped = false;

  /** @throws {RecordingUnavailableError} When capture or encoding cannot start. */
  constructor(options: RecorderOptions) {
    if (!canRecord()) throw new RecordingUnavailableError();
    this.options = options;
    const { width, height } = EXPORT_SIZE[options.format];
    this.width = width;
    this.height = height;
    this.canvas = document.createElement("canvas");
    this.canvas.width = width;
    this.canvas.height = height;
    const context = this.canvas.getContext("2d");
    if (!context) throw new RecordingUnavailableError("Canvas 2D is unavailable.");
    this.context = context;

    const stream = this.canvas.captureStream(FRAME_RATE);
    // NOTE: Clones, so stopping them after the export leaves the live soundtrack tap untouched.
    for (const track of options.audio?.getAudioTracks() ?? []) stream.addTrack(track.clone());
    this.tracks = stream.getTracks();

    const mimeType = pickMimeType();
    try {
      this.recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType, videoBitsPerSecond: BITRATE } : { videoBitsPerSecond: BITRATE },
      );
    } catch (error) {
      this.stopTracks();
      throw new RecordingUnavailableError("Recording failed to start on this system.", error);
    }
    this.mimeType = this.recorder.mimeType || mimeType || "video/webm";
    this.recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) this.chunks.push(event.data);
    });
    this.done = new Promise<Blob>((resolve, reject) => {
      this.settle = resolve;
      this.recorder.addEventListener("stop", () => {
        this.stopTracks();
        resolve(new Blob(this.chunks, { type: this.mimeType }));
      });
      this.recorder.addEventListener("error", (event) => {
        this.stopTracks();
        reject(new RecordingUnavailableError("Recording failed.", event));
      });
    });
  }

  start(): void {
    this.recorder.start(500);
  }

  /** Starts the colour wipe into `background`. */
  cut(background: string, wallTime: number): void {
    this.wipeFrom = this.wipeTo;
    this.wipeTo = background;
    this.wipeAt = wallTime;
  }

  /** Composites one frame from the WebGL canvas and the scene copy. */
  drawFrame({ scene, isLast, sceneElapsed, wallTime }: RecorderFrame): void {
    if (this.stopped) return;
    const g = this.context;
    const { width: w, height: h } = this;
    const vertical = this.options.format === "vertical";
    const diagonal = Math.hypot(w, h);
    const wipe = ease(Math.min((wallTime - this.wipeAt) / WIPE_SECONDS, 1));

    g.globalAlpha = 1;
    g.textAlign = "left";
    g.fillStyle = this.wipeFrom;
    g.fillRect(0, 0, w, h);
    g.fillStyle = this.wipeTo;
    g.beginPath();
    g.arc(
      vertical ? w * 0.5 : w * 0.62,
      vertical ? h * 0.3 : h * 0.45,
      Math.max(0.1, wipe * diagonal * 1.02),
      0,
      Math.PI * 2,
    );
    g.fill();
    if (this.options.source) g.drawImage(this.options.source, 0, 0, w, h);

    const pad = vertical ? 80 : 110;
    const maxWidth = vertical ? w - pad * 2 : w * 0.56;
    g.fillStyle = scene.palette.ink;
    g.textBaseline = "alphabetic";
    g.globalAlpha = 0.78;
    g.font = `500 ${vertical ? 30 : 26}px "Familjen Grotesk", sans-serif`;
    const { year, handle } = this.options;
    g.fillText(`Scopedeck Wrapped ${year}${handle ? ` · @${handle}` : ""}`, pad, pad);

    if (isLast && this.options.programs.length) {
      g.globalAlpha = 0.78;
      g.font = `${vertical ? 28 : 24}px "Familjen Grotesk", sans-serif`;
      g.fillText(
        `Most reported: ${this.options.programs.join(", ")}`,
        pad,
        h - (vertical ? 96 : 64),
        maxWidth,
      );
    }
    if (!this.options.captions) return;

    const reveal = easeOut(Math.max(0, Math.min((sceneElapsed - 0.28) / 0.9, 1)));
    const rise = (1 - reveal) * 46;
    g.globalAlpha = reveal;
    let base = h - (vertical ? 230 : 150);
    if (isLast && this.options.stats.length) {
      const stats = this.options.stats;
      const columns = vertical ? 2 : 4;
      const gap = 36;
      const columnWidth = (maxWidth - (columns - 1) * gap) / columns;
      const rows = Math.ceil(stats.length / columns);
      const rowHeight = vertical ? 150 : 130;
      const top = base - rows * rowHeight + 40;
      stats.forEach((stat, i) => {
        const x = pad + (i % columns) * (columnWidth + gap);
        const y = top + Math.floor(i / columns) * rowHeight + rise;
        g.fillRect(x, y, columnWidth, 2);
        g.font = `${vertical ? 76 : 64}px "Instrument Serif", serif`;
        g.fillText(stat.value, x, y + (vertical ? 80 : 70), columnWidth);
        g.font = `${vertical ? 30 : 24}px "Familjen Grotesk", sans-serif`;
        g.fillText(stat.label, x, y + (vertical ? 120 : 104), columnWidth);
      });
      base = top - 50;
    }
    const size = vertical ? 118 : 128;
    g.font = `${size}px "Instrument Serif", serif`;
    const lines = wrapLines(g, scene.headline, maxWidth);
    lines.forEach((line, i) => {
      g.fillText(line, pad, base - (lines.length - 1 - i) * size * 0.96 + rise);
    });
    g.font = `${vertical ? 40 : 32}px "Familjen Grotesk", sans-serif`;
    g.fillText(scene.kicker, pad, base - (lines.length - 1) * size * 0.96 - size * 0.95 + rise, maxWidth);
  }

  /** Finishes the file. Resolves with the encoded video. */
  stop(): Promise<Blob> {
    this.halt();
    return this.done;
  }

  /** Abandons the export; the partial file is discarded. */
  cancel(): void {
    this.halt();
    this.done.catch(() => undefined);
  }

  private halt(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.recorder.state !== "inactive") {
      this.recorder.stop();
    } else {
      this.stopTracks();
      this.settle(new Blob(this.chunks, { type: this.mimeType }));
    }
  }

  private stopTracks(): void {
    for (const track of this.tracks) track.stop();
  }
}
