import { describe, expect, it } from "vitest";
import type { Earning } from "@/ipc/payments";
import type { Report } from "@/ipc/reports";
import { buildWrapped, localParts, recapText, shortWeaknessName, type WrappedProfile } from "./wrapped";

function report(id: string, submittedAt: string | null, extra: Partial<Report> = {}): Report {
  return {
    id,
    title: `Report ${id}`,
    vulnerabilityInformation: null,
    state: "triaged",
    createdAt: submittedAt,
    submittedAt,
    triagedAt: null,
    closedAt: null,
    lastActivityAt: null,
    lastReporterActivityAt: null,
    firstProgramActivityAt: null,
    lastProgramActivityAt: null,
    bountyAwardedAt: null,
    disclosedAt: null,
    cveIds: [],
    program: { id: "1", handle: "acme" },
    weakness: null,
    severity: null,
    structuredScope: null,
    activities: [],
    attachments: [],
    bounties: [],
    summaries: [],
    ...extra,
  };
}

function severity(rating: string | null): Report["severity"] {
  return {
    id: "s",
    rating,
    authorType: null,
    score: null,
    attackVector: null,
    attackComplexity: null,
    privilegesRequired: null,
    userInteraction: null,
    scope: null,
    confidentiality: null,
    integrity: null,
    availability: null,
    createdAt: null,
  };
}

function weakness(id: string, name: string, externalId: string | null = null): Report["weakness"] {
  return { id, name, description: null, externalId, createdAt: null };
}

function earning(
  id: string,
  amount: number,
  createdAt: string | null,
  extra: Partial<Earning> = {},
): Earning {
  return {
    id,
    kind: "bounty",
    amount,
    createdAt,
    programHandle: "acme",
    programName: "Acme",
    reportId: null,
    ...extra,
  };
}

const profile: WrappedProfile = {
  username: "bankk",
  reputation: 1200,
  signal: 6.42,
  signalPercentile: 96,
  impact: 21.5,
  impactPercentile: 92,
  rank: 512,
};

const build = (
  reports: Report[],
  earnings: Earning[] = [],
  timeZone = "UTC",
  extra: Partial<Parameters<typeof buildWrapped>[0]> = {},
) => buildWrapped({ reports, earnings, profile: null, year: 2026, timeZone, ...extra });

