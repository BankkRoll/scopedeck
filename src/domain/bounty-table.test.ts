import { describe, expect, it } from "vitest";
import type { BountyTable, BountyTableRow } from "@/ipc/program-extras";
import { bountyFor, formatBountyRange, ratingLabel, rowFor, rowRange } from "./bounty-table";

function row(id: string, extra: Partial<BountyTableRow> = {}): BountyTableRow {
  return {
    id,
    name: null,
    description: null,
    default: false,
    useRange: false,
    low: 100,
    medium: 500,
    high: 2000,
    critical: 5000,
    lowMinimum: null,
    mediumMinimum: null,
    highMinimum: null,
    criticalMinimum: null,
    structuredScopeId: null,
    assetIdentifier: null,
    assetType: null,
    updatedAt: null,
    ...extra,
  };
}

function table(rows: BountyTableRow[]): BountyTable {
  return {
    id: "1",
    description: null,
    lowLabel: "Low",
    mediumLabel: "Medium",
    highLabel: "High",
    criticalLabel: "Critical",
    rewardGroups: false,
    updatedAt: null,
    rows,
  };
}

describe("rowRange", () => {
  it("returns a fixed amount when ranges are off", () => {
    expect(rowRange(row("1"), "high")).toEqual({ min: 2000, max: 2000 });
  });

  it("returns minimum to maximum when ranges are on", () => {
    expect(rowRange(row("1", { useRange: true, lowMinimum: 100, low: 200 }), "low")).toEqual({
      min: 100,
      max: 200,
    });
  });

  it("returns up-to ranges when the minimum is missing", () => {
    expect(rowRange(row("1", { useRange: true, medium: 800 }), "medium")).toEqual({ min: null, max: 800 });
  });

  it("returns null for severities with no reward", () => {
    expect(rowRange(row("1", { critical: null }), "critical")).toBeNull();
  });
});

describe("rowFor and bountyFor", () => {
  const scoped = row("a", { structuredScopeId: "55", high: 4000, highMinimum: 3000, useRange: true });
  const fallback = row("d", { default: true, high: 1000 });

  it("prefers the row tied to the asset", () => {
    expect(rowFor(table([fallback, scoped]), "55")).toBe(scoped);
    expect(bountyFor(table([fallback, scoped]), "55", "high")).toEqual({ min: 3000, max: 4000 });
  });

  it("falls back to the default row for other assets", () => {
    expect(bountyFor(table([fallback, scoped]), "99", "high")).toEqual({ min: 1000, max: 1000 });
    expect(bountyFor(table([fallback, scoped]), null, "high")).toEqual({ min: 1000, max: 1000 });
  });

  it("uses a lone unscoped row as the default", () => {
    const lone = row("u", { low: 50 });
    expect(rowFor(table([scoped, lone]), "99")).toBe(lone);
    expect(rowFor(table([scoped, lone, row("v")]), "99")).toBeNull();
  });

  it("pays nothing without a table, a row or a rewardable rating", () => {
    expect(bountyFor(null, "55", "high")).toBeNull();
    expect(bountyFor(table([scoped]), "99", "high")).toBeNull();
    expect(bountyFor(table([fallback]), null, "none")).toBeNull();
    expect(bountyFor(table([fallback]), null, undefined)).toBeNull();
  });
});

describe("formatBountyRange", () => {
  it("formats fixed, ranged and up-to rewards", () => {
    expect(formatBountyRange({ min: 500, max: 500 })).toBe("$500");
    expect(formatBountyRange({ min: 100, max: 200 })).toBe("$100–$200");
    expect(formatBountyRange({ min: null, max: 1500 })).toBe("Up to $1,500");
  });
});

describe("ratingLabel", () => {
  it("uses the program's label and falls back to the rating name", () => {
    expect(ratingLabel({ ...table([]), criticalLabel: "Exceptional" }, "critical")).toBe("Exceptional");
    expect(ratingLabel({ ...table([]), lowLabel: " " }, "low")).toBe("Low");
  });
});
