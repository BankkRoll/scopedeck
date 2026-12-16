/**
 * Scopedeck Wrapped: turns cached reports, earnings and the profile into one year's statistics
 * and the ordered scene list the film plays.
 *
 * - Every date is bucketed in the viewer's time zone, so a 23:30 submit on 31 December counts
 *   for the year the hacker lived it in, not the UTC year.
 * - Scenes without data are left out instead of showing zeros.
 * - Copy that can leave the app (the recap text, burned-in captions) is share-safe by default:
 *   aggregates only, never program names, report titles or ids.
 */
import type { Earning } from "@/ipc/payments";
import type { Report } from "@/ipc/reports";

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

/** The profile fields Wrapped uses; every one is optional because tokens differ in what they see. */
export interface WrappedProfile {
  username: string | null;
  reputation: number | null;
  signal: number | null;
  /** Percentile rank, 0–100, as `/me` returns it: 95 means better than 95% of hackers. */
  signalPercentile: number | null;
  impact: number | null;
  /** Percentile rank, 0–100, higher is better. */
  impactPercentile: number | null;
  rank: number | null;
}

/** Input to {@link buildWrapped}. */
export interface WrappedInput {
  reports: readonly Report[];
  earnings: readonly Earning[];
  profile: WrappedProfile | null;
  /** Shown on the intro and recap; falls back to the profile username. */
  handle?: string | null;
  year: number;
  /** IANA zone, such as `Europe/Berlin`. */
  timeZone: string;
}

export type SeverityRatingKey = "none" | "low" | "medium" | "high" | "critical";

/** A point-cloud shape the film morphs into; the engine turns this into particle positions. */
export type FormationSpec =
  | { kind: "text"; text: string; width: number; italic: boolean }
  | { kind: "network"; nodes: number; landed: number; highlighted: number }
  | { kind: "city"; months: readonly number[] }
  | { kind: "clock"; hours: readonly number[] }
  | { kind: "helix"; accentRatio: number }
  | { kind: "galaxy"; coreRatio: number }
  | { kind: "dot" };

export type SceneKind =
  | "intro"
  | "reports"
  | "months"
  | "hours"
  | "severity"
  | "weakness"
  | "bounties"
  | "standing"
  | "recap"
  | "quiet";

/** One beat of the film. */
export interface WrappedScene {
  kind: SceneKind;
  name: string;
  kicker: string;
  headline: string;
  formation: FormationSpec;
  palette: { background: string; ink: string; accent: string };
  /** Resting pitch of the formation, radians. */
  tilt: number;
  /** Turntable speed in radians per second, or a slow side-to-side sway. */
  spin: number | "sway";
}

/** A labelled figure for the recap row. */
export interface WrappedStat {
  value: string;
  label: string;
}

export interface Wrapped {
  year: number;
  handle: string | null;
  reports: number;
  landed: number;
  duplicates: number;
  bySeverity: Record<SeverityRatingKey, number>;
  criticals: number;
  weaknesses: { name: string; shortName: string; cwe: string | null; count: number }[];
  programs: number;
  /** Private by default: only surfaced in exports when the user opts in each time. */
  topPrograms: { handle: string; count: number }[];
  months: number[];
  hours: number[];
  /** 0-based month, or `null` without reports. */
  peakMonth: number | null;
  peakHour: number | null;
  longestStreakDays: number;
  busiestDay: { date: string; count: number } | null;
  fastestTriage: { ms: number; reportId: string } | null;
  medianFirstResponseMs: number | null;
  paid: number;
  largest: { amount: number; programHandle: string | null } | null;
  paidByMonth: number[];
  bountyCount: number;
  /** Distinct programs with an earning this year. */
  paidPrograms: number;
  /** Earnings arrive in USD. */
  currency: "USD";
  /** Currencies bounties were awarded in, most common first, when any differ from USD. */
  awardCurrencies: string[];
  profile: WrappedProfile | null;
  availableYears: number[];
  stats: WrappedStat[];
  scenes: WrappedScene[];
}

// -----------------------------------------------------------------------------
// Time zone bucketing
// -----------------------------------------------------------------------------

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      hourCycle: "h23",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Calendar parts of an ISO timestamp in `timeZone`, or `null` for a missing or bad value. */
export function localParts(iso: string | null | undefined, timeZone: string): LocalParts | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
  for (const part of formatterFor(timeZone).formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  const { year, month, day, hour } = parts;
  if (year === undefined || month === undefined || day === undefined || hour === undefined) return null;
  return { year, month, day, hour: hour % 24 };
}

