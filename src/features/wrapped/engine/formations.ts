/**
 * Point-cloud generators for the Wrapped film. Each returns `count` particles as xyzw, where w is
 * 1 for accent-coloured particles and 0 otherwise, plus the half extents the layout fits into
 * the viewport. Everything is deterministic for a given seed so the film and its export match.
 */
import type { FormationSpec } from "@/domain/wrapped";

/** A particle layout ready to upload as a vec4 attribute. */
export interface Formation {
  /** `count * 4` floats: x, y, z, accent. */
  positions: Float32Array;
  halfW: number;
  halfH: number;
}

/** Text rasterised to a coverage mask, so text formations can be tested without a canvas. */
export interface TextMask {
  width: number;
  height: number;
  /** Flat list of x, y pairs of covered pixels. */
  points: Int32Array;
}

/** Rasterises `text` in the display serif; injected because it needs a canvas and loaded fonts. */
export type TextRasterizer = (text: string, italic: boolean) => TextMask;

const TAU = Math.PI * 2;

/** Seeded uniform [0, 1) generator (mulberry32). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Draw {
  rnd: () => number;
  gauss: () => number;
}

function draw(seed: number): Draw {
  const rnd = seededRandom(seed);
  const gauss = () => {
    let u = 0;
    let v = 0;
    while (!u) u = rnd();
    while (!v) v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
  };
  return { rnd, gauss };
}

function put(a: Float32Array, i: number, x: number, y: number, z: number, w: number) {
  a[i * 4] = x;
  a[i * 4 + 1] = y;
  a[i * 4 + 2] = z;
  a[i * 4 + 3] = w;
}

function fibonacci(i: number, n: number, r: number): [number, number, number] {
  const y = n > 1 ? 1 - (i / (n - 1)) * 2 : 0;
  const q = Math.sqrt(Math.max(0, 1 - y * y));
  const phi = i * 2.399963;
  return [Math.cos(phi) * q * r, y * r, Math.sin(phi) * q * r];
}

// -----------------------------------------------------------------------------
// Generators
// -----------------------------------------------------------------------------

/** A soft ball at the origin, the film's resting state between plays. */
export function dotFormation(count: number, seed = 1): Formation {
  const { gauss } = draw(seed);
  const a = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) put(a, i, gauss() * 0.22, gauss() * 0.22, gauss() * 0.22, 0);
  return { positions: a, halfW: 0.9, halfH: 0.9 };
}

/**
 * Samples a text mask into a flat word with a loose ring of dust behind it, scaled so the text
 * is `width` units wide. 5% of the letter particles are accents, for sparkle.
 */
export function textFormation(count: number, mask: TextMask, width: number, seed = 2): Formation {
  const { rnd, gauss } = draw(seed);
  const a = new Float32Array(count * 4);
  const pts = mask.points;
  const covered = pts.length / 2;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let j = 0; j < pts.length; j += 2) {
    const x = pts[j] ?? 0;
    const y = pts[j + 1] ?? 0;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (!covered) {
    x0 = 0;
    x1 = 1;
    y0 = 0;
    y1 = 1;
  }
  const k = width / (x1 - x0 || 1);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  for (let i = 0; i < count; i++) {
    if (i < count * 0.9 && covered) {
      const j = Math.floor(rnd() * covered) * 2;
      put(
        a,
        i,
        ((pts[j] ?? 0) - cx + rnd() * 2) * k,
        -((pts[j + 1] ?? 0) - cy + rnd() * 2) * k,
        gauss() * 0.05,
        rnd() < 0.05 ? 1 : 0,
      );
    } else {
      const r = width * 0.45 + rnd() * width * 0.35;
      const t = rnd() * TAU;
      put(a, i, Math.cos(t) * r, gauss() * width * 0.2, Math.sin(t) * r - 1.5, 0);
    }
  }
  return { positions: a, halfW: width / 2 + 0.2, halfH: ((y1 - y0) * k) / 2 + 0.3 };
}

/** Most nodes the network draws; beyond this, nodes stand for several reports each. */
export const MAX_NETWORK_NODES = 160;

/**
 * One cluster per report on a sphere, linked to its three nearest neighbours. Landed reports are
 * denser; highlighted ones (criticals) are accent coloured and largest.
 */