describe("buildWrapped", () => {
  it("returns a single quiet scene with no data", () => {
    const wrapped = build([]);
    expect(wrapped.reports).toBe(0);
    expect(wrapped.peakMonth).toBeNull();
    expect(wrapped.peakHour).toBeNull();
    expect(wrapped.busiestDay).toBeNull();
    expect(wrapped.longestStreakDays).toBe(0);
    expect(wrapped.availableYears).toEqual([]);
    expect(wrapped.scenes.map((scene) => scene.kind)).toEqual(["quiet"]);
  });

  it("keeps the quiet scene below the minimum report count", () => {
    const wrapped = build([report("1", "2026-03-01T00:00:00Z"), report("2", "2026-03-02T00:00:00Z")]);
    expect(wrapped.scenes).toHaveLength(1);
    expect(wrapped.scenes[0]?.headline).toContain("2 reports");
  });

  it("counts reports, landed, duplicates and severity", () => {
    const wrapped = build([
      report("1", "2026-01-05T10:00:00Z", { state: "resolved", severity: severity("critical") }),
      report("2", "2026-01-06T10:00:00Z", { state: "duplicate", severity: severity("high") }),
      report("3", "2026-02-01T10:00:00Z", { state: "new", severity: severity(null) }),
      report("4", "2026-02-02T10:00:00Z", { state: "informative" }),
      report("5", "2026-02-03T10:00:00Z", { state: "triaged", severity: severity("bogus") }),
      report("6", "2025-12-31T10:00:00Z", { state: "resolved" }),
    ]);
    expect(wrapped.reports).toBe(5);
    expect(wrapped.landed).toBe(2);
    expect(wrapped.duplicates).toBe(1);
    expect(wrapped.bySeverity).toEqual({ none: 0, low: 0, medium: 0, high: 1, critical: 1 });
    expect(wrapped.criticals).toBe(1);
    expect(wrapped.availableYears).toEqual([2026, 2025]);
  });

  it("buckets by local time across the new year", () => {
    const reports = [
      report("1", "2026-12-31T23:30:00Z"),
      report("2", "2027-01-01T03:00:00Z"),
      report("3", "2026-01-01T02:00:00Z"),
    ];
    const utc = build(reports);
    expect(utc.reports).toBe(2);
    expect(utc.months[11]).toBe(1);
    expect(utc.months[0]).toBe(1);

    // New York is UTC-5 in winter: 2027-01-01T03:00Z is still 31 December 2026 there, and
    // 2026-01-01T02:00Z is still 2025.
    const newYork = build(reports, [], "America/New_York");
    expect(newYork.reports).toBe(2);
    expect(newYork.months[11]).toBe(2);
    expect(newYork.hours[18]).toBe(1);
    expect(newYork.hours[22]).toBe(1);

    // Tokyo is UTC+9: the 31 December report lands on 1 January 2027.
    expect(build(reports, [], "Asia/Tokyo").reports).toBe(1);
  });

  it("finds peaks, streaks and the busiest day", () => {
    const wrapped = build([
      report("1", "2026-03-01T02:00:00Z"),
      report("2", "2026-03-02T02:15:00Z"),
      report("3", "2026-03-03T02:30:00Z"),
      report("4", "2026-03-03T14:00:00Z"),
      report("5", "2026-07-10T02:00:00Z"),
    ]);
    expect(wrapped.peakMonth).toBe(2);
    expect(wrapped.peakHour).toBe(2);
    expect(wrapped.longestStreakDays).toBe(3);
    expect(wrapped.busiestDay).toEqual({ date: "2026-03-03", count: 2 });
    const hours = wrapped.scenes.find((scene) => scene.kind === "hours");
    expect(hours?.headline).toBe("Most of it happened after 2 a.m.");
    expect(wrapped.scenes.find((scene) => scene.kind === "months")?.headline).toBe("March was the loudest.");
  });

  it("measures triage and first response, ignoring null timestamps", () => {
    const wrapped = build([
      report("1", "2026-04-01T00:00:00Z", {
        triagedAt: "2026-04-01T06:00:00Z",
        firstProgramActivityAt: "2026-04-01T01:00:00Z",
      }),
      report("2", "2026-04-02T00:00:00Z", {
        triagedAt: "2026-04-02T01:00:00Z",
        firstProgramActivityAt: "2026-04-02T03:00:00Z",
      }),
      report("3", "2026-04-03T00:00:00Z", { triagedAt: null, firstProgramActivityAt: null }),
      report("4", null, { triagedAt: "2026-04-04T00:00:00Z" }),
    ]);
    expect(wrapped.reports).toBe(3);
    expect(wrapped.fastestTriage).toEqual({ ms: 3_600_000, reportId: "2" });
    expect(wrapped.medianFirstResponseMs).toBe(2 * 3_600_000);
  });

  it("ranks weaknesses and skips the scene without any", () => {
    const idor = weakness("60", "Insecure Direct Object Reference (IDOR)", "cwe-639");
    const xss = weakness("61", "Cross-site Scripting (XSS) - Stored", "CWE-79");
    const wrapped = build([
      report("1", "2026-05-01T00:00:00Z", { weakness: idor }),
      report("2", "2026-05-02T00:00:00Z", { weakness: idor }),
      report("3", "2026-05-03T00:00:00Z", { weakness: xss }),
      report("4", "2026-05-04T00:00:00Z", { weakness: null }),
    ]);
    expect(wrapped.weaknesses).toEqual([
      { name: idor?.name, shortName: "IDOR", cwe: "CWE-639", count: 2 },
      { name: xss?.name, shortName: "Cross-site Scripting (XSS) - Stored", cwe: "CWE-79", count: 1 },
    ]);
    const scene = wrapped.scenes.find((s) => s.kind === "weakness");
    expect(scene?.headline).toBe("IDOR was your weapon.");
    expect(scene?.formation).toMatchObject({ kind: "text", text: "CWE-639" });

    const none = build([
      report("1", "2026-05-01T00:00:00Z"),
      report("2", "2026-05-02T00:00:00Z"),
      report("3", "2026-05-03T00:00:00Z"),
    ]);
    expect(none.scenes.map((s) => s.kind)).not.toContain("weakness");
    expect(none.scenes.map((s) => s.kind)).not.toContain("severity");
  });

  it("totals earnings for the year and finds the largest bounty", () => {
    const reports = [1, 2, 3].map((n) => report(String(n), `2026-06-0${n}T00:00:00Z`));
    const wrapped = build(reports, [
      earning("1", 500, "2026-02-01T00:00:00Z"),
      earning("2", 4000, "2026-06-01T00:00:00Z", { programHandle: "globex" }),
      earning("3", 150, "2026-06-15T00:00:00Z", { kind: "retest" }),
      earning("4", 9000, "2025-06-01T00:00:00Z"),
      earning("5", 75, null),
    ]);
    expect(wrapped.paid).toBe(4650);
    expect(wrapped.bountyCount).toBe(2);
    expect(wrapped.largest).toEqual({ amount: 4000, programHandle: "globex" });
    expect(wrapped.paidByMonth[5]).toBe(4150);
    expect(wrapped.paidPrograms).toBe(2);
    const bounties = wrapped.scenes.find((s) => s.kind === "bounties");
    expect(bounties?.kicker).toBe("Biggest single bounty $4,000");
    expect(bounties?.headline).toBe("Paid across 2 programs.");
  });

  it("skips the bounty scene without earnings and the standing scene without a profile", () => {
    const reports = [1, 2, 3].map((n) => report(String(n), `2026-06-0${n}T00:00:00Z`));
    const kinds = build(reports).scenes.map((s) => s.kind);
    expect(kinds).not.toContain("bounties");
    expect(kinds).not.toContain("standing");
    expect(kinds.at(0)).toBe("intro");
    expect(kinds.at(-1)).toBe("recap");

    const withProfile = build(reports, [], "UTC", { profile });
    const standing = withProfile.scenes.find((s) => s.kind === "standing");
    expect(standing?.kicker).toBe("Signal 6.42");
    expect(standing?.headline).toBe("Top 4% of every hacker.");
    expect(withProfile.handle).toBe("bankk");
  });

  it("reads /me percentiles as higher-is-better and avoids faint praise", () => {
    const reports = [1, 2, 3].map((n) => report(String(n), `2026-06-0${n}T00:00:00Z`));
    const standing = (overrides: Partial<WrappedProfile>) =>
      build(reports, [], "UTC", { profile: { ...profile, ...overrides } }).scenes.find(
        (s) => s.kind === "standing",
      );
    expect(standing({ signal: 7, signalPercentile: 95 })?.headline).toBe("Top 5% of every hacker.");
    expect(standing({ signalPercentile: 100 })?.headline).toBe("Top 1% of every hacker.");
    expect(standing({ signalPercentile: 20, impactPercentile: 85 })?.headline).toBe("Top 15% by impact.");
    expect(standing({ signalPercentile: 20, impactPercentile: 10, rank: 7084 })?.headline).toBe(
      "Ranked #7,084.",
    );
    expect(
      standing({ signalPercentile: null, impactPercentile: null, rank: null, reputation: 251 })?.headline,
    ).toBe("251 reputation.");
  });

  it("notes award currencies other than USD, most common first", () => {
    const bounty = (currency: string | null) => ({
      id: "b",
      amount: "100",
      bonusAmount: null,
      awardedAmount: "90",
      awardedBonusAmount: null,
      awardedCurrency: currency,
      createdAt: null,
    });
    const usdOnly = build([report("1", "2026-01-01T00:00:00Z", { bounties: [bounty("usd")] })]);
    expect(usdOnly.currency).toBe("USD");
    expect(usdOnly.awardCurrencies).toEqual([]);

    const mixed = build([
      report("1", "2026-01-01T00:00:00Z", { bounties: [bounty("EUR"), bounty("EUR")] }),
      report("2", "2026-01-02T00:00:00Z", { bounties: [bounty("USD"), bounty(null)] }),
    ]);
    expect(mixed.awardCurrencies).toEqual(["EUR", "USD"]);
  });
});

