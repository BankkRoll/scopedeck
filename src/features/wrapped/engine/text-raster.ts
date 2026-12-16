/**
 * Canvas-backed text rasterisation for text formations, and font loading for the film.
 */
import type { TextMask, TextRasterizer } from "./formations";

const WIDTH = 1400;
const HEIGHT = 520;
const MAX_FONT_PX = 360;
const MIN_FONT_PX = 60;
/** Alpha above which a pixel counts as covered; drops the anti-aliased fringe. */
const COVERAGE_ALPHA = 140;

const serif = (px: number, italic: boolean) => `${italic ? "italic " : ""}${px}px "Instrument Serif", serif`;

/**
 * Loads every face the film draws with on a canvas. Canvas text does not trigger font loading the
 * way DOM text does, so without this the first formations would rasterise in a fallback serif.
 * Never rejects: a missing face only changes the look.
 */
export async function loadFilmFonts(): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) return;
  await Promise.allSettled([
    document.fonts.load('200px "Instrument Serif"'),
    document.fonts.load('italic 200px "Instrument Serif"'),
    document.fonts.load('400 32px "Familjen Grotesk"'),
    document.fonts.load('500 32px "Familjen Grotesk"'),
  ]);
}

/**
 * A {@link TextRasterizer} that draws into one reused offscreen canvas. Text shrinks until it
 * fits 94% of the canvas width, then every other pixel is sampled.
 *
 * @throws When the browser cannot create a 2D context.
 */
export function createTextRasterizer(): TextRasterizer {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas 2D is unavailable");

  return (text: string, italic: boolean): TextMask => {
    context.clearRect(0, 0, WIDTH, HEIGHT);
    context.fillStyle = "#fff";
    context.textAlign = "center";
    context.textBaseline = "middle";
    let size = MAX_FONT_PX;
    context.font = serif(size, italic);
    while (context.measureText(text).width > WIDTH * 0.94 && size > MIN_FONT_PX) {
      size -= 10;
      context.font = serif(size, italic);
    }
    context.fillText(text, WIDTH / 2, HEIGHT / 2);
    const data = context.getImageData(0, 0, WIDTH, HEIGHT).data;
    const points: number[] = [];
    for (let y = 0; y < HEIGHT; y += 2) {
      for (let x = 0; x < WIDTH; x += 2) {
        if ((data[(y * WIDTH + x) * 4 + 3] ?? 0) > COVERAGE_ALPHA) points.push(x, y);
      }
    }
    return { width: WIDTH, height: HEIGHT, points: Int32Array.from(points) };
  };
}