const dayKey = (p: LocalParts) =>
  `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;

// -----------------------------------------------------------------------------
// Aggregation helpers
// -----------------------------------------------------------------------------

const REJECTED = new Set(["duplicate", "informative", "not-applicable", "spam"]);
// NOTE: A report still waiting on its first look has not "landed" yet, even though it is not rejected.
const UNDECIDED = new Set(["new", "pending-program-review", "needs-more-info", "pre-submission"]);
const RATINGS: SeverityRatingKey[] = ["none", "low", "medium", "high", "critical"];

function isRating(value: string | null | undefined): value is SeverityRatingKey {
  return RATINGS.includes(value as SeverityRatingKey);
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function argmax(values: readonly number[]): number | null {
  let best: number | null = null;
  values.forEach((value, index) => {
    if (value > 0 && (best === null || value > (values[best] ?? 0))) best = index;
  });
  return best;
}

function elapsed(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

function longestStreak(days: Iterable<string>): number {
  const ordinals = [...new Set(days)]
    .map((key) => {
      const [y, m, d] = key.split("-").map(Number);
      return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1) / 86_400_000;
    })
    .sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  ordinals.forEach((ordinal, index) => {
    run = index > 0 && ordinal - (ordinals[index - 1] ?? 0) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
  });
  return best;
}

/** "Insecure Direct Object Reference (IDOR)" → "IDOR"; names without an acronym stay whole. */
export function shortWeaknessName(name: string): string {
  const acronym = /\(([^()]{2,12})\)\s*$/.exec(name)?.[1];
  return acronym ?? name.replace(/\s*-\s*Generic$/i, "");
}

function normalizeCwe(externalId: string | null): string | null {
  const match = externalId ? /cwe-?(\d+)/i.exec(externalId) : null;
  return match?.[1] ? `CWE-${match[1]}` : null;
}

// -----------------------------------------------------------------------------
// Copy formatting
// -----------------------------------------------------------------------------

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** Whole-dollar USD, such as `$12,450`. */
export function formatMoney(amount: number): string {
  return usd.format(Math.round(amount));
}

function hourLabel(hour: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12} ${hour < 12 ? "a.m." : "p.m."}`;
}

/** The top share a percentile puts the hacker in, or `null` when it would not read as praise. */
function topShare(percentile: number | null): number | null {
  if (percentile === null || !Number.isFinite(percentile)) return null;
  const share = 100 - percentile;
  if (share > 50) return null;
  return Math.max(share, 1);
}

