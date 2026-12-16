/**
 * Synthetic reports, earnings and a profile for one plausible 2026, used to drive the Wrapped film.
 *
 * Nothing here comes from a real account: program handles are invented, and the generator is
 * seeded so every visitor and every build sees the same year.
 */
import type { WrappedInput, WrappedProfile } from "@/domain/wrapped";
import type { Earning } from "@/ipc/payments";
import type { Report } from "@/ipc/reports";

/** The year the sample film covers. */
export const SAMPLE_YEAR = 2026;

/** The made-up handle shown on the intro and recap scenes. */
export const SAMPLE_HANDLE = "nightshift";

const PROGRAMS = ["northwind", "acme-cloud", "parcelpost", "ledgerly", "tinyfleet", "orbitmail", "quillpay"];

const WEAKNESSES = [
  { id: "w-idor", name: "Insecure Direct Object Reference (IDOR)", externalId: "cwe-639", weight: 9 },
  { id: "w-xss", name: "Cross-site Scripting (XSS) - Stored", externalId: "cwe-79", weight: 6 },
  { id: "w-ssrf", name: "Server-Side Request Forgery (SSRF)", externalId: "cwe-918", weight: 4 },
  { id: "w-authz", name: "Improper Authorization", externalId: "cwe-285", weight: 4 },
  { id: "w-info", name: "Information Disclosure", externalId: "cwe-200", weight: 3 },
  { id: "w-csrf", name: "Cross-Site Request Forgery (CSRF)", externalId: "cwe-352", weight: 2 },
] as const;

const SEVERITIES = [
  { rating: "low", score: 3.1, weight: 6 },
  { rating: "medium", score: 5.4, weight: 12 },
  { rating: "high", score: 7.6, weight: 9 },
  { rating: "critical", score: 9.3, weight: 3 },
] as const;

const STATES = [
  { state: "resolved", weight: 16 },
  { state: "triaged", weight: 7 },
  { state: "duplicate", weight: 6 },
  { state: "informative", weight: 3 },
  { state: "not-applicable", weight: 2 },
  { state: "new", weight: 2 },
] as const;

const BOUNTY_BY_RATING: Record<string, number> = { low: 150, medium: 750, high: 2500, critical: 7500 };

/** Relative weight of each month; the year peaks in late spring and again in October. */
const MONTH_WEIGHTS = [2, 3, 4, 5, 7, 4, 3, 2, 4, 6, 3, 2];

/** Relative weight of each local hour; most work happens late at night. */
const HOUR_WEIGHTS = [6, 7, 5, 3, 1, 0, 0, 0, 0, 1, 2, 2, 2, 3, 3, 2, 2, 2, 3, 4, 5, 6, 7, 8];

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWeighted<T>(
  rnd: () => number,
  items: readonly T[],
  weight: (item: T, index: number) => number,
): T {
  const total = items.reduce((sum, item, index) => sum + weight(item, index), 0);
  let roll = rnd() * total;
  for (const [index, item] of items.entries()) {
    roll -= weight(item, index);
    if (roll <= 0) return item;
  }
  const last = items.at(-1);
  if (last === undefined) throw new Error("pickWeighted needs at least one item");
  return last;
}