describe("recapText", () => {
  const reports = [
    report("1", "2026-03-01T00:00:00Z", {
      severity: severity("critical"),
      weakness: weakness("60", "Insecure Direct Object Reference (IDOR)"),
      program: { id: "9", handle: "secret-private-program" },
    }),
    report("2", "2026-03-02T00:00:00Z"),
    report("3", "2026-03-03T00:00:00Z"),
  ];
  const wrapped = buildWrapped({
    reports,
    earnings: [earning("1", 1200, "2026-03-05T00:00:00Z", { programHandle: "secret-private-program" })],
    profile,
    year: 2026,
    timeZone: "UTC",
  });

  it("contains only aggregates by default", () => {
    const text = recapText(wrapped, { includePrograms: false });
    expect(text).toBe(
      "My 2026 on HackerOne: 3 reports, 3 landed, 1 critical, $1,200 paid, top 4% by signal. Weapon of choice: IDOR. Loudest month: March. Longest streak: 3 days. Made with Scopedeck.",
    );
    expect(text).not.toContain("secret-private-program");
    expect(text).not.toContain("acme");
    expect(text).not.toContain("Report 1");
  });

  it("lists programs only when asked", () => {
    expect(recapText(wrapped, { includePrograms: true })).toContain(
      "Most reported: acme, secret-private-program.",
    );
  });

  it("never puts program names or titles in the film copy", () => {
    for (const scene of wrapped.scenes) {
      const copy = `${scene.kicker} ${scene.headline}`;
      expect(copy).not.toContain("secret-private-program");
      expect(copy).not.toContain("Report ");
    }
  });
});

describe("helpers", () => {
  it("shortens weakness names", () => {
    expect(shortWeaknessName("Server-Side Request Forgery (SSRF)")).toBe("SSRF");
    expect(shortWeaknessName("Information Disclosure")).toBe("Information Disclosure");
    expect(shortWeaknessName("Improper Access Control - Generic")).toBe("Improper Access Control");
  });

  it("rejects bad timestamps", () => {
    expect(localParts(null, "UTC")).toBeNull();
    expect(localParts("not a date", "UTC")).toBeNull();
    expect(localParts("2026-06-01T00:00:00Z", "UTC")).toEqual({ year: 2026, month: 6, day: 1, hour: 0 });
  });
});