function topLabel(share: number): string {
  return `${Math.round(share)}%`;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

// -----------------------------------------------------------------------------
// Scenes
// -----------------------------------------------------------------------------

/** Minimum submissions in a year before the full film plays. */
export const MIN_REPORTS_FOR_FILM = 3;

const INK_LIGHT = "#F4EFE6";
const INK_DARK = "#14110F";

function scenesFor(w: Omit<Wrapped, "scenes" | "stats" | "availableYears">): WrappedScene[] {
  const at = w.handle ? `@${w.handle}` : null;
  if (w.reports < MIN_REPORTS_FOR_FILM) {
    return [
      {
        kind: "quiet",
        name: "Quiet year",
        kicker: `${w.year} on HackerOne`,
        headline:
          w.reports === 0
            ? "Nothing filed this year. The next one starts whenever you do."
            : `${plural(w.reports, "report")} this year. Not enough for a film, yet.`,
        formation: { kind: "text", text: String(w.year), width: 4.6, italic: true },
        palette: { background: INK_DARK, ink: INK_LIGHT, accent: "#E5401F" },
        tilt: 0,
        spin: 0,
      },
    ];
  }

  const scenes: WrappedScene[] = [
    {
      kind: "intro",
      name: "Intro",
      kicker: "This was your year on HackerOne.",
      headline: at ?? String(w.year),
      formation: { kind: "text", text: at ?? String(w.year), width: 5.4, italic: true },
      palette: { background: "#2337C6", ink: INK_LIGHT, accent: "#FF5A36" },
      tilt: 0,
      spin: 0,
    },
    {
      kind: "reports",
      name: "Reports",
      kicker: "Reports filed",
      headline: `${w.reports} sent. ${w.landed} landed.`,
      formation: {
        kind: "network",
        nodes: w.reports,
        landed: w.landed,
        highlighted: w.criticals || w.bySeverity.high,
      },
      palette: { background: "#E5401F", ink: "#FFF3E8", accent: INK_DARK },
      tilt: 0.25,
      spin: 0.12,
    },
  ];

  if (w.peakMonth !== null) {
    scenes.push({
      kind: "months",
      name: "Months",
      kicker: "Twelve months, one tower each",
      headline: `${MONTH_NAMES[w.peakMonth] ?? ""} was the loudest.`,
      formation: { kind: "city", months: w.months },
      palette: { background: INK_DARK, ink: "#EDE6DA", accent: "#E5401F" },
      tilt: 0.22,
      spin: "sway",
    });
  }

  if (w.peakHour !== null) {
    const night = w.peakHour < 5;
    scenes.push({
      kind: "hours",
      name: "Hours",
      kicker: "Submissions by hour of day",
      headline: night
        ? `Most of it happened after ${hourLabel(w.peakHour)}`
        : `${hourLabel(w.peakHour)} was your hour.`,
      formation: { kind: "clock", hours: w.hours },
      palette: { background: "#0E3B43", ink: "#EAF4F2", accent: "#FFB000" },
      tilt: 0.55,
      spin: 0.05,
    });
  }

  const rated = RATINGS.reduce((sum, rating) => sum + w.bySeverity[rating], 0);
  if (rated > 0) {
    const top = w.criticals > 0 ? "critical" : w.bySeverity.high > 0 ? "high" : null;
    const count = top ? w.bySeverity[top] : 0;
    scenes.push({
      kind: "severity",
      name: "Severity",
      kicker: "Sorted by severity",
      headline: top
        ? `${count} of them ${count === 1 ? "was" : "were"} ${top}.`
        : "Steady, careful, medium and below.",
      formation: { kind: "helix", accentRatio: count / rated },
      palette: { background: "#EDE6DA", ink: INK_DARK, accent: "#E5401F" },
      tilt: 0.08,
      spin: 0.3,
    });
  }

  const weakness = w.weaknesses[0];
  if (weakness) {
    const label = weakness.cwe ?? weakness.shortName;
    scenes.push({
      kind: "weakness",
      name: "Weakness",
      kicker: "Most reported weakness",
      headline: `${weakness.shortName} was your weapon.`,
      formation: {
        kind: "text",
        text: label.length > 14 ? label.slice(0, 14) : label,
        width: 5.6,
        italic: false,
      },
      palette: { background: "#2337C6", ink: INK_LIGHT, accent: "#FFD23F" },
      tilt: 0,
      spin: 0,
    });
  }

  if (w.paid > 0) {
    scenes.push({
      kind: "bounties",
      name: "Bounties",
      kicker: w.largest ? `Biggest single bounty ${formatMoney(w.largest.amount)}` : "Paid out",
      headline:
        w.paidPrograms > 1
          ? `Paid across ${w.paidPrograms} programs.`
          : `${plural(w.bountyCount, "bounty", "bounties")} landed.`,
      formation: { kind: "text", text: formatMoney(w.paid), width: 5.6, italic: false },
      palette: { background: "#F2B705", ink: INK_DARK, accent: "#2337C6" },
      tilt: 0,
      spin: 0,
    });
  }

  const standing = standingCopy(w.profile);
  if (standing) {
    scenes.push({
      kind: "standing",
      name: "Standing",
      kicker: standing.kicker,
      headline: standing.headline,
      formation: { kind: "galaxy", coreRatio: standing.core },
      palette: { background: "#3A0F2E", ink: INK_LIGHT, accent: "#F2B705" },
      tilt: 1.02,
      spin: 0.08,
    });
  }

  scenes.push({
    kind: "recap",
    name: "Recap",
    kicker: at ? `That is a wrap, ${at}.` : "That is a wrap.",
    headline: `See you in ${w.year + 1}.`,
    formation: { kind: "text", text: String(w.year), width: 4.6, italic: true },
    palette: { background: INK_DARK, ink: INK_LIGHT, accent: "#E5401F" },
    tilt: 0,
    spin: 0,
  });
  return scenes;
}

function standingCopy(
  profile: WrappedProfile | null,
): { kicker: string; headline: string; core: number } | null {
  if (!profile) return null;
  const kicker =
    profile.signal !== null
      ? `Signal ${profile.signal.toFixed(2)}`
      : profile.reputation !== null
        ? `Reputation ${profile.reputation.toLocaleString("en-US")}`
        : null;
  const signalTop = topShare(profile.signalPercentile);
  if (signalTop !== null) {
    return {
      kicker: kicker ?? "Signal",
      headline: `Top ${topLabel(signalTop)} of every hacker.`,
      core: Math.min(Math.max(signalTop / 100, 0.01), 0.3),
    };
  }
  const impactTop = topShare(profile.impactPercentile);
  if (impactTop !== null) {
    return {
      kicker: profile.impact !== null ? `Impact ${profile.impact.toFixed(2)}` : (kicker ?? "Impact"),
      headline: `Top ${topLabel(impactTop)} by impact.`,
      core: Math.min(Math.max(impactTop / 100, 0.01), 0.3),
    };
  }
  if (profile.rank !== null) {
    return {
      kicker: kicker ?? "Rank",
      headline: `Ranked #${profile.rank.toLocaleString("en-US")}.`,
      core: 0.05,
    };
  }
  if (profile.reputation !== null) {
    return {
      kicker: "Reputation",
      headline: `${profile.reputation.toLocaleString("en-US")} reputation.`,
      core: 0.05,
    };
  }
  return null;
}

function statsFor(w: Omit<Wrapped, "scenes" | "stats" | "availableYears">): WrappedStat[] {
  const stats: WrappedStat[] = [
    { value: String(w.reports), label: "reports filed" },
    { value: String(w.landed), label: "landed" },
  ];
  if (w.paid > 0) stats.push({ value: formatMoney(w.paid), label: "paid out" });
  const signalTop = topShare(w.profile?.signalPercentile ?? null);
  if (signalTop !== null) {
    stats.push({ value: `Top ${topLabel(signalTop)}`, label: "by signal" });
  } else if (w.criticals > 0) {
    stats.push({ value: String(w.criticals), label: "critical" });
  } else if (w.longestStreakDays > 1) {
    stats.push({ value: `${w.longestStreakDays} days`, label: "longest streak" });
  }
  return stats.slice(0, 4);
}

// -----------------------------------------------------------------------------
// Public API
// -----------------------------------------------------------------------------

/**
 * Every year with a submission or an earning, newest first, bucketed in `timeZone`.
 */
export function wrappedYears(
  reports: readonly Report[],
  earnings: readonly Earning[],
  timeZone: string,
): number[] {
  const years = new Set<number>();
  for (const report of reports) {
    const year = localParts(report.submittedAt, timeZone)?.year;
    if (year) years.add(year);
  }
  for (const earning of earnings) {
    const year = localParts(earning.createdAt, timeZone)?.year;
    if (year) years.add(year);
  }
  return [...years].sort((a, b) => b - a);
}

/**
 * Computes one year of Wrapped from cached data.
 *
 * @example
 * const wrapped = buildWrapped({ reports, earnings, profile: null, year: 2026, timeZone: "UTC" });
 * wrapped.scenes.map((scene) => scene.kind); // ["intro", "reports", "months", ...]
 */
export function buildWrapped(input: WrappedInput): Wrapped {
  const { year, timeZone } = input;
  const bySeverity: Record<SeverityRatingKey, number> = { none: 0, low: 0, medium: 0, high: 0, critical: 0 };
  const months = new Array<number>(12).fill(0);
  const hours = new Array<number>(24).fill(0);
  const perDay = new Map<string, number>();
  const weaknesses = new Map<string, { name: string; cwe: string | null; count: number }>();
  const programs = new Map<string, number>();
  const firstResponses: number[] = [];
  const awardCurrencies = new Map<string, number>();
  let fastestTriage: Wrapped["fastestTriage"] = null;
  let reports = 0;
  let landed = 0;
  let duplicates = 0;

  for (const report of input.reports) {
    const at = localParts(report.submittedAt, timeZone);
    if (at?.year !== year) continue;
    reports += 1;
    const state = report.state ?? "";
    if (state === "duplicate") duplicates += 1;
    if (state && !REJECTED.has(state) && !UNDECIDED.has(state)) landed += 1;
    const rating = report.severity?.rating;
    if (isRating(rating)) bySeverity[rating] += 1;
    months[at.month - 1] = (months[at.month - 1] ?? 0) + 1;
    hours[at.hour] = (hours[at.hour] ?? 0) + 1;
    const day = dayKey(at);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
    if (report.weakness) {
      const entry = weaknesses.get(report.weakness.id) ?? {
        name: report.weakness.name,
        cwe: normalizeCwe(report.weakness.externalId),
        count: 0,
      };
      entry.count += 1;
      weaknesses.set(report.weakness.id, entry);
    }
    if (report.program) programs.set(report.program.handle, (programs.get(report.program.handle) ?? 0) + 1);
    const triage = elapsed(report.submittedAt, report.triagedAt);
    if (triage !== null && (!fastestTriage || triage < fastestTriage.ms)) {
      fastestTriage = { ms: triage, reportId: report.id };
    }
    const response = elapsed(report.submittedAt, report.firstProgramActivityAt);
    if (response !== null) firstResponses.push(response);
    for (const bounty of report.bounties) {
      const currency = bounty.awardedCurrency?.toUpperCase();
      if (currency) awardCurrencies.set(currency, (awardCurrencies.get(currency) ?? 0) + 1);
    }
  }

  const paidByMonth = new Array<number>(12).fill(0);
  const paidPrograms = new Set<string>();
  let paid = 0;
  let bountyCount = 0;
  let largest: Wrapped["largest"] = null;
  for (const earning of input.earnings) {
    const at = localParts(earning.createdAt, timeZone);
    if (at?.year !== year || !Number.isFinite(earning.amount)) continue;
    paid += earning.amount;
    paidByMonth[at.month - 1] = (paidByMonth[at.month - 1] ?? 0) + earning.amount;
    if (earning.programHandle) paidPrograms.add(earning.programHandle);
    if (earning.kind === "bounty") {
      bountyCount += 1;
      if (!largest || earning.amount > largest.amount) {
        largest = { amount: earning.amount, programHandle: earning.programHandle };
      }
    }
  }

  let busiestDay: Wrapped["busiestDay"] = null;
  for (const [date, count] of perDay) {
    if (!busiestDay || count > busiestDay.count || (count === busiestDay.count && date < busiestDay.date)) {
      busiestDay = { date, count };
    }
  }

  const currencies = [...awardCurrencies.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const base = {
    year,
    handle: input.handle ?? input.profile?.username ?? null,
    reports,
    landed,
    duplicates,
    bySeverity,
    criticals: bySeverity.critical,
    weaknesses: [...weaknesses.values()]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 3)
      .map((entry) => ({ ...entry, shortName: shortWeaknessName(entry.name) })),
    programs: new Set([...programs.keys(), ...paidPrograms]).size,
    topPrograms: [...programs.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([handle, count]) => ({ handle, count })),
    months,
    hours,
    peakMonth: argmax(months),
    peakHour: argmax(hours),
    longestStreakDays: longestStreak(perDay.keys()),
    busiestDay,
    fastestTriage,
    medianFirstResponseMs: median(firstResponses),
    paid,
    largest,
    paidByMonth,
    bountyCount,
    paidPrograms: paidPrograms.size,
    currency: "USD" as const,
    awardCurrencies:
      currencies.length === 1 && currencies[0]?.[0] === "USD" ? [] : currencies.map(([code]) => code),
    profile: input.profile,
  };

  return {
    ...base,
    availableYears: wrappedYears(input.reports, input.earnings, timeZone),
    stats: statsFor(base),
    scenes: scenesFor(base),
  };
}

/** What a shared recap may contain. */
export interface RecapOptions {
  /** Off by default; never persisted. Program names can disclose private programs. */
  includePrograms: boolean;
}

/**
 * A plain-text summary for the clipboard. Aggregates only unless `includePrograms` is set.
 *
 * @example recapText(wrapped, { includePrograms: false })
 * // "My 2026 on HackerOne: 47 reports, 31 landed, 4 critical, $12,450 paid. ..."
 */
export function recapText(wrapped: Wrapped, { includePrograms }: RecapOptions): string {
  const parts = [plural(wrapped.reports, "report"), `${wrapped.landed} landed`];
  if (wrapped.criticals) parts.push(`${wrapped.criticals} critical`);
  if (wrapped.paid > 0) parts.push(`${formatMoney(wrapped.paid)} paid`);
  const signalTop = topShare(wrapped.profile?.signalPercentile ?? null);
  if (signalTop !== null) parts.push(`top ${topLabel(signalTop)} by signal`);
  let text = `My ${wrapped.year} on HackerOne: ${parts.join(", ")}.`;
  const weakness = wrapped.weaknesses[0];
  if (weakness) text += ` Weapon of choice: ${weakness.shortName}.`;
  if (wrapped.peakMonth !== null) text += ` Loudest month: ${MONTH_NAMES[wrapped.peakMonth] ?? ""}.`;
  if (wrapped.longestStreakDays > 1) text += ` Longest streak: ${wrapped.longestStreakDays} days.`;
  if (includePrograms && wrapped.topPrograms.length) {
    text += ` Most reported: ${wrapped.topPrograms.map((program) => program.handle).join(", ")}.`;
  }
  return `${text} Made with Scopedeck.`;
}
