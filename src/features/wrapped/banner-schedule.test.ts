import { describe, expect, it } from "vitest";
import { shouldShowWrappedBanner, wrappedBannerYear } from "./banner-schedule";

describe("wrappedBannerYear", () => {
  it("announces the current year through December", () => {
    expect(wrappedBannerYear(new Date(2026, 11, 1))).toBe(2026);
    expect(wrappedBannerYear(new Date(2026, 11, 31, 23, 59))).toBe(2026);
  });

  it("announces the previous year through January", () => {
    expect(wrappedBannerYear(new Date(2027, 0, 1))).toBe(2026);
    expect(wrappedBannerYear(new Date(2027, 0, 31, 23, 59))).toBe(2026);
  });

  it("is quiet the rest of the year", () => {
    expect(wrappedBannerYear(new Date(2026, 10, 30, 23, 59))).toBeNull();
    expect(wrappedBannerYear(new Date(2027, 1, 1))).toBeNull();
    expect(wrappedBannerYear(new Date(2026, 6, 15))).toBeNull();
  });
});

describe("shouldShowWrappedBanner", () => {
  it("shows in season with enough reports", () => {
    expect(shouldShowWrappedBanner({ year: 2026, reports: 3, dismissed: [] })).toBe(true);
  });

  it("hides out of season, while loading, or with too few reports", () => {
    expect(shouldShowWrappedBanner({ year: null, reports: 40, dismissed: [] })).toBe(false);
    expect(shouldShowWrappedBanner({ year: 2026, reports: null, dismissed: [] })).toBe(false);
    expect(shouldShowWrappedBanner({ year: 2026, reports: 2, dismissed: [] })).toBe(false);
  });

  it("stays dismissed per year", () => {
    expect(shouldShowWrappedBanner({ year: 2026, reports: 40, dismissed: [2026] })).toBe(false);
    expect(shouldShowWrappedBanner({ year: 2027, reports: 40, dismissed: [2026] })).toBe(true);
  });
});
