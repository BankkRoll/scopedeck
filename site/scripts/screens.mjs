/**
 * Regenerates the WebP screenshots in public/screens from docs/screenshots, at the PNGs' native
 * 2720px width and at half that for 1x screens. Needs ffmpeg on PATH; the output is committed, so
 * the site build itself never needs ffmpeg.
 *
 * Usage: pnpm --dir site screens
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SCREENS = [
  "programs",
  "programs-list",
  "composer",
  "assistant",
  "reports-board",
  "report",
  "hacktivity",
  "earnings",
  "wrapped",
];
const WIDTHS = [1360, 2720];

const source = fileURLToPath(new URL("../../docs/screenshots/", import.meta.url));
const target = fileURLToPath(new URL("../public/screens/", import.meta.url));
mkdirSync(target, { recursive: true });

for (const name of SCREENS) {
  for (const width of WIDTHS) {
    execFileSync("ffmpeg", [
      ...["-loglevel", "error", "-y", "-i", `${source}${name}.png`],
      ...["-vf", `scale=${width}:-1:flags=lanczos`],
      ...["-c:v", "libwebp", "-quality", "82", "-compression_level", "6"],
      `${target}${name}-${width}.webp`,
    ]);
  }
}
