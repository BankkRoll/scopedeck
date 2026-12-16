/**
 * The severity calculation methods hackerone.com offers, and how a program's allowed methods and
 * a CVSS vector map onto them.
 *
 * Responsibilities:
 * - List the known methods in HackerOne's order and pick the ones a program allows.
 * - Recognise a vector's CVSS version, normalise it and score it with the matching method.
 * - Carry a vector across methods where the base metrics are shared (CVSS 3.0 and 3.1).
 */
import type { SeverityRating } from "@/ipc/common";
import type { SubmissionRequirements } from "@/ipc/programs";
import {
  baseScore,
  formatVector,
  hackerOneScore30,
  parseVector,
  severityFor,
  type AssetRequirements,
} from "./cvss";
import { baseScore4, formatVector4, parseVector4 } from "./cvss4";

/** A severity calculation method, using HackerOne's own identifiers. */
export type SeverityMethod = "cvss_4_0" | "cvss_3_1" | "cvss_3_0_hackerone" | "manual";

/** A method that scores a CVSS vector. */
export type CvssMethod = Exclude<SeverityMethod, "manual">;

/** Known methods with hackerone.com's labels, in the order its method select lists them. */
export const SEVERITY_METHODS: readonly { value: SeverityMethod; label: string }[] = [
  { value: "cvss_4_0", label: "CVSS 4.0" },
  { value: "cvss_3_1", label: "CVSS 3.1" },
  { value: "cvss_3_0_hackerone", label: "CVSS 3.0 HackerOne" },
  { value: "manual", label: "Manual" },
];

/** Methods offered when the program's requirements are not known yet. */
export const FALLBACK_METHODS: readonly SeverityMethod[] = ["cvss_4_0", "cvss_3_1", "manual"];

/** The vector prefix each CVSS method writes. */
export const METHOD_VERSION: Record<CvssMethod, "4.0" | "3.1" | "3.0"> = {
  cvss_4_0: "4.0",
  cvss_3_1: "3.1",
  cvss_3_0_hackerone: "3.0",
};

/**
 * The methods a program allows, in HackerOne's order. Unknown method names are skipped; when
 * nothing known is left, or the requirements have not been synced, {@link FALLBACK_METHODS}.
 *
 * @example allowedMethods({ severityCalculationMethods: ["manual", "cvss_4_0"], ... }); // ["cvss_4_0", "manual"]
 */
export function allowedMethods(requirements: SubmissionRequirements | null | undefined): SeverityMethod[] {
  const listed = new Set(requirements?.severityCalculationMethods ?? []);
  const known = SEVERITY_METHODS.map((method) => method.value).filter((method) => listed.has(method));
  return known.length > 0 ? known : [...FALLBACK_METHODS];
}

/**
 * The CVSS method a vector belongs to: `CVSS:4.0` to CVSS 4.0, `CVSS:3.0` to HackerOne's CVSS
 * 3.0, and `CVSS:3.1` or a bare v3 metric list to CVSS 3.1. `null` when it parses as none of them.
 *
 * @example vectorMethod("CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N"); // "cvss_4_0"
 */
export function vectorMethod(vector: string): CvssMethod | null {
  const trimmed = vector.trim();
  if (trimmed.startsWith("CVSS:4.0/")) return parseVector4(trimmed) ? "cvss_4_0" : null;
  if (!parseVector(trimmed)) return null;
  return trimmed.startsWith("CVSS:3.0/") ? "cvss_3_0_hackerone" : "cvss_3_1";
}

/**
 * Rewrites a vector in its method's canonical form: base metrics only, in specification order,
 * with its version prefix.
 *
 * @example normaliseVector("AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H"); // "CVSS:3.1/AV:N/..."
 */
export function normaliseVector(vector: string): string | null {
  const method = vectorMethod(vector);
  if (method === "cvss_4_0") {
    const metrics = parseVector4(vector);
    return metrics ? formatVector4(metrics) : null;
  }
  const metrics = method ? parseVector(vector) : null;
  return method && metrics ? formatVector(metrics, method === "cvss_3_0_hackerone" ? "3.0" : "3.1") : null;
}

/**
 * Re-expresses a vector for another method. CVSS 3.0 and 3.1 share their base metrics, so a
 * vector moves between them unchanged apart from the prefix; v3 and v4 metrics differ, so there
 * is no faithful conversion and the result is `null`.
 *
 * @example convertVector("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H", "cvss_3_0_hackerone"); // "CVSS:3.0/..."
 */
export function convertVector(vector: string, to: CvssMethod): string | null {
  const from = vectorMethod(vector);
  if (!from) return null;
  if (from === to) return normaliseVector(vector);
  if (from === "cvss_4_0" || to === "cvss_4_0") return null;
  const metrics = parseVector(vector);
  return metrics ? formatVector(metrics, METHOD_VERSION[to] === "3.0" ? "3.0" : "3.1") : null;
}

/** A vector scored with its method. */
export interface ScoredVector {
  method: CvssMethod;
  /** The vector in canonical form. */
  vector: string;
  score: number;
  rating: SeverityRating;
}

/**
 * Scores a vector with the method its prefix names. HackerOne's CVSS 3.0 applies the selected
 * asset's CIA requirements; CVSS 3.1 and 4.0 use the base score.
 *
 * @param asset - The selected asset's requirements, or `null` without an asset.
 * @example scoreVector("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H", null)?.score; // 9.8
 */
export function scoreVector(vector: string, asset: AssetRequirements | null): ScoredVector | null {
  const method = vectorMethod(vector);
  const canonical = normaliseVector(vector);
  if (!method || !canonical) return null;
  let score: number;
  if (method === "cvss_4_0") {
    const metrics = parseVector4(canonical);
    if (!metrics) return null;
    score = baseScore4(metrics);
  } else {
    const metrics = parseVector(canonical);
    if (!metrics) return null;
    score = method === "cvss_3_0_hackerone" ? hackerOneScore30(metrics, asset) : baseScore(metrics);
  }
  return { method, vector: canonical, score, rating: severityFor(score) };
}

/**
 * The method to show for a draft before the hacker picks one: the method of the vector in the
 * description when the program allows it, otherwise Manual for a draft rated without a vector,
 * otherwise the first allowed method.
 *
 * @example initialMethod({ vector: null, rated: false, allowed: ["cvss_4_0", "manual"] }); // "cvss_4_0"
 */
export function initialMethod(input: {
  vector: string | null;
  rated: boolean;
  allowed: readonly SeverityMethod[];
}): SeverityMethod {
  const fromVector = input.vector ? vectorMethod(input.vector) : null;
  if (fromVector && input.allowed.includes(fromVector)) return fromVector;
  if (!input.vector && input.rated && input.allowed.includes("manual")) return "manual";
  return input.allowed[0] ?? "manual";
}