export function networkFormation(
  count: number,
  spec: { nodes: number; landed: number; highlighted: number },
  seed = 3,
): Formation {
  const { rnd, gauss } = draw(seed);
  const a = new Float32Array(count * 4);
  const scale = spec.nodes > MAX_NETWORK_NODES ? MAX_NETWORK_NODES / spec.nodes : 1;
  const nodes = Math.max(1, Math.min(spec.nodes, MAX_NETWORK_NODES));
  const highlighted = Math.min(nodes, Math.round(spec.highlighted * scale));
  const landed = Math.min(nodes, Math.round(spec.landed * scale));
  const centers: [number, number, number][] = [];
  for (let k = 0; k < nodes; k++) centers.push(fibonacci(k, nodes, 1.7 + ((k * 7) % 5) * 0.1));
  const links: [number, number][] = [];
  if (nodes > 1) {
    centers.forEach((c, k) => {
      const nearest = centers
        .map((o, j) => [Math.hypot(o[0] - c[0], o[1] - c[1], o[2] - c[2]), j] as const)
        .sort((p, q) => p[0] - q[0])
        .slice(1, 4);
      for (const [, j] of nearest) links.push([k, j]);
    });
  }
  for (let i = 0; i < count; i++) {
    const r = rnd();
    if (r < 0.34 || !links.length) {
      const k = i % nodes;
      const c = centers[k] ?? [0, 0, 0];
      const spread = k < highlighted ? 0.16 : k < landed ? 0.09 : 0.05;
      put(
        a,
        i,
        c[0] + gauss() * spread,
        c[1] + gauss() * spread,
        c[2] + gauss() * spread,
        k < highlighted ? 1 : 0,
      );
    } else if (r < 0.66) {
      const [from, to] = links[i % links.length] ?? [0, 0];
      const p = centers[from] ?? [0, 0, 0];
      const q = centers[to] ?? [0, 0, 0];
      const t = rnd();
      put(
        a,
        i,
        p[0] + (q[0] - p[0]) * t + gauss() * 0.012,
        p[1] + (q[1] - p[1]) * t + gauss() * 0.012,
        p[2] + (q[2] - p[2]) * t + gauss() * 0.012,
        0,
      );
    } else {
      const p = fibonacci(Math.floor(rnd() * 4000), 4000, 2.6 + gauss() * 0.3);
      put(a, i, p[0], p[1], p[2], 0);
    }
  }
  return { positions: a, halfW: 2.7, halfH: 2.7 };
}

/** Twelve hollow towers on a grid floor; tower height is the month's count, the peak is accent. */
export function cityFormation(count: number, months: readonly number[], seed = 4): Formation {
  const { rnd, gauss } = draw(seed);
  const a = new Float32Array(count * 4);
  const max = Math.max(1, ...months);
  const volume = months.map((v) => 0.2 + v / max);
  const total = volume.reduce((s, v) => s + v, 0) || 1;
  const peak = months.some((v) => v > 0) ? months.indexOf(Math.max(...months)) : -1;
  const base = -1.5;
  const ground = Math.floor(count * 0.18);
  let i = 0;
  for (; i < ground; i++) {
    put(
      a,
      i,
      Math.round((rnd() - 0.5) * 36) / 4 + gauss() * 0.01,
      base,
      Math.round((rnd() - 0.5) * 16) / 4 + gauss() * 0.01,
      0,
    );
  }
  for (let b = 0; b < 12; b++) {
    const n = Math.floor(((count - ground) * (volume[b] ?? 0)) / total);
    const h = 0.15 + ((months[b] ?? 0) / max) * 3;
    const x = -3.6 + b * 0.655;
    const w = 0.44;
    for (let j = 0; j < n && i < count; j++, i++) {
      const face = Math.floor(rnd() * 3);
      let px = x + (rnd() - 0.5) * w;
      let pz = (rnd() - 0.5) * w;
      let py = base + rnd() * h;
      if (face === 0) pz = (rnd() < 0.5 ? -0.5 : 0.5) * w;
      else if (face === 1) px = x + (rnd() < 0.5 ? -0.5 : 0.5) * w;
      else py = base + h;
      put(a, i, px, py, pz, b === peak ? 1 : 0);
    }
  }
  for (; i < count; i++) put(a, i, (rnd() - 0.5) * 9, base, (rnd() - 0.5) * 4, 0);
  return { positions: a, halfW: 4.3, halfH: 1.9 };
}

