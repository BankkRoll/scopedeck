/**
 * CVSS v4.0 base metrics (https://www.first.org/cvss/v4.0/specification-document).
 *
 * Responsibilities:
 * - Describe the eleven base metrics with their values and labels.
 * - Parse and format `CVSS:4.0/` vectors, keeping only the base metrics.
 * - Score a base vector (CVSS-B). Scoring is delegated to the `cvss4` package, a port of the
 *   FIRST reference calculator that matches it on every one of the 104,976 base vectors.
 */
import { calculateBaseScoreV4 } from "cvss4";
import type { CvssMetricValue } from "./cvss";

/** Identifier of a CVSS v4.0 base metric. */
export type Cvss4MetricKey = "AV" | "AC" | "AT" | "PR" | "UI" | "VC" | "VI" | "VA" | "SC" | "SI" | "SA";

/** A fully specified set of v4.0 base metrics, each value its single-letter abbreviation. */
export interface Cvss4Metrics {
  AV: "N" | "A" | "L" | "P";
  AC: "L" | "H";
  AT: "N" | "P";
  PR: "N" | "L" | "H";
  UI: "N" | "P" | "A";
  VC: "H" | "L" | "N";
  VI: "H" | "L" | "N";
  VA: "H" | "L" | "N";
  SC: "H" | "L" | "N";
  SI: "H" | "L" | "N";
  SA: "H" | "L" | "N";
}

/** A v4.0 base metric with its human-readable name and allowed values, in display order. */
export interface Cvss4MetricDefinition<K extends Cvss4MetricKey = Cvss4MetricKey> {
  key: K;
  label: string;
  description: string;
  values: readonly CvssMetricValue<Cvss4Metrics[K]>[];
}

type MetricDefinitions = { [K in Cvss4MetricKey]: Cvss4MetricDefinition<K> };

const impactValues = (subject: string, system: string) =>
  [
    { value: "H", label: "High", description: `Total or serious loss of ${subject} in the ${system}.` },
    { value: "L", label: "Low", description: `Some loss of ${subject} in the ${system}, limited in extent.` },
    { value: "N", label: "None", description: `No loss of ${subject} in the ${system}.` },
  ] as const;

/** Definitions of the eleven base metrics, keyed by abbreviation. */
export const CVSS4_METRICS: MetricDefinitions = {
  AV: {
    key: "AV",
    label: "Attack vector",
    description: "How remote the attacker can be.",
    values: [
      { value: "N", label: "Network", description: "Exploitable remotely, across the internet." },
      { value: "A", label: "Adjacent", description: "Requires a shared network segment or trusted network." },
      { value: "L", label: "Local", description: "Requires local access, or a user to open something." },
      { value: "P", label: "Physical", description: "Requires physically touching the device." },
    ],
  },
  AC: {
    key: "AC",
    label: "Attack complexity",
    description: "Whether the attacker must defeat security measures such as ASLR or a secret.",
    values: [
      { value: "L", label: "Low", description: "No target-specific measures to evade." },
      { value: "H", label: "High", description: "Must evade or circumvent a security measure." },
    ],
  },
  AT: {
    key: "AT",
    label: "Attack requirements",
    description: "Deployment or execution conditions the attack depends on.",
    values: [
      { value: "N", label: "None", description: "Works under any configuration or timing." },
      {
        value: "P",
        label: "Present",
        description: "Depends on conditions such as a race or an on-path position.",
      },
    ],
  },
  PR: {
    key: "PR",
    label: "Privileges required",
    description: "Privileges the attacker needs before exploiting.",
    values: [
      { value: "N", label: "None", description: "Unauthenticated." },
      { value: "L", label: "Low", description: "A basic user account." },
      { value: "H", label: "High", description: "Administrative or otherwise significant privileges." },
    ],
  },
  UI: {
    key: "UI",
    label: "User interaction",
    description: "Whether another user must take part.",
    values: [
      { value: "N", label: "None", description: "No victim action needed." },
      {
        value: "P",
        label: "Passive",
        description: "A victim does something ordinary, such as visiting a page.",
      },
      {
        value: "A",
        label: "Active",
        description: "A victim must act deliberately, such as importing a file.",
      },
    ],
  },
  VC: {
    key: "VC",
    label: "Vulnerable system confidentiality",
    description: "Information disclosure in the vulnerable system.",
    values: impactValues("confidentiality", "vulnerable system"),
  },
  VI: {
    key: "VI",
    label: "Vulnerable system integrity",
    description: "Trustworthiness of data in the vulnerable system.",
    values: impactValues("integrity", "vulnerable system"),
  },
  VA: {
    key: "VA",
    label: "Vulnerable system availability",
    description: "Access to the vulnerable system.",
    values: impactValues("availability", "vulnerable system"),
  },
  SC: {
    key: "SC",
    label: "Subsequent system confidentiality",
    description: "Information disclosure in systems beyond the vulnerable one.",
    values: impactValues("confidentiality", "subsequent systems"),
  },
  SI: {
    key: "SI",
    label: "Subsequent system integrity",
    description: "Trustworthiness of data in systems beyond the vulnerable one.",
    values: impactValues("integrity", "subsequent systems"),
  },
  SA: {
    key: "SA",
    label: "Subsequent system availability",
    description: "Access to systems beyond the vulnerable one.",
    values: impactValues("availability", "subsequent systems"),
  },
};

