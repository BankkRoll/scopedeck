import { describe, expect, it } from "vitest";
import type { PolicyVersion } from "@/ipc/program-extras";
import { comparePolicyVersions, daysAgo, isQuiet, recentPolicyChangeDays } from "./policy-history";

function version(id: string, extra: Partial<PolicyVersion> = {}): PolicyVersion {
  return {
    id,
    createdAt: "2026-01-01T00:00:00Z",
    policy: "# Policy",
    introduction: null,
    disclosureDeclaration: null,
    hasOpenScope: false,
    paysWithinOneMonth: true,
    protectedByGoldStandardSafeHarbor: true,
    protectedByAiSafeHarbor: null,
    scopeExclusions: [{ category: "Clickjacking", details: "No sensitive actions" }],
    platformStandardsExclusions: [],
    exemplaryStandardsExclusions: [],
    ...extra,
  };
}

describe("comparePolicyVersions", () => {
  it("reports flipped flags and exclusion changes", () => {
    const previous = version("1");
    const current = version("2", {
      hasOpenScope: true,
      protectedByAiSafeHarbor: true,
      scopeExclusions: [{ category: "Rate limiting", details: null }],
      platformStandardsExclusions: [{ standard: "VULNERABLE_NETWORK_CONNECTION", justification: null }],
    });
    const changes = comparePolicyVersions(current, previous);
    expect(changes.flags).toEqual([
      { label: "AI safe harbor", before: null, after: true },
      { label: "Open scope", before: false, after: true },
    ]);
    expect(changes.exclusionsAdded).toEqual(["Rate limiting"]);
    expect(changes.exclusionsRemoved).toEqual(["Clickjacking: No sensitive actions"]);
    expect(changes.standardsAdded).toEqual(["VULNERABLE_NETWORK_CONNECTION"]);
    expect(changes.standardsRemoved).toEqual([]);
    expect(isQuiet(changes)).toBe(false);
  });

  it("reports nothing for the oldest version or a text-only change", () => {
    expect(isQuiet(comparePolicyVersions(version("1"), null))).toBe(true);
    expect(isQuiet(comparePolicyVersions(version("2", { policy: "# New" }), version("1")))).toBe(true);
  });
});

describe("recentPolicyChangeDays", () => {
  const now = new Date("2026-12-16T12:00:00Z");

  it("counts whole days since the newest version within the window", () => {
    expect(
      recentPolicyChangeDays([version("2", { createdAt: "2026-12-12T09:00:00Z" }), version("1")], now),
    ).toBe(4);
    expect(recentPolicyChangeDays([version("2", { createdAt: "2026-12-16T01:00:00Z" })], now)).toBe(0);
  });

  it("returns null for old, missing or unparseable dates", () => {
    expect(recentPolicyChangeDays([version("1", { createdAt: "2026-10-01T00:00:00Z" })], now)).toBeNull();
    expect(recentPolicyChangeDays([], now)).toBeNull();
    expect(recentPolicyChangeDays([version("1", { createdAt: "soon" })], now)).toBeNull();
  });
});

describe("daysAgo", () => {
  it("phrases recent days naturally", () => {
    expect(daysAgo(0)).toBe("today");
    expect(daysAgo(1)).toBe("yesterday");
    expect(daysAgo(12)).toBe("12 days ago");
  });
});