/** A 24-hour dial: one ray per hour, as long as that hour's count; the peak hour is accent. */
export function clockFormation(count: number, hours: readonly number[], seed = 5): Formation {
  const { rnd, gauss } = draw(seed);
  const a = new Float32Array(count * 4);
  const max = Math.max(1, ...hours);
  const peak = hours.some((v) => v > 0) ? hours.indexOf(Math.max(...hours)) : -1;
  const angleOf = (h: number) => Math.PI / 2 - (h / 24) * TAU;
  for (let i = 0; i < count; i++) {
    const r = rnd();
    if (r < 0.62) {
      const h = Math.floor(rnd() * 24);
      const len = 0.15 + ((hours[h] ?? 0) / max) * 1.9;
      const ang = angleOf(h);
      const t = rnd();
      const rr = 0.75 + t * len;
      const wd = gauss() * 0.045;
      put(
        a,
        i,
        Math.cos(ang) * rr - Math.sin(ang) * wd,
        Math.sin(ang) * rr + Math.cos(ang) * wd,
        gauss() * 0.03 + (t > 0.97 ? 0.05 : 0),
        h === peak ? 1 : 0,
      );
    } else if (r < 0.8) {
      const ang = rnd() * TAU;
      const rr = 0.62 + gauss() * 0.015;
      put(a, i, Math.cos(ang) * rr, Math.sin(ang) * rr, gauss() * 0.02, 0);
    } else if (r < 0.9) {
      const h = Math.floor(rnd() * 24);
      const ang = angleOf(h);
      const rr = 2.85 + gauss() * 0.02;
      put(
        a,
        i,
        Math.cos(ang) * rr + gauss() * 0.03,
        Math.sin(ang) * rr + gauss() * 0.03,
        0,
        h === peak ? 1 : 0,
      );
    } else {
      const ang = rnd() * TAU;
      const rr = 3.2 + Math.abs(gauss()) * 0.6;
      put(a, i, Math.cos(ang) * rr, Math.sin(ang) * rr, gauss() * 0.2, 0);
    }
  }
  return { positions: a, halfW: 3.1, halfH: 2.4 };
}

/** A double helix with rungs; the top `accentRatio` of its height is accent. */
export function helixFormation(count: number, accentRatio: number, seed = 6): Formation {
  const { rnd, gauss } = draw(seed);
  const a = new Float32Array(count * 4);
  const cut = 1 - Math.min(Math.max(accentRatio, 0), 1);
  for (let i = 0; i < count; i++) {
    const t = rnd();
    const r = rnd();
    if (r < 0.78) {
      const ang = t * TAU * 2.4;
      const strand = r < 0.39 ? 0 : Math.PI;
      const rad = 1.05 + gauss() * 0.04;
      put(
        a,
        i,
        Math.cos(ang + strand) * rad,
        -1.9 + t * 3.8 + gauss() * 0.02,
        Math.sin(ang + strand) * rad,
        t > cut ? 1 : 0,
      );
    } else {
      const tt = Math.round(t * 60) / 60;
      const ang = tt * TAU * 2.4;
      const q = rnd() * 2 - 1;
      put(a, i, Math.cos(ang) * q * 1.05, -1.9 + tt * 3.8, Math.sin(ang) * q * 1.05, tt > cut ? 1 : 0);
    }
  }
  return { positions: a, halfW: 1.35, halfH: 2.1 };
}

/** A three-armed spiral galaxy; a bright accent core sized by `coreRatio`. */
export function galaxyFormation(count: number, coreRatio: number, seed = 7): Formation {
  const { rnd, gauss } = draw(seed);
  const a = new Float32Array(count * 4);
  const core = Math.min(Math.max(coreRatio, 0), 1) * 3;
  for (let i = 0; i < count; i++) {
    if (rnd() < core) {
      put(a, i, gauss() * 0.18, gauss() * 0.1, gauss() * 0.18, 1);
      continue;
    }
    const r = 0.3 + Math.pow(rnd(), 0.7) * 3.4;
    const arm = Math.floor(rnd() * 3) * (TAU / 3);
    const ang = arm + r * 1.15 + (gauss() * 0.22) / (r * 0.4 + 0.3);
    put(a, i, Math.cos(ang) * r, gauss() * 0.06 * (3.6 - r) * 0.4, Math.sin(ang) * r, 0);
  }
  return { positions: a, halfW: 3.7, halfH: 1.9 };
}

/**
 * Builds the formation a scene asks for.
 *
 * @example buildFormation({ kind: "helix", accentRatio: 0.1 }, 20_000, rasterize)
 */
export function buildFormation(spec: FormationSpec, count: number, rasterize: TextRasterizer): Formation {
  switch (spec.kind) {
    case "text":
      return textFormation(count, rasterize(spec.text, spec.italic), spec.width);
    case "network":
      return networkFormation(count, spec);
    case "city":
      return cityFormation(count, spec.months);
    case "clock":
      return clockFormation(count, spec.hours);
    case "helix":
      return helixFormation(count, spec.accentRatio);
    case "galaxy":
      return galaxyFormation(count, spec.coreRatio);
    case "dot":
      return dotFormation(count);
  }
}