const HOUR_MS = 3_600_000;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function sampleReport(index: number, rnd: () => number): Report {
  const monthIndex = pickWeighted(
    rnd,
    MONTH_WEIGHTS.map((_, i) => i),
    (i) => MONTH_WEIGHTS[i] ?? 0,
  );
  const hour = pickWeighted(
    rnd,
    HOUR_WEIGHTS.map((_, i) => i),
    (i) => HOUR_WEIGHTS[i] ?? 0,
  );
  const day = 1 + Math.floor(rnd() * 28);
  const submitted = Date.UTC(SAMPLE_YEAR, monthIndex, day, hour, Math.floor(rnd() * 60));
  const weakness = pickWeighted(rnd, WEAKNESSES, (w) => w.weight);
  const severity = pickWeighted(rnd, SEVERITIES, (s) => s.weight);
  const { state } = pickWeighted(rnd, STATES, (s) => s.weight);
  const program = PROGRAMS[Math.floor(rnd() * PROGRAMS.length)] ?? "northwind";
  const decided = state !== "new";
  const firstResponse = decided ? submitted + (2 + rnd() * 70) * HOUR_MS : null;
  const triaged =
    state === "resolved" || state === "triaged" ? (firstResponse ?? submitted) + rnd() * 30 * HOUR_MS : null;
  const resolved =
    state === "resolved" && triaged !== null ? triaged + (5 + rnd() * 40) * 24 * HOUR_MS : null;
  const id = String(2_900_000 + index * 137);

  return {
    id,
    title: `Sample report ${index + 1}`,
    vulnerabilityInformation: null,
    state,
    createdAt: iso(submitted),
    submittedAt: iso(submitted),
    triagedAt: triaged === null ? null : iso(triaged),
    closedAt: resolved === null ? null : iso(resolved),
    lastActivityAt: iso(resolved ?? triaged ?? submitted),
    lastReporterActivityAt: iso(submitted),
    firstProgramActivityAt: firstResponse === null ? null : iso(firstResponse),
    lastProgramActivityAt: firstResponse === null ? null : iso(resolved ?? triaged ?? firstResponse),
    bountyAwardedAt: resolved === null ? null : iso(resolved),
    disclosedAt: null,
    cveIds: [],
    program: { id: `p-${program}`, handle: program },
    weakness: {
      id: weakness.id,
      name: weakness.name,
      description: null,
      externalId: weakness.externalId,
      createdAt: null,
    },
    severity: {
      id: `s-${id}`,
      rating: severity.rating,
      authorType: "User",
      score: severity.score,
      attackVector: null,
      attackComplexity: null,
      privilegesRequired: null,
      userInteraction: null,
      scope: null,
      confidentiality: null,
      integrity: null,
      availability: null,
      createdAt: iso(submitted),
    },
    structuredScope: null,
    activities: [],
    attachments: [],
    bounties: [],
    summaries: [],
  };
}

function sampleEarnings(reports: readonly Report[], rnd: () => number): Earning[] {
  const earnings: Earning[] = [];
  for (const report of reports) {
    if (report.state !== "resolved" || !report.bountyAwardedAt) continue;
    const base = BOUNTY_BY_RATING[report.severity?.rating ?? ""] ?? 0;
    // Round to the nearest 50 so amounts look like real awards rather than random floats.
    const amount = Math.round((base * (0.7 + rnd() * 0.8)) / 50) * 50;
    earnings.push({
      id: `e-${report.id}`,
      kind: "bounty",
      amount,
      createdAt: report.bountyAwardedAt,
      programHandle: report.program?.handle ?? null,
      programName: null,
      reportId: report.id,
    });
    if (rnd() < 0.2) {
      earnings.push({
        id: `r-${report.id}`,
        kind: "retest",
        amount: 50,
        createdAt: report.bountyAwardedAt,
        programHandle: report.program?.handle ?? null,
        programName: null,
        reportId: report.id,
      });
    }
  }
  return earnings;
}

const PROFILE: WrappedProfile = {
  username: SAMPLE_HANDLE,
  reputation: 2_184,
  signal: 5.82,
  signalPercentile: 94,
  impact: 21.4,
  impactPercentile: 90,
  rank: 312,
};

/**
 * Builds the input for `buildWrapped` from a seeded, made-up year of bug bounty work.
 *
 * @param seed Changes the generated year; the default is what the site ships.
 * @returns Reports, earnings and a profile for {@link SAMPLE_YEAR}, bucketed in UTC.
 * @example
 * const wrapped = buildWrapped(sampleWrappedInput());
 */
export function sampleWrappedInput(seed = 2026): WrappedInput {
  const rnd = mulberry32(seed);
  const reports = Array.from({ length: 41 }, (_, index) => sampleReport(index, rnd));
  return {
    reports,
    earnings: sampleEarnings(reports, rnd),
    profile: PROFILE,
    handle: SAMPLE_HANDLE,
    year: SAMPLE_YEAR,
    timeZone: "UTC",
  };
}