/** Base metric keys in the order the specification writes them in a vector. */
export const CVSS4_METRIC_ORDER: readonly Cvss4MetricKey[] = [
  "AV",
  "AC",
  "AT",
  "PR",
  "UI",
  "VC",
  "VI",
  "VA",
  "SC",
  "SI",
  "SA",
];

// Threat, environmental and supplemental metrics, with their allowed values. A pasted vector may
// carry them; they are validated and then dropped, because the composer scores the base only.
const NON_BASE_VALUES: Record<string, readonly string[]> = {
  E: ["X", "A", "P", "U"],
  CR: ["X", "H", "M", "L"],
  IR: ["X", "H", "M", "L"],
  AR: ["X", "H", "M", "L"],
  MAV: ["X", "N", "A", "L", "P"],
  MAC: ["X", "L", "H"],
  MAT: ["X", "N", "P"],
  MPR: ["X", "N", "L", "H"],
  MUI: ["X", "N", "P", "A"],
  MVC: ["X", "H", "L", "N"],
  MVI: ["X", "H", "L", "N"],
  MVA: ["X", "H", "L", "N"],
  MSC: ["X", "H", "L", "N"],
  MSI: ["X", "S", "H", "L", "N"],
  MSA: ["X", "S", "H", "L", "N"],
  S: ["X", "N", "P"],
  AU: ["X", "N", "Y"],
  R: ["X", "A", "U", "I"],
  V: ["X", "D", "C"],
  RE: ["X", "L", "M", "H"],
  U: ["X", "Clear", "Green", "Amber", "Red"],
};

function isMetricKey(key: string): key is Cvss4MetricKey {
  return (CVSS4_METRIC_ORDER as readonly string[]).includes(key);
}

/**
 * Parses a `CVSS:4.0/` vector into its base metrics.
 *
 * Every base metric must appear exactly once. Threat, environmental and supplemental metrics are
 * checked and ignored, so a full CVSS-BTE vector yields its base metrics.
 *
 * @returns The base metrics, or `null` when the vector is malformed, incomplete or not v4.0.
 * @example
 * parseVector4("CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N")?.AT; // "N"
 */
export function parseVector4(vector: string): Cvss4Metrics | null {
  const parts = vector.trim().split("/");
  if (parts.shift() !== "CVSS:4.0") return null;

  const found: Partial<Record<Cvss4MetricKey, string>> = {};
  const seen = new Set<string>();
  for (const part of parts) {
    const [key, value, ...rest] = part.split(":");
    if (key === undefined || value === undefined || rest.length > 0 || seen.has(key)) return null;
    seen.add(key);
    if (isMetricKey(key)) {
      if (!CVSS4_METRICS[key].values.some((option) => option.value === value)) return null;
      found[key] = value;
    } else if (!NON_BASE_VALUES[key]?.includes(value)) {
      return null;
    }
  }

  const { AV, AC, AT, PR, UI, VC, VI, VA, SC, SI, SA } = found;
  if (!AV || !AC || !AT || !PR || !UI || !VC || !VI || !VA || !SC || !SI || !SA) return null;
  // Every value was checked against its metric's definition above, so this narrowing is sound.
  return { AV, AC, AT, PR, UI, VC, VI, VA, SC, SI, SA } as Cvss4Metrics;
}

/**
 * Formats base metrics as a `CVSS:4.0/` vector string.
 *
 * @example
 * formatVector4(metrics); // "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N"
 */
export function formatVector4(metrics: Cvss4Metrics): string {
  return ["CVSS:4.0", ...CVSS4_METRIC_ORDER.map((key) => `${key}:${metrics[key]}`)].join("/");
}

/**
 * Computes the CVSS v4.0 base score (CVSS-B) as the FIRST reference calculator does.
 *
 * @returns A score from 0.0 to 10.0 with one decimal place.
 * @example
 * baseScore4(parseVector4("CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N")!); // 9.3
 */
export function baseScore4(metrics: Cvss4Metrics): number {
  return calculateBaseScoreV4(formatVector4(metrics));
}
