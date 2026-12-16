import { describe, expect, it } from "vitest";
import type { FormationSpec } from "@/domain/wrapped";
import {
  buildFormation,
  cityFormation,
  galaxyFormation,
  helixFormation,
  networkFormation,
  type Formation,
  type TextMask,
  type TextRasterizer,
} from "./formations";

const COUNT = 20_000;

/** A filled 200×80 rectangle, standing in for rasterised glyphs. */
const fakeMask: TextMask = (() => {
  const points: number[] = [];
  for (let y = 100; y < 180; y += 2) for (let x = 300; x < 500; x += 2) points.push(x, y);
  return { width: 1400, height: 520, points: Int32Array.from(points) };
})();
const rasterize: TextRasterizer = () => fakeMask;

const accentShare = (formation: Formation) => {
  let accents = 0;
  for (let i = 3; i < formation.positions.length; i += 4) accents += formation.positions[i] ?? 0;
  return accents / (formation.positions.length / 4);
};

const allFinite = (formation: Formation) =>
  formation.positions.every((value) => Number.isFinite(value)) &&
  Number.isFinite(formation.halfW) &&
  Number.isFinite(formation.halfH);

const SPECS: FormationSpec[] = [
  { kind: "text", text: "2026", width: 4.6, italic: true },
  { kind: "network", nodes: 47, landed: 31, highlighted: 4 },
  { kind: "network", nodes: 1, landed: 0, highlighted: 0 },
  { kind: "network", nodes: 900, landed: 400, highlighted: 30 },
  { kind: "city", months: [3, 5, 11, 4, 2, 6, 3, 7, 1, 4, 2, 5] },
  { kind: "city", months: new Array<number>(12).fill(0) },
  { kind: "clock", hours: Array.from({ length: 24 }, (_, h) => (h * 7) % 5) },
  { kind: "clock", hours: new Array<number>(24).fill(0) },
  { kind: "helix", accentRatio: 0.1 },
  { kind: "galaxy", coreRatio: 0.04 },
  { kind: "dot" },
];

describe("buildFormation", () => {
  it.each(SPECS)("builds $kind with count * 4 finite values", (spec) => {
    const formation = buildFormation(spec, COUNT, rasterize);
    expect(formation.positions).toHaveLength(COUNT * 4);
    expect(allFinite(formation)).toBe(true);
    expect(formation.halfW).toBeGreaterThan(0);
    expect(formation.halfH).toBeGreaterThan(0);
  });

  it.each(SPECS)("is deterministic for $kind", (spec) => {
    const a = buildFormation(spec, 2000, rasterize);
    const b = buildFormation(spec, 2000, rasterize);
    expect(Array.from(a.positions)).toEqual(Array.from(b.positions));
  });

  it("samples text from the mask and scales it to the requested width", () => {
    const formation = buildFormation({ kind: "text", text: "x", width: 4, italic: false }, COUNT, rasterize);
    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < COUNT * 0.9; i++) {
      const x = formation.positions[i * 4] ?? 0;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
    }
    expect(maxX - minX).toBeGreaterThan(3.8);
    expect(maxX - minX).toBeLessThan(4.2);
    expect(accentShare(formation)).toBeGreaterThan(0.03);
    expect(accentShare(formation)).toBeLessThan(0.07);
  });

  it("survives an empty text mask", () => {
    const empty: TextRasterizer = () => ({ width: 10, height: 10, points: new Int32Array() });
    expect(allFinite(buildFormation({ kind: "text", text: "", width: 4, italic: false }, 500, empty))).toBe(
      true,
    );
  });
});

describe("accent ratios follow the data", () => {
  it("colours the top accentRatio of the helix", () => {
    for (const ratio of [0, 0.1, 0.35, 1]) {
      expect(accentShare(helixFormation(COUNT, ratio))).toBeCloseTo(ratio, 1);
    }
  });

  it("colours the peak month's tower in the city", () => {
    const months = [3, 5, 11, 4, 2, 6, 3, 7, 1, 4, 2, 5];
    const max = Math.max(...months);
    const volume = months.map((v) => 0.2 + v / max);
    const total = volume.reduce((sum, v) => sum + v, 0);
    const expected = (1 - 0.18) * ((volume[2] ?? 0) / total);
    expect(accentShare(cityFormation(COUNT, months))).toBeCloseTo(expected, 2);
    expect(accentShare(cityFormation(COUNT, new Array<number>(12).fill(0)))).toBe(0);
  });

  it("only colours the network when reports are highlighted", () => {
    expect(accentShare(networkFormation(COUNT, { nodes: 40, landed: 20, highlighted: 0 }))).toBe(0);
    const share = accentShare(networkFormation(COUNT, { nodes: 40, landed: 20, highlighted: 4 }));
    expect(share).toBeGreaterThan(0);
    expect(share).toBeCloseTo(0.34 * (4 / 40), 1);
  });

  it("sizes the galaxy core at three times coreRatio, capped at all particles", () => {
    expect(accentShare(galaxyFormation(COUNT, 0.04))).toBeCloseTo(0.12, 1);
    expect(accentShare(galaxyFormation(COUNT, 0.5))).toBe(1);
    expect(accentShare(galaxyFormation(COUNT, 0))).toBe(0);
  });
});
